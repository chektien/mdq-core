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
  "presenter-paced": "c023367d2fde5dc11fd9a3ef5d9a2bad2b7b27957b43ce199292192d8d5e9ccc",
  "self-paced": "17f3f0d56253a21d2021a6e163985f21e342478a9a8998544a445d1e3b4cb729",
  legacy: "7077acf40eff676a6231d654a0987220c5ce871313e68ee461d1b4b29d2054b4",
};

const TYPES = ["slide", "multiple_choice", "poll", "open_response", "multiple_choice"] as const;
const item = (index: number, kind: number): Question => {
  const questionType = TYPES[kind], choices = questionType === "multiple_choice" || questionType === "poll";
  return { index, topic: `Item ${index}`, textMd: `Text ${index}`, textHtml: `<p>Text ${index}</p>`, questionType,
    options: choices ? ["A", "B"].map((label) => ({ label, textMd: label, textHtml: label })) : [], correctOptions: questionType === "multiple_choice" ? ["A"] : [],
    allowsMultiple: false, explanation: `Why ${index}`, timeLimitSec: kind === 0 || kind === 4 ? null : 20, ...(questionType === "poll" ? { isPoll: true } : {}) };
};
const TYPE_LIST = ["start", "next", "next", "next", "previous", "previous", "open", "close", "close", "reveal", "reveal", "leaderboardShow", "leaderboardHide",
  "timeout", "restartCountdown", "rerun", "liveResults", "answerSubmit", "answerSubmit", "answerSubmit", "join", "disconnect", "snapshot", "broadcastOpen",
  "broadcastReveal", "broadcastLeaderboard", "participants", "responseVisibility", "responsesVisibility", "releaseSeat", "joinLock", "configureAvailability", "expireAvailability", "tick"] as const;

/**
 * A session that shows responses unless hidden now also records the ones the presenter hid and then showed. That record alone is
 * left out here, and the digests above are the ones this file gives with the engine from before it. Storage spells out a missing
 * value, so leaving it out of an archived attempt changed two of the three.
 */
const asBefore = (session: Session): string => serializeSession(session.openResponsesHiddenByDefault === true ? session : { ...session, shownResponses: undefined,
  ...(session.attemptArchive ? { attemptArchive: session.attemptArchive.map((entry) => ({ ...entry, shownResponses: undefined })) } : {}) });
const digest = (pacing: keyof typeof DIGESTS): { digest: string; accepted: number } => {
  const hash = createHash("sha256");
  let accepted = 0;
  for (let seed = 1; seed <= 300; seed++) {
    let at = seed * 7919;
    const next = () => { at = (at * 1664525 + 1013904223) >>> 0; return at / 2 ** 32; }, pick = (count: number) => Math.floor(next() * count);
    for (let i = 0; i < 4; i++) next();
    const quiz: Quiz = { week: "sample", title: "Sample", sourceFile: "sample.md", questions: Array.from({ length: 2 + pick(6) }, (_, index) => item(index, pick(TYPES.length))) };
    let now = 1000, session = { sessionId: "session", sessionCode: "SAMPLE1", week: "sample", mode: "open", state: "LOBBY", currentQuestionIndex: -1, createdAt: 0,
      submissions: [], participants: new Map(), ...(seed % 3 ? { availability: { schemaVersion: 1, availableUntil: 400000, generation: 1 } } : {}),
      ...(seed % 4 ? {} : { openResponsesHiddenByDefault: true }), ...(pacing === "legacy" ? {} : { policy: { schemaVersion: 2, pacing, ranking: "automatic", effectiveTiming: pacing === "self-paced" ? "untimed" : "authored" } }) } as unknown as Session;
    const play = (command: Record<string, unknown>) => {
      now += pick(9000);
      try {
        const result = apply(session, quiz, command as unknown as Command, now);
        session = result.session; accepted++;
        hash.update(JSON.stringify([command.type, result.messages, result.nextDeadline, result.nextAlarm]));
      } catch (error) { hash.update(`${command.type} ${(error as Error).message}`); }
      hash.update(asBefore(session));
    };
    const join = (name: string) => play({ type: "join", payload: { studentId: name, displayName: name }, socketId: `socket-${name}`, newToken: `token-${name}`, newPublicKey: `key-${name}` });
    if (pacing !== "legacy" && seed % 5 === 0) play({ type: "configurePolicy", role: "control", pacing, ranking: "correctness" });
    join("ann"); join("bob");
    for (let step = 0; step < 50; step++) {
      const type = TYPE_LIST[pick(TYPE_LIST.length)], name = ["ann", "bob", "cat"][pick(3)];
      const questionIndex = next() < 0.8 ? Math.max(0, session.currentQuestionIndex) : pick(quiz.questions.length);
      if (type === "join") join(name);
      else if (type === "answerSubmit") play({ type, studentId: name, sessionToken: `token-${name}`, payload: { questionIndex, attempt: session.questionAttempts?.[String(questionIndex)] ?? 1,
        ...(quiz.questions[questionIndex].questionType === "open_response" ? { responseText: `From ${name}` } : { selectedOptions: [next() < 0.5 ? "A" : "B"] }) } });
      else if (type === "disconnect") play({ type, studentId: name, socketId: `socket-${name}` });
      else if (type === "snapshot") play({ type, ...(next() < 0.5 ? { participantId: name, isReconnect: true } : { view: "display" }) });
      else if (type === "releaseSeat") play({ type, role: "control", publicKey: `key-${name}`, newToken: `token-${name}` });
      else if (type === "configureAvailability") play({ type, role: "control", extendForMs: 60000 + pick(60000) });
      else if (type === "expireAvailability") play({ type, alarm: { sessionId: "session", generation: 1, availableUntil: 400000, phase: "expire", dueAt: 400000 } });
      else play({ type, role: "control", questionIndex, visible: next() < 0.5, hidden: next() < 0.5, locked: next() < 0.5, publicKey: `key-${name}`, remainingSec: 5 });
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
