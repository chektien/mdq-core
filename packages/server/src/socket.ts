import { sessionAvailabilityPhase } from "./availability";
import { isSelfPaced } from "./policy";
import { isSlideType } from "@mdq/shared";
import { Server as HttpServer } from "http";
import { Server, Socket } from "socket.io";
import { SEAT_TAKEN_MESSAGE, SocketEvents, StudentJoinPayload, StudentJoinedPayload, AnswerSubmitPayload, TICK_INTERVAL_MS, Quiz, Session, SOCKET_ROLES, type SocketRole } from "@mdq/shared";
import { getSession, MAX_TIMER_MS } from "./session";
import { apply, audienceReaches, type Audience, type EngineMessage, type EngineResult } from "./engine";
import { getQuestionType } from "./scoring";
import { isInstructorAuthEnabled, getInstructorSessionFromCookie, hasValidInstructorSession } from "./instructor-auth";

const sessionTimers = new Map<string, NodeJS.Timeout>();
const tickTimers = new Map<string, NodeJS.Timeout>();
let quizStore: Map<string, Quiz>;
/** Every socket of a session: the instructor's, the projector's and the participants'. */
const sessionRoom = (id: string) => `session:${id}`;
/** The sockets of one role, so a message goes only to the roles its audience reaches. */
const roleRoom = (id: string, role: SocketRole) => `session:${id}:${role}`;
const audienceRooms = (id: string, audience: Audience): string[] => audience === "all"
  ? [sessionRoom(id)]
  : SOCKET_ROLES.filter((role) => audienceReaches(audience, role)).map((role) => roleRoom(id, role));
const logActivity = (message: string) => console.log(`[mdq activity] ${message}`);

export function clearSessionTimers(sessionId: string): void {
  const timer = sessionTimers.get(sessionId);
  if (timer) clearTimeout(timer);
  sessionTimers.delete(sessionId);
  const tick = tickTimers.get(sessionId);
  if (tick) clearInterval(tick);
  tickTimers.delete(sessionId);
}

/**
 * Send each message to the sockets its audience reaches: `all` to the whole
 * session, the others to the role rooms they name, and a participant message
 * to that participant's own socket. A socket passed as `directSocket` (a
 * snapshot for one connection) gets every message, already built for its role.
 */
export function emitMessages(io: Server, sessionId: string, messages: EngineMessage[], directSocket?: Socket): void {
  for (const { audience, event, payload } of messages) {
    if (audience.startsWith("participant:")) {
      const id = audience.slice("participant:".length);
      io.to(getSession(sessionId)?.participants.get(id)?.socketId || id).emit(event, payload);
    } else if (directSocket) {
      directSocket.emit(event, payload);
    } else {
      const rooms = audienceRooms(sessionId, audience);
      io.to(rooms.length === 1 ? rooms[0] : rooms).emit(event, payload);
    }
  }
}

function applyAndEmit(io: Server, session: Session, quiz: Quiz, command: Parameters<typeof apply>[2], directSocket?: Socket): EngineResult {
  const result = apply(session, quiz, command, Date.now());
  Object.assign(session, result.session);
  emitMessages(io, session.sessionId, result.messages, directSocket);
  return result;
}

/** What the adapter remembers about a socket that joined as a participant. */
type ParticipantSocket = Socket & { _studentId?: string; _sessionToken?: string };

/**
 * After a join took over a freed seat, tell every other connection of that participant
 * (the old device) that it has lost the seat, and take it out of the class broadcasts.
 */
function releaseOldDevices(io: Server, sessionId: string, seatTaken: NonNullable<EngineResult["seatTaken"]>): void {
  const room = roleRoom(sessionId, "participant");
  for (const id of [...(io.sockets.adapter.rooms.get(room) ?? [])]) {
    const old = io.sockets.sockets.get(id) as ParticipantSocket | undefined;
    if (!old || old._studentId !== seatTaken.participantId || old._sessionToken === seatTaken.sessionToken) continue;
    old.emit(SocketEvents.SEAT_TAKEN, { reason: SEAT_TAKEN_MESSAGE });
    old.leave(room);
    old.leave(sessionRoom(sessionId));
  }
}

export function setupSocket(httpServer: HttpServer, quizzes: Map<string, Quiz>): Server {
  quizStore = quizzes;
  const io = new Server(httpServer, { cors: { origin: "*", methods: ["GET", "POST"] } });
  io.on("connection", (socket: Socket) => {
    const sessionId = socket.handshake.auth?.sessionId as string || socket.handshake.query?.sessionId as string;
    if (!sessionId) {
      socket.emit(SocketEvents.STUDENT_REJECTED, { reason: "Missing sessionId" });
      logActivity(`reject socket=${socket.id} reason=missing-session-id`);
      socket.disconnect(); return;
    }
    const session = getSession(sessionId);
    if (!session) {
      socket.emit(SocketEvents.STUDENT_REJECTED, { reason: "Session not found" });
      logActivity(`reject socket=${socket.id} session=${sessionId} reason=session-not-found`);
      socket.disconnect(); return;
    }
    if (sessionAvailabilityPhase(session, Date.now()) === "deleted") {
      socket.emit(SocketEvents.STUDENT_REJECTED, { reason: "Session data has been deleted" });
      socket.disconnect(); return;
    }
    const quiz = session.deckSnapshot ?? quizStore.get(session.week);
    if (quiz) {
      const repaired = apply(session, quiz, { type: "repairClosedSlide" }, Date.now());
      if (repaired.session.state !== session.state) {
        Object.assign(session, repaired.session);
        clearSessionTimers(sessionId);
        emitMessages(io, sessionId, repaired.messages);
        logActivity(`repaired closed slide session=${sessionId} q=${session.currentQuestionIndex} state=${session.state}`);
      }
    }
    if (session.state === "ENDED") {
      socket.emit(SocketEvents.STUDENT_REJECTED, { reason: "Session has ended" });
      logActivity(`reject socket=${socket.id} session=${sessionId} reason=session-ended`);
      socket.disconnect(); return;
    }
    const role = socket.handshake.auth?.role as string || socket.handshake.query?.role as string;
    if (role === "instructor" || role === "presentation") {
      if (isInstructorAuthEnabled()) {
        const token = getInstructorSessionFromCookie(socket.handshake.headers.cookie);
        if (!token || !hasValidInstructorSession(token)) {
          socket.emit(SocketEvents.STUDENT_REJECTED, { reason: "Instructor login required" });
          socket.disconnect(); return;
        }
      }
      // The projector is a display socket; everything else that gets this far is the instructor's control socket.
      const view = role === "presentation" ? "display" : "control";
      socket.join(sessionRoom(sessionId));
      socket.join(roleRoom(sessionId, view === "display" ? "display" : "control"));
      if (quiz) emitMessages(io, sessionId, apply(session, quiz, { type: "participants" }, Date.now()).messages);
      if (quiz) emitMessages(io, sessionId, apply(session, quiz, { type: "snapshot", view }, Date.now()).messages, socket);
      socket.on("disconnect", () => logActivity(`${role} disconnected session=${sessionId} socket=${socket.id}`));
    }
    socket.on(SocketEvents.STUDENT_JOIN, (payload: StudentJoinPayload) => {
      if (!quiz) return;
      const result = apply(session, quiz, { type: "join", payload, socketId: socket.id, newToken: crypto.randomUUID(), newPublicKey: crypto.randomUUID() }, Date.now());
      Object.assign(session, result.session);
      const joined = result.messages.find((m) => m.event === SocketEvents.STUDENT_JOINED)?.payload as StudentJoinedPayload | undefined;
      if (joined) {
        socket.join(sessionRoom(sessionId));
        socket.join(roleRoom(sessionId, "participant"));
        (socket as ParticipantSocket)._studentId = joined.participantId;
        (socket as ParticipantSocket)._sessionToken = joined.sessionToken;
      }
      emitMessages(io, sessionId, result.messages);
      if (result.seatTaken) releaseOldDevices(io, sessionId, result.seatTaken);
    });
    socket.on(SocketEvents.ANSWER_SUBMIT, (payload: AnswerSubmitPayload) => {
      if (!quiz) return;
      const { _studentId: studentId, _sessionToken: sessionToken } = socket as ParticipantSocket;
      // The engine refuses a token the seat has moved away from; a second tab with the current token still answers.
      // The local server deliberately uses the engine's default open-response language filter.
      const result = apply(session, quiz, { type: "answerSubmit", studentId, sessionToken, payload }, Date.now());
      Object.assign(session, result.session);
      // The answer's own outcome goes to the socket that asked, not to whichever socket holds the seat now.
      // Live poll counts addressed to other voters go to those voters, through the usual routing.
      for (const item of result.messages) {
        if (item.audience.startsWith("participant:") && item.event !== SocketEvents.POLL_LIVE) socket.emit(item.event, item.payload);
        else emitMessages(io, sessionId, [item]);
      }
    });
    socket.on("disconnect", () => {
      const studentId = (socket as ParticipantSocket)._studentId;
      if (studentId && quiz) applyAndEmit(io, session, quiz, { type: "disconnect", studentId, socketId: socket.id });
    });
  });
  return io;
}

/** Schedule the existing ticks and automatic close using the engine deadline. */
export function startQuestionTimer(io: Server, session: Session, sessionId: string, timeLimitSec: number | null, nextDeadline?: number | null): void {
  clearSessionTimers(sessionId);
  if (isSelfPaced(session) || nextDeadline === null) return;
  const quiz = session.deckSnapshot ?? quizStore.get(session.week);
  if (!quiz) return;
  // An adapter may still pass timing from a reloaded or removed source. New sessions
  // use only the frozen item; preserve caller-supplied timer overrides for legacy sessions.
  if (session.deckSnapshot) timeLimitSec = session.deckSnapshot.questions[session.currentQuestionIndex]?.timeLimitSec ?? null;
  if (timeLimitSec === null) return;
  const timedIndex = session.currentQuestionIndex;
  const timedStart = session.questionStartedAt;
  const restartCount = session.questionTiming?.[String(timedIndex)]?.restarts.length ?? 0;
  const due = nextDeadline ?? session.questionDeadlineAt ?? ((timedStart ?? Date.now()) + timeLimitSec * 1000);
  const isCurrent = () => sessionAvailabilityPhase(session, Date.now()) === "active" && session.state === "QUESTION_OPEN" && session.currentQuestionIndex === timedIndex
    && session.questionStartedAt === timedStart
    && (session.questionTiming?.[String(timedIndex)]?.restarts.length ?? 0) === restartCount
    && !isSlideType(getQuestionType(quiz.questions[timedIndex]));
  const tick = setInterval(() => {
    if (tickTimers.get(sessionId) !== tick || !isCurrent()) { if (tickTimers.get(sessionId) === tick) clearSessionTimers(sessionId); return; }
    const remaining = Math.max(0, Math.ceil((due - Date.now()) / 1000));
    emitMessages(io, sessionId, apply(session, quiz, { type: "tick", remainingSec: remaining }, Date.now()).messages);
  }, TICK_INTERVAL_MS);
  tickTimers.set(sessionId, tick);
  const close = () => {
    // A caller-supplied time limit has no engine deadline, so the adapter closes the item it has confirmed is current.
    const result = nextDeadline == null
      ? apply(session, quiz, { type: "close" }, Date.now())
      : apply(session, quiz, { type: "timeout", deadline: due, questionIndex: timedIndex, startedAt: timedStart, restartCount }, Date.now());
    Object.assign(session, result.session);
    emitMessages(io, sessionId, result.messages);
  };
  let timer: NodeJS.Timeout;
  // Node fires a longer timer at once, so a long question waits in turns until it is due.
  const arm = () => {
    const left = due - Date.now();
    timer = setTimeout(() => {
      if (sessionTimers.get(sessionId) !== timer || !isCurrent()) { if (sessionTimers.get(sessionId) === timer) clearSessionTimers(sessionId); return; }
      // A wait that ends early, or a clock set back, leaves time to go.
      if (Date.now() < due) { arm(); return; }
      clearSessionTimers(sessionId);
      close();
    }, Math.min(MAX_TIMER_MS, Math.max(0, left)));
    sessionTimers.set(sessionId, timer);
  };
  arm();
}

/** Compatibility entry points used by existing in-process callers. */
export function broadcastQuestionOpen(io: Server, session: Session, sessionId: string, quiz: Quiz): void {
  quiz = session.deckSnapshot ?? quiz;
  clearSessionTimers(sessionId);
  const result = apply(session, quiz, { type: "broadcastOpen" }, Date.now());
  Object.assign(session, result.session);
  emitMessages(io, sessionId, result.messages);
  if (result.nextDeadline !== null) {
    startQuestionTimer(io, session, sessionId, quiz.questions[session.currentQuestionIndex].timeLimitSec, result.nextDeadline);
  }
}
export function broadcastReveal(io: Server, session: Session, sessionId: string, quiz: Quiz): void {
  clearSessionTimers(sessionId);
  emitMessages(io, sessionId, apply(session, quiz, { type: "broadcastReveal" }, Date.now()).messages);
}
export function broadcastLeaderboard(io: Server, session: Session, sessionId: string, quiz: Quiz): void {
  emitMessages(io, sessionId, apply(session, quiz, { type: "broadcastLeaderboard" }, Date.now()).messages);
}
