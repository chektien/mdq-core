import { createHash } from "crypto";
import { Question, Quiz, Session } from "@mdq/shared";
import { apply, Command, participantResultsPayload, participantStudyPayload } from "../engine";
import { buildResultsCsv } from "../results-csv";
import { deserializeSession, serializeSession } from "../session";

/**
 * Sessions without a stored item order, driven at random. The digests were made with this same file on the
 * commit before item orders existed (ce91df0), so they prove that nothing changed for such a session: not its
 * state, messages, errors, deadlines, payloads or files. A deliberate change to any of those needs new digests.
 */
const DIGESTS = {
  "presenter-paced": "7cfb1bc8f1fb9652dd702ca84d1867157c5c1ef2567d3b8386c931eb31c72a6e",
  "self-paced": "23d44c7c7db3894d9d191672940b49f4eb00c330cb537ad49df07871aa5ce441",
  legacy: "1815e799efd92c0f66b92540b69a9fd7c07516d29ba514c270439bd397009373",
};

const TYPES = ["slide", "multiple_choice", "poll", "open_response", "multiple_choice"] as const;
const item = (index: number, kind: number): Question => {
  const questionType = TYPES[kind], choices = questionType === "multiple_choice" || questionType === "poll";
  return { index, topic: `Item ${index}`, textMd: `Text ${index}`, textHtml: `<p>Text ${index}</p>`, questionType,
    options: choices ? ["A", "B"].map((label) => ({ label, textMd: label, textHtml: label })) : [], correctOptions: questionType === "multiple_choice" ? ["A"] : [],
    allowsMultiple: false, explanation: `Why ${index}`, timeLimitSec: kind === 0 || kind === 4 ? null : 20, ...(questionType === "poll" ? { isPoll: true } : {}) };
};
const TYPE_LIST = ["start", "next", "next", "next", "previous", "previous", "open", "close", "close", "reveal", "reveal", "leaderboardShow", "leaderboardHide",
  "timeout", "restartCountdown", "rerun", "liveResults", "answerSubmit", "answerSubmit", "answerSubmit", "join", "disconnect", "snapshot", "broadcastOpen"] as const;

const digest = (pacing: keyof typeof DIGESTS): { digest: string; accepted: number } => {
  const hash = createHash("sha256");
  let accepted = 0;
  for (let seed = 1; seed <= 300; seed++) {
    let at = seed;
    const next = () => { at = (at * 1664525 + 1013904223) >>> 0; return at / 2 ** 32; }, pick = (count: number) => Math.floor(next() * count);
    const quiz: Quiz = { week: "sample", title: "Sample", sourceFile: "sample.md", questions: Array.from({ length: 2 + pick(6) }, (_, index) => item(index, pick(TYPES.length))) };
    let now = 1000, session = { sessionId: "session", sessionCode: "SAMPLE1", week: "sample", mode: "open", state: "LOBBY", currentQuestionIndex: -1, createdAt: 0,
      submissions: [], participants: new Map(), ...(pacing === "legacy" ? {} : { policy: { schemaVersion: 2, pacing, ranking: "automatic", effectiveTiming: pacing === "self-paced" ? "untimed" : "authored" } }) } as unknown as Session;
    const play = (command: Record<string, unknown>) => {
      now += pick(9000);
      try {
        const result = apply(session, quiz, command as unknown as Command, now);
        session = result.session; accepted++;
        hash.update(JSON.stringify([command.type, result.messages, result.nextDeadline, result.nextAlarm]));
      } catch (error) { hash.update(`${command.type} ${(error as Error).message}`); }
      hash.update(serializeSession(session));
    };
    const join = (name: string) => play({ type: "join", payload: { studentId: name, displayName: name }, socketId: `socket-${name}`, newToken: `token-${name}`, newPublicKey: `key-${name}` });
    join("ann"); join("bob");
    for (let step = 0; step < 50; step++) {
      const type = TYPE_LIST[pick(TYPE_LIST.length)], name = ["ann", "bob", "cat"][pick(3)];
      const questionIndex = next() < 0.8 ? Math.max(0, session.currentQuestionIndex) : pick(quiz.questions.length);
      if (type === "join") join(name);
      else if (type === "answerSubmit") play({ type, studentId: name, sessionToken: `token-${name}`, payload: { questionIndex, attempt: session.questionAttempts?.[String(questionIndex)] ?? 1,
        ...(quiz.questions[questionIndex].questionType === "open_response" ? { responseText: `From ${name}` } : { selectedOptions: [next() < 0.5 ? "A" : "B"] }) } });
      else if (type === "disconnect") play({ type, studentId: name, socketId: `socket-${name}` });
      else if (type === "snapshot") play({ type, ...(next() < 0.5 ? { participantId: name, isReconnect: true } : { view: "display" }) });
      else play({ type, role: "control", questionIndex, visible: next() < 0.5 });
      if (step === 25) session = deserializeSession(serializeSession(session));
      hash.update(JSON.stringify(participantStudyPayload(session, quiz, "ann", now)));
    }
    play({ type: "end", role: "control" });
    hash.update(buildResultsCsv(session, quiz, { now, revealTimestamps: new Map([[0, 5000]]) })).update(JSON.stringify(participantResultsPayload(session, quiz, "ann", now)));
  }
  return { digest: hash.digest("hex"), accepted };
};

describe("a session without a stored item order is unchanged", () => {
  it.each(Object.keys(DIGESTS) as (keyof typeof DIGESTS)[])("%s", (pacing) => {
    const result = digest(pacing);
    expect(result.accepted).toBeGreaterThan(5000);
    expect(result.digest).toBe(DIGESTS[pacing]);
  });
});
