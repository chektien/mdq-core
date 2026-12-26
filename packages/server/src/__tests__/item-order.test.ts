import { isItemOrder, itemBeside, itemCount, itemOrder, itemPosition, Question, Quiz, Session, SessionState, SocketEvents } from "@mdq/shared";
import { apply, Command, endSessionAdvisory, EngineCommandError, ownAnswers, participantResultsPayload, participantStudyPayload, publicQuestionPayload, questionPosition } from "../engine";
import { releasedQuestionIndexes } from "../policy";
import { buildResultsCsv } from "../results-csv";
import { getScoredQuestionCount } from "../scoring";
import { deserializeSession, serializeSession, StateTransitionError } from "../session";

type Kind = "slide" | "choice" | "poll" | "open";
const KINDS: Kind[] = ["slide", "choice", "poll", "open", "choice", "slide", "choice"];
const item = (name: number, index: number): Question => {
  const kind = KINDS[name];
  return { index, topic: `Item ${name}`, textMd: `Text ${name}`, textHtml: `<p>Text ${name}</p>`,
    options: kind === "choice" || kind === "poll" ? ["A", "B"].map((label) => ({ label, textMd: `${name}${label}`, textHtml: `${name}${label}` })) : [],
    correctOptions: kind === "choice" ? ["A"] : [], allowsMultiple: false, explanation: `Explanation ${name}`, timeLimitSec: kind === "slide" ? null : 20,
    ...(kind === "poll" ? { isPoll: true } : {}),
    questionType: ({ slide: "slide", choice: "multiple_choice", poll: "poll", open: "open_response" } as const)[kind] };
};
const quizOf = (names: number[], itemOrderList?: number[]): Quiz => ({ week: "sample", title: "Sample", sourceFile: "sample.md",
  questions: names.map(item), ...(itemOrderList ? { itemOrder: itemOrderList } : {}) });
const sessionOf = (pacing: "presenter-paced" | "self-paced"): Session => ({
  sessionId: "session", sessionCode: "SAMPLE1", week: "sample", mode: "open", state: "LOBBY", currentQuestionIndex: -1, createdAt: 0,
  policy: { schemaVersion: 2, pacing, ranking: "automatic", effectiveTiming: pacing === "self-paced" ? "untimed" : "authored" },
  revealedQuestionIndexes: new Set<number>(), submissions: [],
  participants: new Map(["ann", "bob"].map((studentId) => [studentId, { studentId, publicKey: `key-${studentId}`, label: `Participant ${studentId}`,
    sessionToken: "token", socketId: `socket-${studentId}`, joinedAt: 0, connected: true }])) } as Session);
const run = (session: Session, quiz: Quiz, command: Command, now: number) => {
  try { return { ...apply(session, quiz, command, now), error: null as string | null }; }
  catch (error) { if (!(error instanceof EngineCommandError || error instanceof StateTransitionError)) throw error; return { session, messages: [], nextDeadline: null, error: error.message }; }
};

describe("item order helpers", () => {
  it("reads an absent order as the array's own order", () => {
    const quiz = quizOf([0, 1, 2]);
    expect(itemOrder(quiz)).toEqual([0, 1, 2]);
    expect([itemBeside(quiz, 0, -1), itemBeside(quiz, 0, 1), itemBeside(quiz, 2, 1), itemPosition(quiz, 2)]).toEqual([undefined, 1, undefined, 2]);
  });
  it("follows a stored order", () => {
    const quiz = quizOf([0, 1, 2], [2, 0, 1]);
    expect([itemBeside(quiz, 0, -1), itemBeside(quiz, 0, 1), itemBeside(quiz, 1, 1), itemPosition(quiz, 2)]).toEqual([2, 1, undefined, 0]);
  });
  it("leaves out an item that was removed before anyone saw it", () => {
    const quiz = quizOf([1, 4, 6, 0], [3, 0, 2]);
    expect([itemCount(quiz), itemCount(quizOf([1, 4]))]).toEqual([3, 2]);
    expect([0, 1, 2, 3, 4].map((index) => itemPosition(quiz, index))).toEqual([1, -1, 2, 0, -1]);
    expect([itemBeside(quiz, 0, 1), itemBeside(quiz, 2, 1), itemBeside(quiz, 1, 1), itemBeside(quiz, 1, -1)]).toEqual([2, undefined, undefined, undefined]);
    expect([questionPosition(quiz, 2), questionPosition(quiz, 1)]).toEqual([{ questionNumber: 2, questionTotal: 2 }, {}]);
    const session = { ...sessionOf("self-paced"), deckSnapshot: quiz, state: "QUESTION_OPEN", currentQuestionIndex: 0, releasedQuestionIndexes: new Set([3, 0]) } as Session;
    expect(endSessionAdvisory(session, quiz).unshownQuestionCount).toBe(1);
    // The same order means something else for a deck of another size.
    expect(() => itemPosition({ ...quiz, questions: quiz.questions.slice(0, 3) }, 0)).toThrow("Invalid item order.");
  });
  it.each([[[]], [[0, 1, 1]], [[0, 1, 3]], [[0, 1, -1]], [[0, 1, 1.5]], [[0, 1, 2, 3]], ["012"], [null], [Object.assign([0], { 2: 2 })]])("refuses the damaged order %j instead of guessing one", (order) => {
    expect(isItemOrder(order, 3)).toBe(false);
    expect(() => itemOrder({ ...quizOf([0, 1, 2]), itemOrder: order as number[] })).toThrow("Invalid item order.");
  });
});

/** A small seeded generator, so a failure names the seed that repeats it. */
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const shuffled = (count: number, next: () => number) => {
  const list = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
};
const INDEX_KEYS = new Set(["index", "questionIndex", "currentQuestionIndex", "currentQuestion"]);
const INDEX_LISTS = new Set(["releasedQuestionIndexes", "revealedQuestionIndexes", "scoredQuestionIndexes", "answeredQuestions", "answerableQuestionIndexes"]);
const INDEX_MAPS = new Set(["questionTiming", "questionAttempts", "hiddenResponses", "shownResponses", "liveResultsOverrides"]);
/** Read by key and never shown as a list. */
const KEYED_LISTS = new Set(["attemptArchive"]);
/** Rewrites every item index through `to`, keeping the order of every list, and drops the stored order itself. */
const renamed = (value: unknown, to: (index: number) => number, key = ""): unknown => {
  if (typeof value === "string") return value.replace(/^(Question index mismatch: expected )(-?\d+)(, got )(\d+)/, (_, a, from, b, got) => `${a}${Number(from) < 0 ? from : to(Number(from))}${b}${to(Number(got))}`);
  if (typeof value === "number" && INDEX_KEYS.has(key)) return value < 0 ? value : to(value);
  if (value instanceof Set) return ([...value] as number[]).map(to).sort((a, b) => a - b);
  if (value instanceof Map) return [...value].map(([id, entry]) => [id, renamed(entry, to)]);
  if (Array.isArray(value)) {
    if (INDEX_LISTS.has(key)) return value.map(to);
    const list = value.map((entry) => renamed(entry, to));
    return KEYED_LISTS.has(key) ? (list as { questionIndex: number }[]).sort((a, b) => a.questionIndex - b.questionIndex) : list;
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== "deckSnapshot" && name !== "itemOrder").map(([name, entry]) =>
    [name, INDEX_MAPS.has(name) && entry ? Object.fromEntries(Object.entries(entry).map(([index, kept]) => [to(Number(index)), renamed(kept, to)]).sort((a, b) => Number(a[0]) - Number(b[0]))) : renamed(entry, to, name)]));
};
const plain = (index: number) => index;
describe("a stored order behaves like the same items in that order", () => {
  it.each(["presenter-paced", "self-paced"] as const)("in a %s session, whatever the presenter and participants do", (pacing) => {
    const visited = new Set<SessionState>();
    let answered = 0, back = 0, unshown = 0;
    for (let seed = 1; seed <= 250; seed++) {
      // Some slots hold an item that was removed before anyone saw it. The order leaves those out.
      const next = random(seed), names = [...shuffled(KINDS.length, next), ...[4, 2, 0].slice(Math.floor(next() * 4))], order = shuffled(names.length, next).slice(0, KINDS.length);
      const slots = quizOf(names, order), straight = quizOf(order.map((slot) => names[slot]), order.map((_, index) => index));
      const place = (slot: number) => { const at = order.indexOf(slot); if (at < 0) throw new Error(`slot ${slot} is not shown`); return at; };
      let a = sessionOf(pacing), b = sessionOf(pacing), now = 1000;
      for (let step = 0; step < 60; step++) {
        now += Math.floor(next() * 9000);
        // Mostly the item on screen, sometimes any other.
        const slot = next() < 0.7 && a.currentQuestionIndex >= 0 ? a.currentQuestionIndex : order[Math.floor(next() * order.length)], who = ["ann", "bob", "cat"][Math.floor(next() * 3)], pick = next();
        const at = (index: number): Command => {
          const kind = KINDS[names[slot]];
          if (pick < 0.35) return { type: "answerSubmit", studentId: who, sessionToken: "token", payload: { questionIndex: index, attempt: a.questionAttempts?.[String(slot)] ?? 1, ...(kind === "open" ? { responseText: `From ${who}` } : { selectedOptions: [pick < 0.2 ? "A" : "B"] }) } };
          if (pick < 0.4) return { type: "liveResults", role: "control", questionIndex: index, visible: pick < 0.38 } as Command;
          if (pick < 0.45) return { type: "rerun", role: "control", questionIndex: index } as Command;
          if (pick < 0.5) return { type: "join", payload: { studentId: "cat", displayName: "Cat" }, socketId: "socket-cat", newToken: "token", newPublicKey: "key-cat" };
          if (pick < 0.54) return { type: "timeout", questionIndex: index, startedAt: now - 20000, deadline: now } as Command;
          const type = (["start", "next", "next", "next", "previous", "previous", "close", "reveal", "reveal", "leaderboardShow", "leaderboardHide", "timeout", "restartCountdown", "open", "broadcastOpen", "snapshot"] as const)[Math.floor((pick - 0.54) / 0.46 * 16)];
          return { type, role: "control" } as unknown as Command;
        };
        const command = at(slot), left = run(a, slots, command, now), right = run(b, straight, at(place(slot)), now);
        const where = `seed ${seed}, step ${step}, ${command.type}`;
        expect({ where, error: left.error, deadline: left.nextDeadline, session: renamed(left.session, place), messages: renamed(left.messages, place) })
          .toEqual({ where, error: right.error, deadline: right.nextDeadline, session: renamed(right.session, plain), messages: renamed(right.messages, plain) });
        a = left.session; b = right.session; visited.add(a.state);
        // The same press or answer for an item the order leaves out changes nothing and says nothing about it.
        const gone = names.map((_, index) => index).filter((index) => !order.includes(index));
        if (gone.length && a.deckSnapshot) {
          const target = gone[Math.floor(next() * gone.length)], kind = KINDS[names[target]];
          for (const press of [
            { type: "answerSubmit", studentId: "ann", sessionToken: "token", payload: { questionIndex: target, attempt: 1, ...(kind === "open" ? { responseText: "Late" } : { selectedOptions: ["A"] }) } },
            { type: "liveResults", role: "control", questionIndex: target, visible: true }, { type: "rerun", role: "control", questionIndex: target },
            { type: "timeout", questionIndex: target, startedAt: now, deadline: now }, { type: "responseVisibility", role: "control", questionIndex: target, participantId: "ann", hidden: true },
          ] as unknown as Command[]) {
            const none = run(a, slots, press, now);
            expect({ press, state: none.session, said: none.messages.filter((sent) => sent.event !== SocketEvents.ANSWER_REJECTED) }).toEqual({ press, state: a, said: [] });
            unshown++;
          }
          expect([publicQuestionPayload(a, slots, target, now), releasedQuestionIndexes(a, slots).includes(target)]).toEqual([null, false]);
        }
        if (step % 10 === 0) a = deserializeSession(serializeSession(a));
        if (a.deckSnapshot) expect([a.deckSnapshot, b.deckSnapshot]).toEqual([slots, straight]);
        if (command.type === "previous" && !left.error) back++;
        const study = participantStudyPayload(a, slots, "ann", now), plainStudy = participantStudyPayload(b, straight, "ann", now);
        expect(study.items.map((entry) => place(entry.questionIndex))).toEqual(plainStudy.items.map((entry) => entry.questionIndex));
      }
      answered += a.submissions.length;
      const end = { type: "end", role: "control" } as unknown as Command;
      if (a.state === "LOBBY") continue;
      a = run(a, slots, end, now).session; b = run(b, straight, end, now).session;
      expect(buildResultsCsv(a, slots, { now })).toBe(buildResultsCsv(b, straight, { now }));
      expect(renamed(participantResultsPayload(a, slots, "ann", now), place)).toEqual(renamed(participantResultsPayload(b, straight, "ann", now), plain));
    }
    expect(answered).toBeGreaterThan(200);
    expect(back).toBeGreaterThan(100);
    expect(unshown).toBeGreaterThan(1000);
    expect([...visited]).toEqual(expect.arrayContaining(pacing === "self-paced" ? ["LOBBY", "QUESTION_OPEN"] : ["LOBBY", "QUESTION_OPEN", "QUESTION_CLOSED", "REVEAL", "LEADERBOARD"]));
  });
});

describe("a stored session whose order leaves out an item that was used", () => {
  const quiz = quizOf([1, 4, 6, 0], [1, 0, 3]);
  const stored = (changes: Partial<Session>) => serializeSession({ ...sessionOf("self-paced"), state: "QUESTION_OPEN", currentQuestionIndex: 1, releasedQuestionIndexes: new Set([0, 1]), deckSnapshot: quiz, ...changes } as Session);
  const answer = { questionIndex: 2, studentId: "ann", selectedOptions: ["A"], submittedAt: 1000, responseTimeMs: 100 };
  it("is read when it leaves out only an unused one", () => {
    expect(deserializeSession(stored({})).deckSnapshot?.itemOrder).toEqual([1, 0, 3]);
    expect(getScoredQuestionCount(quiz)).toBe(2);
    expect(deserializeSession(stored({ currentQuestionIndex: -1, releasedQuestionIndexes: undefined })).currentQuestionIndex).toBe(-1);
    // Without an order nothing is checked, as before.
    expect(deserializeSession(stored({ deckSnapshot: quizOf([1, 4, 6, 0]), currentQuestionIndex: 9, liveResultsOverrides: { "9": true } })).currentQuestionIndex).toBe(9);
  });
  it.each([["released", { releasedQuestionIndexes: new Set([0, 1, 2]) }], ["revealed", { revealedQuestionIndexes: new Set([2]) }], ["on screen", { currentQuestionIndex: 2 }],
    ["answered", { submissions: [answer] }], ["answered in an earlier attempt", { questionAttempts: { "2": 2 }, attemptArchive: [{ questionIndex: 2, attempt: 1, archivedAt: 2000, submissions: [answer] }] }],
    ["in the results", { resultScope: { releasedQuestionIndexes: [0, 2], endedAt: 3000 } }], ["scored in the results", { resultScope: { releasedQuestionIndexes: [0], scoredQuestionIndexes: [2], endedAt: 3000 } }],
    ["answered in an attempt that does not count", { submissions: [{ ...answer, attempt: 2 }] }], ["answered inside another item's archive", { questionAttempts: { "0": 2 }, attemptArchive: [{ questionIndex: 0, attempt: 1, archivedAt: 2000, submissions: [answer] }] }], ["timed", { questionTiming: { "2": { startedAt: 1000, deadlineAt: null, restarts: [] } } }],
    ["asked again", { questionAttempts: { "2": 2 } }], ["given live results", { liveResultsOverrides: { "2": true } }], ["given hidden responses", { hiddenResponses: { "2": ["key-ann"] } }], ["given shown responses", { shownResponses: { "2": ["key-ann"] } }],
    // Items at the end are dropped from the list itself, so a leftover reference names nothing at all.
    ["on screen and is gone", { currentQuestionIndex: 4 }], ["released and is gone", { releasedQuestionIndexes: new Set([0, 1, 4]) }], ["answered and is gone", { submissions: [{ ...answer, questionIndex: 4 }] }]] as [string, unknown][])("is refused when the item was %s", (_, changes) => {
    expect(() => deserializeSession(stored(changes as Partial<Session>))).toThrow("The item order leaves out an item that was used.");
  });
  it("shows and takes nothing for it, even in a session that was not read from storage", () => {
    const session = { ...sessionOf("self-paced"), state: "QUESTION_OPEN", currentQuestionIndex: 1, releasedQuestionIndexes: new Set([0, 1, 2]), deckSnapshot: quiz } as Session;
    expect(publicQuestionPayload(session, quiz, 2, 1000)).toBeNull();
    const sent = apply(session, quiz, { type: "answerSubmit", studentId: "ann", sessionToken: "token", payload: { questionIndex: 2, attempt: 1, selectedOptions: ["A"] } } as unknown as Command, 1000);
    expect([sent.session.submissions.length, sent.messages.map((one) => one.event)]).toEqual([0, [SocketEvents.ANSWER_REJECTED]]);
  });
});

describe("an item placed behind the current one", () => {
  // Started on items 1 and 4, both multiple choice. Item 6 is then added between them.
  const started = () => {
    const before = quizOf([1, 4]);
    let session = sessionOf("presenter-paced");
    for (const type of ["start", "close", "reveal", "next"]) session = apply(session, before, { type, role: "control" } as unknown as Command, 1000).session;
    const quiz = quizOf([1, 4, 6], [0, 2, 1]);
    return { quiz, session: { ...session, deckSnapshot: quiz } as Session };
  };
  it("opens on Back, and does not show its answer", () => {
    const { quiz, session } = started();
    const result = apply(session, quiz, { type: "previous", role: "control" } as unknown as Command, 5000);
    expect(result.session).toMatchObject({ currentQuestionIndex: 2, state: "QUESTION_OPEN", questionStartedAt: 5000, questionDeadlineAt: 25000 });
    expect(result.nextDeadline).toBe(25000);
    expect(result.messages.map((message) => message.event)).toEqual(expect.arrayContaining([SocketEvents.QUESTION_OPEN, SocketEvents.ANSWER_COUNT]));
    expect(result.messages.map((message) => message.event)).not.toContain(SocketEvents.RESULTS_REVEAL);
    expect(JSON.stringify(result.messages)).not.toContain("Explanation 6");
    expect(questionPosition(quiz, 2)).toEqual({ questionNumber: 2, questionTotal: 3 });
  });
  it("still shows the result of a revealed item, and keeps an opened item's timing", () => {
    const { quiz, session } = started();
    const step = (from: Session, type: string, now: number) => apply(from, quiz, { type, role: "control" } as unknown as Command, now).session;
    const inserted = step(session, "previous", 5000), first = step(inserted, "previous", 6000);
    expect(first).toMatchObject({ currentQuestionIndex: 0, state: "REVEAL" });
    expect(step(first, "next", 9000)).toMatchObject({ currentQuestionIndex: 2, state: "QUESTION_OPEN", questionStartedAt: 5000, questionDeadlineAt: 25000 });
  });
  it("is not released to participants by being placed there", () => {
    const { quiz, session } = started();
    expect(releasedQuestionIndexes(session, quiz)).toEqual([0, 1]);
    expect(JSON.stringify(participantStudyPayload(session, quiz, "ann", 5000))).not.toContain("Text 6");
  });
  // Items 0 (a slide) and 1, then item 6 placed first. The presenter closes item 1 and goes back.
  const left = (close: boolean, order?: number[]) => {
    const quiz = quizOf([0, 1, 6], order);
    let session = { ...sessionOf("presenter-paced"), participants: new Map(sessionOf("presenter-paced").participants) } as Session;
    const step = (type: string, now: number) => apply(session, quiz, { type, role: "control" } as unknown as Command, now);
    session = step("start", 1000).session; session = step("next", 2000).session;
    if (close) session = step("close", 3000).session;
    session = step("previous", 4000).session;
    return { quiz, step, session };
  };
  it.each([["the presenter closed it", true, 5000, "presenter"], ["its time ran out meanwhile", false, 22000, "timer"]] as const)("stays closed on return when %s", (_, close, at, by) => {
    const result = left(close, [0, 1, 2]).step("next", at);
    expect(result.session).toMatchObject({ currentQuestionIndex: 1, state: "QUESTION_CLOSED", closedByTimer: by === "timer", questionStartedAt: 2000 });
    expect(result.nextDeadline).toBeNull();
    expect(result.messages.map((message) => message.event)).toEqual([SocketEvents.QUESTION_OPEN, SocketEvents.QUESTION_CLOSE, SocketEvents.SESSION_STATE, SocketEvents.SESSION_STATE, SocketEvents.RESULTS_DISTRIBUTION, SocketEvents.ANSWER_COUNT]);
    // The page replaces the counts of the item it came from.
    expect(result.messages.at(-1)!.payload).toMatchObject({ questionIndex: 1, submitted: 0 });
    const answer = apply(result.session, quizOf([0, 1, 6], [0, 1, 2]), { type: "answerSubmit", studentId: "ann", sessionToken: "token", payload: { questionIndex: 1, selectedOptions: ["A"] } }, at + 1);
    expect(answer.session.submissions).toEqual([]);
    expect(apply(answer.session, quizOf([0, 1, 6], [0, 1, 2]), { type: "reveal" }, at + 2).session.state).toBe("REVEAL");
  });
  it("stays closed when it was left closed and then moved behind the current item", () => {
    const { session } = left(true, [0, 1, 2]), quiz = quizOf([0, 1, 6], [1, 0, 2]);
    const result = apply({ ...session, deckSnapshot: quiz }, quiz, { type: "previous" }, 5000);
    expect(result.session).toMatchObject({ currentQuestionIndex: 1, state: "QUESTION_CLOSED", closedByTimer: false });
    expect(JSON.stringify(result.messages)).not.toContain("Explanation 1");
  });
  it.each(["previous", "next"])("shows a revealed item's result on %s, long after its time ran out", (type) => {
    const { quiz, session } = started();
    const step = (from: Session, name: string, now: number) => apply(from, quiz, { type: name } as Command, now).session;
    // Item 6 is opened, closed and revealed between items 1 and 4, then item 1 is shown again.
    let at = step(session, "previous", 5000);
    for (const name of ["close", "reveal"]) at = step(at, name, 6000);
    at = step(at, "previous", 7000);
    if (type === "previous") at = step(step(at, "next", 8000), "next", 9000);
    expect(step(at, type, 900000)).toMatchObject({ currentQuestionIndex: 2, state: "REVEAL" });
  });
  it("is still open on return when nothing closed it, with its first timing", () => {
    expect(left(false, [0, 1, 2]).step("next", 21999)).toMatchObject({ nextDeadline: 22000, session: { state: "QUESTION_OPEN", questionStartedAt: 2000 } });
  });
  it("stays closed even when its record has no clock", () => {
    const quiz = quizOf([0, 1, 6], [0, 1, 2]);
    const session = { ...sessionOf("presenter-paced"), state: "QUESTION_CLOSED", currentQuestionIndex: 1, deckSnapshot: quiz } as Session;
    const back = apply(session, quiz, { type: "previous" }, 4000).session;
    expect(apply(back, quiz, { type: "next" }, 5000).session).toMatchObject({ currentQuestionIndex: 1, state: "QUESTION_CLOSED" });
    // A record with only the older single clock keeps the time it has.
    const older = apply({ ...session, questionStartedAt: 2000 } as Session, quiz, { type: "previous" }, 4000).session;
    expect(older.questionTiming!["1"]).toMatchObject({ startedAt: 2000, closed: "presenter" });
  });
  it("is still closed after a first order, when the host asked to remember it", () => {
    for (const rememberClosed of [true, false]) {
      const before = quizOf([0, 1, 6]), after = quizOf([0, 1, 6, 4], [0, 1, 3, 2]);
      let session = sessionOf("presenter-paced");
      for (const [type, at] of [["start", 1000], ["next", 2000], ["close", 3000], ["previous", 4000]] as const) session = apply(session, before, { type } as Command, at, { rememberClosed }).session;
      expect(session.questionTiming!["1"].closed).toBe(rememberClosed ? "presenter" : undefined);
      expect(apply({ ...session, deckSnapshot: after }, after, { type: "next" }, 5000).session.state).toBe(rememberClosed ? "QUESTION_CLOSED" : "QUESTION_OPEN");
      // Without an order it stays closed as well, but only when the host asked for it.
      expect(apply(session, before, { type: "next" }, 5000, { rememberClosed }).session.state).toBe(rememberClosed ? "QUESTION_CLOSED" : "QUESTION_OPEN");
    }
  });
  it.each([["the presenter closed it", true, 5000, false], ["its time ran out meanwhile", false, 22000, true]] as const)("stays closed without an order when the host asked for it and %s, and can still be revealed", (_, close, at, byTimer) => {
    const quiz = quizOf([0, 1, 6]), run = (from: Session, type: string, now: number, rememberClosed = true) => apply(from, quiz, { type } as Command, now, { rememberClosed });
    let session = run(run(sessionOf("presenter-paced"), "start", 1000).session, "next", 2000).session;
    if (close) session = run(session, "close", 3000).session;
    session = run(session, "previous", 4000).session;
    const back = run(session, "next", at);
    expect(back.session).toMatchObject({ currentQuestionIndex: 1, state: "QUESTION_CLOSED", closedByTimer: byTimer });
    expect(back.nextDeadline).toBeNull();
    const late = apply(back.session, quiz, { type: "answerSubmit", studentId: "ann", sessionToken: "token", payload: { questionIndex: 1, selectedOptions: ["A"] } }, at + 1, { rememberClosed: true });
    expect(late.session.submissions).toEqual([]);
    const revealed = run(late.session, "reveal", at + 2).session;
    expect(revealed.state).toBe("REVEAL");
    // Once revealed it shows its result on return, as it always did.
    expect(run(run(revealed, "previous", at + 3).session, "next", at + 4).session.state).toBe("REVEAL");
    // A question that is still open and in time stays open.
    if (!close) expect(run(session, "next", 21999)).toMatchObject({ nextDeadline: 22000, session: { state: "QUESTION_OPEN" } });
  });
  it("leaves self-paced sessions alone when the host asked to keep closed questions closed", () => {
    const quiz = quizOf([0, 1, 6]), session = apply(apply(sessionOf("self-paced"), quiz, { type: "start" }, 1000).session, quiz, { type: "next" }, 2000).session;
    for (const type of ["next", "previous"]) expect(JSON.stringify(serializeSession(apply(session, quiz, { type } as Command, 5000, { rememberClosed: true }).session))).toBe(JSON.stringify(serializeSession(apply(session, quiz, { type } as Command, 5000).session)));
  });
  it("is open after a first order when the presenter had opened it again", () => {
    const before = quizOf([0, 1, 6]), after = quizOf([0, 1, 6, 4], [0, 1, 3, 2]), options = { rememberClosed: true };
    let session = sessionOf("presenter-paced");
    for (const [type, at] of [["start", 1000], ["next", 2000], ["close", 3000], ["previous", 4000], ["next", 5000]] as const) session = apply(session, before, { type } as Command, at, options).session;
    expect(session).toMatchObject({ state: "QUESTION_CLOSED" });
    session = apply(session, before, { type: "rerun", role: "control", questionIndex: 1 }, 5500, options).session;
    expect(session).toMatchObject({ state: "QUESTION_OPEN" });
    expect(session.questionTiming!["1"].closed).toBeUndefined();
    session = { ...session, deckSnapshot: after };
    for (const [type, at] of [["previous", 6000], ["next", 7000]] as const) session = apply(session, after, { type }, at, options).session;
    expect(session).toMatchObject({ currentQuestionIndex: 1, state: "QUESTION_OPEN" });
  });
  it("does not show an empty leaderboard when the only scored question is asked again", () => {
    // A poll, then the only scored question.
    const quiz = quizOf([2, 1], [0, 1]), run = (from: Session, command: Command, at: number) => apply(from, quiz, command, at).session;
    let session = sessionOf("presenter-paced");
    for (const type of ["start", "close", "reveal", "next", "close", "reveal"] as const) session = run(session, { type } as Command, 1000);
    session = run(run(session, { type: "rerun", role: "control", questionIndex: 1 }, 2000), { type: "previous" }, 3000);
    expect(session).toMatchObject({ currentQuestionIndex: 0, state: "REVEAL" });
    expect(() => run(session, { type: "leaderboardShow" }, 4000)).toThrow("Reveal a scored question");
  });
  it("goes back to the reveal when a first order leaves the leaderboard on screen with nothing to count", () => {
    // A poll, then the only scored question, which is asked again. Without an order the board still shows.
    const before = quizOf([2, 1]), after = quizOf([2, 1, 0], [2, 0, 1]);
    let session = sessionOf("presenter-paced");
    for (const type of ["start", "close", "reveal", "next", "close", "reveal"] as const) session = apply(session, before, { type } as Command, 1000).session;
    session = apply(session, before, { type: "rerun", role: "control", questionIndex: 1 }, 2000).session;
    for (const type of ["previous", "leaderboardShow"] as const) session = apply(session, before, { type }, 3000).session;
    expect(session.state).toBe("LEADERBOARD");
    session = { ...session, deckSnapshot: after };
    for (const view of ["control", "display"] as const) {
      const shown = apply(session, after, { type: "snapshot", view, isReconnect: true }, 4000);
      expect(shown.session.state).toBe("REVEAL");
      expect(shown.messages.map((message) => message.event)).toEqual(expect.arrayContaining([SocketEvents.QUESTION_OPEN, SocketEvents.RESULTS_REVEAL]));
    }
    expect(apply(session, after, { type: "next" }, 5000).session).toMatchObject({ currentQuestionIndex: 1, state: "QUESTION_OPEN" });
    // A board that still has something to count stays.
    const counted = { ...session, revealedQuestionIndexes: new Set([0, 1]) };
    expect(apply(counted, after, { type: "snapshot", view: "display" }, 4000).session.state).toBe("LEADERBOARD");
  });
  it("counts only revealed questions on a leaderboard shown while another is still open", () => {
    const { quiz, session } = started(), run = (from: Session, type: string, at: number) => apply(from, quiz, { type } as Command, at);
    // Item 4 is open and Ann answers it. The presenter goes back twice, to revealed item 1, and shows the board.
    let at = apply(session, quiz, { type: "answerSubmit", studentId: "ann", sessionToken: "token", payload: { questionIndex: 1, selectedOptions: ["A"] } }, 2000).session;
    expect(at.submissions).toHaveLength(1);
    at = run(run(at, "previous", 3000).session, "previous", 4000).session;
    const shown = run(at, "leaderboardShow", 5000), boards = shown.messages.filter((message) => message.event === SocketEvents.LEADERBOARD_UPDATE);
    expect(boards.map((board) => board.audience)).toEqual(["control", "public"]);
    const again = (["control", "display"] as const).flatMap((view) => apply(shown.session, quiz, { type: "snapshot", view }, 6000).messages).filter((message) => message.event === SocketEvents.LEADERBOARD_UPDATE);
    expect(again).toHaveLength(2);
    for (const board of [...boards, ...again]) {
      const payload = board.payload as { entries: { correctCount: number }[]; totalQuestions: number };
      expect([payload.totalQuestions, payload.entries.map((entry) => entry.correctCount)]).toEqual([1, [0, 0]]);
    }
    // The final results count everything that was shown.
    const ended = run(shown.session, "end", 7000).session;
    expect(participantResultsPayload(ended, quiz, "ann", 8000)).toMatchObject({ summary: { scoredQuestionCount: 3 } });
  });
  it("does not send the answer to a closed question when the host repeats its messages", () => {
    const { quiz, session } = started(), closed = apply(session, quiz, { type: "close" }, 6000).session;
    const repeated = apply(closed, quiz, { type: "broadcastReveal" }, 7000);
    expect(repeated.messages.map((message) => message.event)).not.toContain(SocketEvents.RESULTS_REVEAL);
    expect(JSON.stringify(repeated.messages)).not.toContain("Explanation 4");
  });
  it("brings its own counts when a self-paced presenter goes back to it", () => {
    const before = quizOf([1, 4]), quiz = quizOf([1, 4, 6], [0, 2, 1]);
    let session = sessionOf("self-paced");
    for (const type of ["start", "next"]) session = apply(session, before, { type } as Command, 1000).session;
    const back = apply({ ...session, deckSnapshot: quiz }, quiz, { type: "previous" }, 2000);
    expect(back.messages.filter((message) => message.event === SocketEvents.ANSWER_COUNT).map((message) => message.payload)).toEqual([expect.objectContaining({ questionIndex: 2, submitted: 0 })]);
  });
  it("reveals a closed answer only through Reveal", () => {
    const { quiz, session } = started(), closed = apply(session, quiz, { type: "close" }, 6000).session;
    expect(() => apply(closed, quiz, { type: "leaderboardShow" }, 7000)).toThrow(StateTransitionError);
    expect(() => apply(closed, quiz, { type: "leaderboardHide" }, 7000)).toThrow("The leaderboard is not showing.");
  });
  it("opens afresh after a re-run", () => {
    const { quiz, step } = left(true, [0, 1, 2]);
    const closed = step("next", 5000).session, again = apply(closed, quiz, { type: "rerun", role: "control", questionIndex: 1 }, 6000).session;
    expect(again).toMatchObject({ state: "QUESTION_OPEN", questionStartedAt: 6000 });
    expect(again.questionTiming!["1"].closed).toBeUndefined();
  });
  it("can be reached from the final leaderboard", () => {
    const { quiz, session } = started();
    const step = (from: Session, type: string, now: number) => apply(from, quiz, { type, role: "control" } as unknown as Command, now).session;
    let at = session;
    for (const type of ["close", "reveal", "leaderboardShow"]) at = step(at, type, 6000);
    at = step(at, "leaderboardHide", 7000);
    expect(at).toMatchObject({ currentQuestionIndex: 1, state: "REVEAL" });
    expect(step(at, "previous", 8000)).toMatchObject({ currentQuestionIndex: 2, state: "QUESTION_OPEN" });
  });
  it("leaves Back as it was when there is no stored order", () => {
    const quiz = quizOf([1, 4]);
    const session = { ...sessionOf("presenter-paced"), state: "REVEAL", currentQuestionIndex: 1, deckSnapshot: quiz } as Session;
    expect(apply(session, quiz, { type: "previous", role: "control" } as unknown as Command, 5000).session.state).toBe("REVEAL");
  });
});

describe("a stored order that cannot be trusted", () => {
  it("cannot be changed in place once it was read", () => {
    const order = [2, 0, 1], deck = { ...quizOf([0, 1, 2]), itemOrder: order };
    expect(itemPosition(deck, 2)).toBe(0);
    expect(() => order.reverse()).toThrow(TypeError);
    expect(itemPosition({ ...deck, itemOrder: [1, 0, 2] }, 2)).toBe(2);
  });
  const quiz = quizOf([0, 1, 2], [2, 0, 1]);
  it("is refused when the session is read back", () => {
    const stored = (itemOrderList: unknown) => serializeSession({ ...sessionOf("self-paced"), deckSnapshot: { ...quiz, itemOrder: itemOrderList as number[] } });
    expect(deserializeSession(stored([2, 0, 1])).deckSnapshot!.itemOrder).toEqual([2, 0, 1]);
    for (const damaged of [[], [2, 0, 0], [2, 0, 3], [2, 0, null], "201"]) expect(() => deserializeSession(stored(damaged))).toThrow("Invalid item order.");
  });
  it("is refused without a policy, whose release rule does not know what was shown", () => {
    const legacy = { ...sessionOf("presenter-paced"), policy: undefined } as Session;
    expect(() => apply(legacy, quiz, { type: "start" }, 1000)).toThrow("needs a session policy");
    expect(() => releasedQuestionIndexes(legacy, quiz)).toThrow("needs a session policy");
    expect(() => publicQuestionPayload({ ...legacy, currentQuestionIndex: 2 } as Session, quiz, 0, 1000)).toThrow("needs a session policy");
  });
});

it("lists a participant's own answers in the order the items are shown", () => {
  const quiz = quizOf([1, 4, 6], [2, 0, 1]), session = { ...sessionOf("self-paced"), deckSnapshot: quiz, state: "QUESTION_OPEN", currentQuestionIndex: 2,
    submissions: [0, 1, 2].map((questionIndex) => ({ studentId: "ann", questionIndex, selectedOptions: ["A"], submittedAt: 1, responseTimeMs: 1 })) } as Session;
  expect(ownAnswers(session, quiz, "ann").map((answer) => answer.questionIndex)).toEqual([2, 0, 1]);
});
