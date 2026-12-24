import { Question, Quiz, Session, SocketEvents } from "@mdq/shared";
import { apply, Command, EngineCommandError } from "../engine";
import { effectiveRanking } from "../policy";
import type { Server } from "socket.io";
import { deserializeSession, serializeSession } from "../session";
import { clearSessionTimers, startQuestionTimer } from "../socket";

const question = (index: number, timeLimitSec: number | null, kind: "multiple_choice" | "slide" = "multiple_choice"): Question => ({
  index, topic: `Item ${index}`, textMd: "Choose.", textHtml: "<p>Choose.</p>", questionType: kind, allowsMultiple: false, explanation: "", timeLimitSec,
  options: kind === "slide" ? [] : ["A", "B"].map((label) => ({ label, textMd: label, textHtml: label })), correctOptions: kind === "slide" ? [] : ["A"] });
const quizOf = (...questions: Question[]): Quiz => ({ week: "sample", title: "Sample", sourceFile: "sample.md", questions });
const sessionOf = (pacing: "presenter-paced" | "self-paced"): Session => ({
  sessionId: "session", sessionCode: "SAMPLE1", week: "sample", mode: "open", state: "LOBBY", currentQuestionIndex: -1, createdAt: 0,
  policy: { schemaVersion: 2, pacing, ranking: "automatic", effectiveTiming: pacing === "self-paced" ? "untimed" : "authored" },
  revealedQuestionIndexes: new Set<number>(), submissions: [],
  participants: new Map(["ann", "bob"].map((studentId) => [studentId, { studentId, publicKey: `key-${studentId}`, label: studentId,
    sessionToken: "token", socketId: `socket-${studentId}`, joinedAt: 0, connected: true }])) } as Session);
const reopen: Command = { type: "reopen", role: "control" };
const answer = (studentId: string, option: string): Command => ({ type: "answerSubmit", studentId, sessionToken: "token", payload: { questionIndex: 0, selectedOptions: [option] } });
const play = (quiz: Quiz, steps: [Command, number][], from = sessionOf("presenter-paced")) => steps.reduce((session, [command, now]) => apply(session, quiz, command, now).session, from);

describe("opening a closed question again", () => {
  it.each([20, null])("takes answers again, keeps the ones given and gives the full time again (time limit %s)", (limit) => {
    const quiz = quizOf(question(0, limit), question(1, null));
    const closed = play(quiz, [[{ type: "start" }, 1000], [answer("ann", "A"), 2000], [{ type: "close" }, 3000]]);
    expect(apply(closed, quiz, answer("bob", "B"), 3500).session.submissions).toHaveLength(1);
    const result = apply(closed, quiz, { ...reopen, questionIndex: 0, startedAt: closed.questionStartedAt } as Command, 9000);
    expect(result.session).toMatchObject({ state: "QUESTION_OPEN", currentQuestionIndex: 0, questionStartedAt: 9000, closedByTimer: false });
    expect(result.nextDeadline).toBe(limit === null ? null : 29_000);
    expect(result.messages.map((message) => message.event)).toEqual(expect.arrayContaining([SocketEvents.QUESTION_OPEN, SocketEvents.SESSION_STATE, SocketEvents.ANSWER_COUNT]));
    const later = apply(deserializeSession(serializeSession(result.session)), quiz, answer("bob", "B"), 9500).session;
    expect(later.submissions.map((row) => [row.studentId, row.selectedOptions])).toEqual([["ann", ["A"]], ["bob", ["B"]]]);
    // Ann answered already, so she cannot change it.
    expect(apply(later, quiz, answer("ann", "B"), 9600).session.submissions).toHaveLength(2);
    expect(effectiveRanking(later, quiz)).toBe("correctness");
    expect(play(quiz, [[{ type: "close" }, 9700], [{ type: "reveal" }, 9800]], later).state).toBe("REVEAL");
  });
  it("works after the time ran out, and the first opening's timer no longer closes it", () => {
    const quiz = quizOf(question(0, 20), question(1, null)), started = apply(sessionOf("presenter-paced"), quiz, { type: "start" }, 1000);
    const old = started.nextAlarm!, timeout: Command = { type: "timeout", deadline: old.deadlineAt, questionIndex: 0, startedAt: old.startedAt, restartCount: old.restartCount };
    const over = apply(started.session, quiz, timeout, 21_000).session;
    expect(over).toMatchObject({ state: "QUESTION_CLOSED", closedByTimer: true });
    const open = apply(over, quiz, reopen, 22_000);
    expect([open.session.state, open.nextDeadline]).toEqual(["QUESTION_OPEN", 42_000]);
    expect(apply(open.session, quiz, timeout, 22_500).session.state).toBe("QUESTION_OPEN");
    expect(apply(open.session, quiz, { type: "timeout", deadline: open.nextAlarm!.deadlineAt, questionIndex: 0, startedAt: open.nextAlarm!.startedAt, restartCount: open.nextAlarm!.restartCount }, 42_000).session.state).toBe("QUESTION_CLOSED");
  });
  it("opens a question that was kept closed while the presenter went back", () => {
    const quiz = quizOf(question(0, null, "slide"), question(1, null)), options = { rememberClosed: true };
    let session = sessionOf("presenter-paced");
    for (const [type, now] of [["start", 1], ["next", 2], ["close", 3], ["previous", 4], ["next", 5]] as const) session = apply(session, quiz, { type } as Command, now, options).session;
    expect(session.state).toBe("QUESTION_CLOSED");
    session = apply(session, quiz, reopen, 6, options).session;
    expect(session.state).toBe("QUESTION_OPEN"); expect(session.questionTiming!["1"].closed).toBeUndefined();
    for (const [type, now] of [["previous", 7], ["next", 8]] as const) if (session.state !== "QUESTION_OPEN" || type === "previous") session = apply(session, quiz, { type } as Command, now, options).session;
    expect(apply(session, quiz, { type: "next" }, 9, options).session.state).toBe("QUESTION_OPEN");
  });
  it("is refused for anyone else, for another question, once revealed, while open, on a slide, self-paced and after End", () => {
    const quiz = quizOf(question(0, 20), question(1, null, "slide")), closed = play(quiz, [[{ type: "start" }, 1000], [{ type: "close" }, 2000]]);
    const refuse = (session: Session, command: Command, words: string) => { const before = JSON.stringify(serializeSession(session));
      expect(() => apply(session, quiz, command, 3000)).toThrow(EngineCommandError); expect(() => apply(session, quiz, command, 3000)).toThrow(words); expect(JSON.stringify(serializeSession(session))).toBe(before); };
    for (const role of ["participant", "display"] as const) refuse(closed, { type: "reopen", role } as Command, "Only the presenter");
    refuse(closed, { ...reopen, questionIndex: 1 } as Command, "changed"); refuse(closed, { ...reopen, startedAt: 999 } as Command, "changed");
    refuse(play(quiz, [[{ type: "start" }, 1000]]), reopen, "Only a closed question");
    refuse(play(quiz, [[{ type: "reveal" }, 2500]], closed), reopen, "Only a closed question");
    refuse(play(quiz, [[{ type: "reveal" }, 2500], [{ type: "next" }, 2600]], closed), reopen, "Only a closed question");
    refuse(play(quiz, [[{ type: "start" }, 1000]], sessionOf("self-paced")), reopen, "Only a closed question");
    refuse(play(quiz, [[{ type: "end" }, 2500]], closed), reopen, "ended");
  });
});

describe("a question with a time limit longer than a Node timer", () => {
  it("waits again when the clock was set back or the last wait ended early, and closes only when it is due", () => {
    jest.useFakeTimers({ now: 1_000_000 });
    const room = { emit: () => true }, io = { to: () => room } as unknown as Server;
    try {
      const quiz = quizOf(question(0, 100)), started = apply(sessionOf("presenter-paced"), quiz, { type: "start" }, Date.now()), session = started.session;
      const spy = jest.spyOn(global, "setTimeout"), waits = () => spy.mock.calls.map(([, delay]) => delay);
      startQuestionTimer(io, session, session.sessionId, 100, started.nextDeadline);
      jest.setSystemTime(1_040_000); (spy.mock.calls[0][0] as () => void)();
      expect(session.state).toBe("QUESTION_OPEN"); expect(waits()).toEqual([100_000, 60_000]);
      jest.setSystemTime(1_099_999); (spy.mock.calls[1][0] as () => void)();
      expect(session.state).toBe("QUESTION_OPEN"); expect(waits()).toEqual([100_000, 60_000, 1]);
      jest.setSystemTime(1_100_000); (spy.mock.calls[2][0] as () => void)();
      expect(session).toMatchObject({ state: "QUESTION_CLOSED", closedByTimer: true });
    } finally { clearSessionTimers("session"); jest.restoreAllMocks(); jest.useRealTimers(); }
  });
  it("stays open, waits in turns and closes when it is due", () => {
    jest.useFakeTimers({ now: 1_000_000 });
    const sent: string[] = [], room = { emit: (event: string) => { sent.push(event); return true; } }, io = { to: () => room } as unknown as Server;
    try {
      const limit = 2_592_000, quiz = quizOf(question(0, limit)), started = apply(sessionOf("presenter-paced"), quiz, { type: "start" }, Date.now());
      const session = started.session;
      const spy = jest.spyOn(global, "setTimeout");
      startQuestionTimer(io, session, session.sessionId, limit, started.nextDeadline);
      expect(spy.mock.calls.map(([, delay]) => delay)).toEqual([2_147_483_647]);
      jest.setSystemTime(1_000_000 + 2_147_483_647); (spy.mock.calls[0][0] as () => void)();
      expect(session.state).toBe("QUESTION_OPEN");
      expect(spy.mock.calls.map(([, delay]) => delay)).toEqual([2_147_483_647, limit * 1000 - 2_147_483_647]);
      jest.setSystemTime(1_000_000 + limit * 1000); (spy.mock.calls[1][0] as () => void)();
      expect(session).toMatchObject({ state: "QUESTION_CLOSED", closedByTimer: true });
      expect(sent).toContain(SocketEvents.QUESTION_CLOSE);
    } finally { clearSessionTimers("session"); jest.restoreAllMocks(); jest.useRealTimers(); }
  });
});
