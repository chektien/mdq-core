import { activeSubmissions } from "./attempts";
// Pure results CSV builder. Keep this module free of Node fs/path imports so it
// can be bundled for runtimes that have no filesystem.
import { isSlideType, itemOrder, itemPosition, Session, Quiz, Submission } from "@mdq/shared";
import { effectiveRanking, releasedQuestionIndexes, resultMetadata, scoredCorrectAnswersForSession } from "./policy";
import { computeLeaderboard, isExactOptionMatch } from "./session";
import { isScoredQuestion } from "./scoring";

export interface BuildResultsCsvOptions {
  /** Reveal time (epoch ms) per question index. Missing entries leave the cell empty. */
  revealTimestamps?: ReadonlyMap<number, number>;
  /** Value for the snapshot_written_at_iso column (epoch ms). Defaults to now. */
  now?: number;
}

export function toIso(ts?: number): string {
  return typeof ts === "number" ? new Date(ts).toISOString() : "";
}

export function isSubmissionCorrect(submission: Submission, correctOptions: string[]): boolean {
  return isExactOptionMatch(submission.selectedOptions, correctOptions);
}

function getSubmissionValue(submission: Submission): string {
  if (submission.responseText) {
    return submission.responseText;
  }
  return submission.selectedOptions.join("|");
}

/**
 * Escape one CSV cell. Text that starts with =, +, -, @, tab or carriage return
 * is prefixed with a single quote so spreadsheets do not run it as a formula
 * (OWASP CSV injection rule). Numbers and booleans are written as they are.
 */
export function csvEscape(value: string | number | boolean): string {
  let raw = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(raw)) {
    raw = `'${raw}`;
  }
  if (raw.includes(",") || raw.includes("\n") || raw.includes("\r") || raw.includes('"')) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

/**
 * Build the per-student results CSV text (with trailing newline) for a session.
 */
export function buildResultsCsv(session: Session, quiz: Quiz, options: BuildResultsCsvOptions = {}): string {
  quiz = session.deckSnapshot ?? quiz;
  const revealTimestamps = options.revealTimestamps ?? new Map<number, number>();
  const now = options.now ?? Date.now();

  const correctMap = scoredCorrectAnswersForSession(session, quiz);
  const leaderboard = computeLeaderboard(session, correctMap, effectiveRanking(session, quiz));
  const boardMap = new Map(leaderboard.map((entry) => [entry.studentId, entry]));

  // Column names number items by their place in the deck, but content-only items have no results.
  const released = new Set(releasedQuestionIndexes(session, quiz));
  const resultIndexes = itemOrder(quiz).filter((index) => !isSlideType(quiz.questions[index].questionType) && (!session.policy || released.has(index)));
  const resultIndexSet = new Set(resultIndexes);

  const submissionsByStudent = new Map<string, Map<number, Submission>>();
  for (const sub of activeSubmissions(session)) {
    if (!resultIndexSet.has(sub.questionIndex)) continue;
    if (!submissionsByStudent.has(sub.studentId)) {
      submissionsByStudent.set(sub.studentId, new Map<number, Submission>());
    }
    submissionsByStudent.get(sub.studentId)!.set(sub.questionIndex, sub);
  }

  const headers = [
    "session_id",
    "session_code",
    "week",
    "session_created_at_iso",
    "snapshot_written_at_iso",
    "student_id",
    "display_name",
    "joined_at_iso",
    "connected_at_end",
    "questions_answered",
    "correct_count",
    "total_time_ms",
    "attendance",
  ];

  const metadata = resultMetadata(session, quiz);
  if (metadata) headers.push("results_schema_version", "pacing", "effective_timing", "ranking", "effective_ranking", "released_item_indexes", "scored_item_indexes", "finality", "result_version", "session_ended_at_iso");
  const positions = (indexes: readonly number[] = []) => indexes.map((i) => itemPosition(quiz, i)).join("|");
  const releasedPositions = positions(metadata?.releasedQuestionIndexes), scoredPositions = positions(metadata?.scoredQuestionIndexes);
  for (const i of resultIndexes) {
    const number = itemPosition(quiz, i) + 1;
    headers.push(`q${number}_revealed_at_iso`);
    headers.push(`q${number}_selected`);
    headers.push(`q${number}_correct`);
    headers.push(`q${number}_response_ms`);
    headers.push(`q${number}_answered_at_iso`);
  }

  const rows: string[] = [headers.join(",")];

  const participants = [...session.participants.values()].sort((a, b) => a.studentId.localeCompare(b.studentId));
  for (const participant of participants) {
    const subs = submissionsByStudent.get(participant.studentId) || new Map<number, Submission>();
    const stats = boardMap.get(participant.studentId);

    const row: (string | number | boolean)[] = [
      session.sessionId,
      session.sessionCode,
      session.week,
      toIso(session.createdAt),
      new Date(now).toISOString(),
      participant.studentId,
      participant.displayName || "",
      new Date(participant.joinedAt).toISOString(),
      participant.connected,
      subs.size,
      stats?.correctCount ?? 0,
      stats?.totalTimeMs ?? 0,
      "present",
    ];

    if (metadata) row.push(metadata.schemaVersion, metadata.policy.pacing, metadata.policy.effectiveTiming, metadata.policy.ranking, metadata.effectiveRanking,
      releasedPositions, scoredPositions, metadata.finality, metadata.resultVersion ?? "", toIso(metadata.endedAt));
    for (const i of resultIndexes) {
      const sub = subs.get(i);
      const revealedAtIso = toIso(revealTimestamps.get(i));
      const isScored = isScoredQuestion(quiz.questions[i]);
      if (!sub) {
        row.push(revealedAtIso, "", "", "", "");
        continue;
      }
      row.push(revealedAtIso);
      row.push(getSubmissionValue(sub));
      row.push(isScored ? (isSubmissionCorrect(sub, correctMap.get(i) || []) ? 1 : 0) : "");
      row.push(sub.responseTimeMs);
      row.push(toIso(sub.submittedAt));
    }

    rows.push(row.map(csvEscape).join(","));
  }

  return `${rows.join("\n")}\n`;
}
