import type { DeckStyle, DeckStyleSettings } from "./deck-style";
// ──────────────────────────────────────────────
// mdq shared contracts
// Single source of truth for types, events, REST
// paths, and session state transitions.
// ──────────────────────────────────────────────

// ── Session States ──────────────────────────
export const SESSION_STATES = [
  "LOBBY",
  "QUESTION_OPEN",
  "QUESTION_CLOSED",
  "REVEAL",
  "LEADERBOARD",
  "ENDED",
] as const;

export type SessionState = (typeof SESSION_STATES)[number];

/**
 * Valid state transitions. Key = current state, value = set of allowed next states.
 * Transitions are instructor-controlled except QUESTION_OPEN -> QUESTION_CLOSED
 * which also happens automatically when the timer expires. A session can be
 * ended from the lobby before it starts.
 */
export const STATE_TRANSITIONS: Record<SessionState, readonly SessionState[]> = {
  LOBBY: ["QUESTION_OPEN", "ENDED"],
  QUESTION_OPEN: ["QUESTION_CLOSED", "ENDED"],
  QUESTION_CLOSED: ["REVEAL"],
  REVEAL: ["QUESTION_OPEN", "LEADERBOARD"],
  LEADERBOARD: ["REVEAL", "ENDED"],
  ENDED: [],
};

// ── Socket.IO Event Names ───────────────────
export const SocketEvents = {
  // Client -> Server
  STUDENT_JOIN: "student:join",
  ANSWER_SUBMIT: "answer:submit",

  // Server -> Client (targeted)
  STUDENT_JOINED: "student:joined",
  STUDENT_REJECTED: "student:rejected",
  ANSWER_ACCEPTED: "answer:accepted",
  ANSWER_REJECTED: "answer:rejected",
  /** Sent to a device whose seat was freed and taken by another device; it carries a plain `reason`. */
  SEAT_TAKEN: "seat:taken",

  // Server -> Instructor
  SESSION_PARTICIPANTS: "session:participants",
  ANSWER_COUNT: "answer:count",
  RESULTS_DISTRIBUTION: "results:distribution",
  POLL_LIVE: "poll:live",

  // Server -> All
  QUESTION_OPEN: "question:open",
  QUESTION_TICK: "question:tick",
  QUESTION_CLOSE: "question:close",
  RESULTS_REVEAL: "results:reveal",
  LEADERBOARD_UPDATE: "leaderboard:update",
  SESSION_STATE: "session:state",
  SESSION_AVAILABILITY: "session:availability",
} as const;

// ── Socket.IO Payload Types ─────────────────

export interface StudentJoinPayload {
  /**
   * The Participant ID. A deck that turns Participant IDs off (`participant-id: false`)
   * takes the name as the ID, so a first join carries only `displayName`; a
   * rejoin may send the `participantId` it was given here instead.
   */
  studentId?: string;
  displayName?: string;
  sessionToken?: string;
  clientInstanceId?: string;
}

/** Identifies the accepted question, attempt and optional acceptance order. */
export interface AnswerAcceptedPayload {
  questionIndex: number;
  /** Accepted attempt. Absent means 1. */
  attempt?: number;
  /** Server-owned order within this seat, question and attempt after a re-run. Absent means unordered. */
  acceptedRevision?: number;
}

/**
 * One of the participant's accepted answers. `selectedOptions` holds zero-based
 * positions in the question's `options` list.
 */
export interface StudentAnswer extends AnswerAcceptedPayload {
  selectedOptions: number[];
  responseText?: string;
}

export interface StudentJoinedPayload {
  /** Sparse attempt watermarks, present only after a re-run. */
  questionAttempts?: Record<string, number>;
  participantId: string;
  sessionToken: string;
  sessionState: SessionState;
  availability?: SessionAvailabilityPayload;
  currentQuestion?: number;
  answeredQuestions?: number[]; // question indices already answered
  /**
   * The joining student's own submissions, so a reloaded page can show what
   * they chose. Sent only to that student; never includes anyone else's.
   */
  answers?: StudentAnswer[];
  /**
   * The random key public payloads use for this participant instead of the
   * Participant ID. A phone matches it against leaderboard and response rows to
   * find its own.
   */
  publicKey: string;
  /**
   * The name shown for this participant to everyone else: their name, made
   * unique in the session (`Alex`, then `Alex (2)`), or `Participant 3` when
   * they gave no name. It never changes once assigned.
   */
  label: string;
  /**
   * Set when the label is not simply what the participant typed, and says
   * why in a sentence for the waiting screen.
   */
  labelNote?: string;
  /** The deck's title, for the leaderboard heading. Empty or absent when the deck has none. */
  deckTitle?: string;
}

export interface StudentRejectedPayload {
  reason: string;
}

export type QuestionType = "multiple_choice" | "poll" | "open_response" | "slide" | "cover";
/** Content-only items share navigation, counting and submission rules. */
export function isSlideType(type: unknown): type is "slide" | "cover" {
  return type === "slide" || type === "cover";
}

/** The first top-level paragraph is the subtitle; lists and later paragraphs are metadata.
 * Input is rendered Markdown. Consumers still sanitize it before displaying it. */
export function splitCoverHtml(html: string): { subtitleHtml: string; metaHtml: string } {
  // Walk element boundaries: paragraphs inside lists/quotes are not subtitles,
  // and every other block (including nested lists) must survive intact.
  const stack: string[] = [];
  const voidTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  let paragraphStart = -1;
  const tags = /<!--[\s\S]*?-->|<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
  for (const match of html.matchAll(tags)) {
    if (!match[1]) continue;
    const tag = match[1].toLowerCase();
    const closing = match[0].startsWith("</");
    if (!closing) {
      if (stack.length === 0 && tag === "p") paragraphStart = match.index!;
      if (!voidTags.has(tag) && !match[0].endsWith("/>")) stack.push(tag);
    } else {
      const at = stack.lastIndexOf(tag);
      if (at >= 0) stack.length = at;
      if (tag === "p" && stack.length === 0 && paragraphStart >= 0) {
        const end = match.index! + match[0].length;
        return { subtitleHtml: html.slice(paragraphStart, end),
          metaHtml: (html.slice(0, paragraphStart) + html.slice(end)).trim() };
      }
    }
  }
  return { subtitleHtml: "", metaHtml: html.trim() };
}

export type DeckTheme = "dark" | "light";
/**
 * Every supported slide color palette, in the order they are documented and
 * listed in messages. Adding a palette starts with one more entry here.
 */
export const DECK_PALETTES = [
  "classic",
  "gruvbox",
  "rose-pine",
  "catppuccin",
  "seoul256",
  "ayu",
  "tomorrow",
  "nord-aurora",
] as const;
/** Slide color palette, chosen independently of the light/dark theme. */
export type DeckPalette = (typeof DECK_PALETTES)[number];

/** True when `value` is exactly one of the supported palette names. */
export function isDeckPalette(value: unknown): value is DeckPalette {
  return typeof value === "string" && (DECK_PALETTES as readonly string[]).includes(value);
}

/** Resolve a palette name, including retired names mapped to the standard look. */
export function parseDeckPalette(value: unknown): DeckPalette | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  // Keep existing decks/configuration readable without retaining the retired
  // theme's colours or offering it as a supported choice.
  if (normalized === "tokyo-night") return "classic";
  return isDeckPalette(normalized) ? normalized : undefined;
}

/** The palette names as prose for messages: "a, b, or c". */
export function describeDeckPalettes(): string {
  const names = [...DECK_PALETTES];
  const last = names.pop();
  return `${names.join(", ")}, or ${last}`;
}

export interface FoldoutNote {
  id: string;
  scope: "section" | "bullet";
  audience: "presenter" | "attendee";
  title?: string;
  bodyMd: string;
  bodyHtml: string;
}

export type MediaPosition = "right" | "left" | "top" | "bottom" | "background";

/**
 * Presenter notes delivered to the instructor controller only, via the
 * instructor-authenticated GET /api/deck/:week/presenter-notes endpoint.
 * They are never broadcast on any session/socket payload. When the
 * `presenterNotes` runtime config is disabled the server returns
 * `enabled: false` with an empty `items` list so no UI can render.
 */
export interface PresenterNoteItem {
  questionIndex: number;
  notes: FoldoutNote[];
}

export interface PresenterNotesResponse {
  enabled: boolean;
  defaultOpen: boolean;
  items: PresenterNoteItem[];
}

/**
 * A contained, clickable playable-video card for a slide. Rendered as a
 * poster thumbnail with a visible fallback link; clicking opens a modal
 * player. Audience-safe (public embed URL), so it is carried on the
 * question:open payload for the projector, unlike presenter notes.
 */
export interface SlideVideo {
  /** The address the player loads: the iframe source, or the video file. */
  embedUrl: string;
  thumbnail?: string;
  caption?: string;
  label?: string;
  /**
   * Set when the video came from a `[Video: label](url)` link. Nothing is
   * requested from the provider until the viewer presses play.
   */
  link?: SlideVideoLink;
}

export interface SlideVideoLink {
  /** The address the author wrote, offered as the "Open video" link. */
  url: string;
  provider: "youtube" | "vimeo" | "file";
  /** How the player loads: an iframe (YouTube, Vimeo) or a native video element (a direct file). */
  mode: "iframe" | "file";
  startSeconds?: number;
}

export interface SlideMedia {
  src: string;
  alt: string;
  title?: string;
  position?: MediaPosition;
  opacity?: number;
  /**
   * Optional grouping label. Images sharing a group render together under a
   * group heading (e.g. a "BEFORE" cluster next to an "AFTER" result). Set on
   * a slide with the `media-group: <label>` directive, which applies to every
   * image that follows it until the next directive. Generic and deck-agnostic.
   */
  group?: string;
}

export interface SlideBackground {
  src: string;
  position?: string;
  size?: string;
}

export interface SlideReference {
  id: string;
  textMd: string;
  html: string;
}

export interface SlideLiveEmbed {
  url: string;
  titleOverlay?: boolean;
  interactive?: boolean;
}

/**
 * One open response. Only control sockets (the instructor) get `studentId`,
 * `displayName` and `hidden`; every other audience sees `publicKey` and
 * `label`, and only for responses that are not hidden.
 */
export interface OpenResponseEntry {
  publicKey: string;
  label: string;
  studentId?: string;
  displayName?: string;
  responseText: string;
  submittedAt: number;
  /** Control sockets only: the presenter has hidden this response from the projector. */
  hidden?: boolean;
}

/** The body of the presenter's request to hide or show one open response. */
export interface ResponseVisibilityRequest {
  questionIndex: number;
  /** The `publicKey` of the response, as the instructor's payloads carry it. */
  publicKey: string;
  hidden: boolean;
  /** The words the presenter read before showing it. Other words are refused, so an edit on its way is not shown unseen. */
  reviewed?: string;
}

/** Show or hide all existing responses to the current item. Future responses keep the session default. */
export interface ResponsesVisibilityRequest {
  questionIndex: number;
  hidden: boolean;
  /** The words the presenter read, by `publicKey`, before showing them. A new or edited response stays as it was. */
  reviewed?: Record<string, string>;
}

/** A session-only presenter override for a poll's live results. */
export interface LiveResultsRequest {
  questionIndex: number;
  visible: boolean;
}

/** What a device is told when its seat was freed and another device took it. */
export const SEAT_TAKEN_MESSAGE = "You joined on another device. This screen is no longer in the session.";

/** The body of the presenter's request to free one participant's seat so they can rejoin from a new device. */
export interface ReleaseSeatRequest {
  /** The `publicKey` of the participant, as the instructor's participant list carries it. */
  publicKey: string;
}

/** The body of the presenter's request to stop (or allow again) new participants joining. */
export interface JoinLockRequest {
  locked: boolean;
}

/** What a new participant is told while joining is locked. Someone who already has a seat can still rejoin it. */
export const JOIN_LOCKED_MESSAGE = "This session is not taking new participants. Ask the presenter.";

export interface QuestionOpenPayload {
  /** Optional host content version. Participants echo it with the displayed item's answer. */
  contentVersion?: number;
  questionIndex: number;
  /** Where the item is shown, from 0. Sent only in a session with a stored item order. Otherwise it is `questionIndex`. */
  itemPosition?: number;
  topic: string;
  text: string; // rendered HTML
  questionType?: QuestionType;
  attendeeNotes?: FoldoutNote[];
  slideMedia?: SlideMedia[];
  slideMediaPosition?: MediaPosition;
  slideMediaOpacity?: number;
  slideBackground?: SlideBackground;
  slideLiveEmbed?: SlideLiveEmbed;
  slideVideo?: SlideVideo;
  slideReferences?: SlideReference[];
  /** The deck's header appearance settings as slide-surface custom properties. Absent when the deck has none. */
  deckStyle?: DeckStyle;
  options: { label: string; text: string }[];
  allowsMultiple: boolean;
  isPoll?: boolean;
  /** Effective session setting. Absent means live results are off. */
  liveResults?: boolean;
  /** null means the presenter closes this question; content items retain 0. */
  timeLimitSec: number | null;
  startedAt: number; // unix ms
  /** Authoritative deadline; null explicitly means no countdown. */
  deadlineAt?: number | null;
  /** Absent on restored legacy sessions whose first opening is unknown. */
  firstOpenedAt?: number;
  /** Server clock at payload creation, including observational replays. */
  serverNow?: number;
  /** Position among the deck's questions, counting questions only (slides are skipped). Absent on a slide. */
  questionNumber?: number;
  /** How many questions the deck has, not counting slides. */
  questionTotal?: number;
  /** Which time this question is asked. It is 2 or more after a re-run and absent the first time. */
  attempt?: number;
}

export interface QuestionTickPayload {
  remainingSec: number;
}

export interface AnswerSubmitPayload {
  /** Displayed host content version; the host validates it before stamping an accepted submission. */
  contentVersion?: number;
  /** The attempt being answered. Omit only for attempt 1, for compatibility with older clients. */
  attempt?: number;
  questionIndex: number;
  selectedOptions?: string[];
  responseText?: string;
}

export interface AnswerAcceptedPayload {
  questionIndex: number;
}

export interface AnswerRejectedPayload {
  questionIndex: number;
  reason: string;
}

export interface AnswerCountPayload {
  /** Control only: this session requires the presenter to show new responses. */
  openResponsesHiddenByDefault?: boolean;
  /** Session-wide evidence, independent of the current question. */
  hasAnswers?: true;
  questionIndex: number;
  submitted: number;
  total: number;
  openResponses?: OpenResponseEntry[];
  /** Real response count, including responses hidden from the projector. */
  openResponseTotal?: number;
}

export interface QuestionClosePayload {
  questionIndex: number;
  /** True when the timer ran out; absent when the presenter closed the question early. */
  timedOut?: true;
}

export interface ResultsDistributionPayload {
  questionIndex: number;
  distribution: Record<string, number>;
}

/** Aggregate voters, with each option counted at most once per voter. */
export interface PollLiveCounts {
  voters: number;
  counts: Record<string, number> | null;
}
/** Public counts are suppressed below three voters; control has no floor. */
export type PollLivePayload =
  /** `liveResults` is only on the presenter's (control) payload: whether the room sees the counts, for every open console. */
  | { questionIndex: number; voters: number; counts: Record<string, number>; liveResults?: boolean }
  | { questionIndex: number; voters: number; counts: null; floor: 3 }
  | { questionIndex: number; hidden: true };

export interface ResultsRevealPayload {
  questionIndex: number;
  questionType?: QuestionType;
  correctOptions: string[];
  explanation: string;
  distribution: Record<string, number>;
  isPoll?: boolean;
  /** Accepted voters for polls, including multi-select polls. */
  voters?: number;
  openResponses?: OpenResponseEntry[];
  /** Real response count, including responses hidden from the projector. */
  openResponseTotal?: number;
}

export interface LeaderboardEntry {
  rank: number;
  studentId: string;
  displayName?: string;
  correctCount: number;
  totalTimeMs: number;
}

/**
 * One leaderboard row as sent to sockets. Only control sockets (the
 * instructor) get `studentId` and `displayName`; every other audience sees
 * `publicKey` and `label`.
 */
export interface LeaderboardRow {
  rank: number;
  publicKey: string;
  label: string;
  studentId?: string;
  displayName?: string;
  correctCount: number;
  totalTimeMs?: number;
}

export interface LeaderboardUpdatePayload {
  entries: LeaderboardRow[];
  totalQuestions: number;
}

export interface SessionStatePayload {
  /** Current own answers in participant snapshots after a re-run, sent only to that participant. */
  answers?: StudentAnswer[];
  /** Current attempts above 1. Present after a re-run so item lists refresh even when state stays the same. */
  questionAttempts?: Record<string, number>;
  policy?: SessionPolicy;
  effectiveRanking?: "correctness" | "speed" | "legacy";
  availability?: SessionAvailabilityPayload;
  /** Present once the session has any submissions, including after it ends. */
  hasAnswers?: true;
  state: SessionState;
  questionIndex?: number;
}

/**
 * The joined participants. Control sockets also get each `studentId` and
 * `displayName`; the projector sees `publicKey` and `label` only.
 */
export interface SessionParticipantsPayload {
  count: number;
  participants: { publicKey: string; label: string; studentId?: string; displayName?: string }[];
  /**
   * Control only, and only when someone is offline: the seats that have joined but are not
   * connected now, so the presenter can free one for a new device. `released` is true once freed.
   */
  offline?: { publicKey: string; label: string; studentId: string; displayName?: string; released?: boolean }[];
  /** Control and display: present and true while the presenter has stopped new participants from joining. */
  joinLocked?: true;
}

// ── REST API Paths ──────────────────────────
export const API = {
  HEALTH: "/api/health",
  INSTRUCTOR_LOGIN: "/api/instructor/login",
  INSTRUCTOR_SESSION: "/api/instructor/session",
  INSTRUCTOR_LOGOUT: "/api/instructor/logout",
  DECKS: "/api/decks",
  DECKS_RELOAD: "/api/decks/reload",
  DECK: "/api/deck/:week",
  DECK_PRESENTER_NOTES: "/api/deck/:week/presenter-notes",
  QUIZZES: "/api/quizzes",
  QUIZZES_RELOAD: "/api/quizzes/reload",
  QUIZ: "/api/quiz/:week",
  SESSION_CREATE: "/api/session",
  SESSION_POLICY: "/api/session/:id/policy",
  SESSION_AVAILABILITY: "/api/session/:id/availability",
  SESSION_ITEMS: "/api/session/:id/items",
  SESSION_ITEM: "/api/session/:id/items/:index",
  SESSION_START: "/api/session/:id/start",
  SESSION_PREV: "/api/session/:id/prev",
  SESSION_NEXT: "/api/session/:id/next",
  SESSION_CLOSE: "/api/session/:id/close",
  SESSION_REOPEN: "/api/session/:id/reopen",
  SESSION_RESTART_COUNTDOWN: "/api/session/:id/restart-countdown",
  SESSION_REVEAL: "/api/session/:id/reveal",
  SESSION_END: "/api/session/:id/end",
  SESSION_END_ADVISORY: "/api/session/:id/end-advisory",
  SESSION_OWN_RESULTS: "/api/session/:id/own-results",
  SESSION_LEADERBOARD: "/api/session/:id/leaderboard",
  SESSION_LEADERBOARD_SHOW: "/api/session/:id/leaderboard-show",
  SESSION_LEADERBOARD_HIDE: "/api/session/:id/leaderboard-hide",
  SESSION_RESPONSE_VISIBILITY: "/api/session/:id/response-visibility",
  SESSION_RESPONSES_VISIBILITY: "/api/session/:id/responses-visibility",
  SESSION_LIVE_RESULTS: "/api/session/:id/live-results",
  SESSION_RELEASE_SEAT: "/api/session/:id/release-seat",
  SESSION_JOIN_LOCK: "/api/session/:id/join-lock",
  SESSION_RESULTS_CSV: "/api/session/:id/results.csv",
  SESSION_STATE_RESTORE: "/api/session/:id/state",
  SESSION_ACCESS_INFO: "/api/session/:id/access-info",
  SESSION_PRESENTATION: "/api/session/:id/presentation",
  SESSION_BY_CODE: "/api/session/by-code/:code",
  ACCESS_INFO: "/api/access-info",
  QR_CODE: "/api/qr/:sessionId.png",
  CUMULATIVE_LEADERBOARD: "/api/leaderboard/cumulative",
} as const;

// ── Data Model Types ────────────────────────

export interface QuestionOption {
  label: string;
  textMd: string;
  textHtml: string;
}

export interface Question {
  index: number;
  topic: string;
  subtopic?: string;
  textMd: string;
  textHtml: string;
  questionType?: QuestionType;
  attendeeNotes?: FoldoutNote[];
  presenterNotes?: FoldoutNote[];
  slideMedia?: SlideMedia[];
  slideMediaPosition?: MediaPosition;
  slideMediaOpacity?: number;
  slideBackground?: SlideBackground;
  slideLiveEmbed?: SlideLiveEmbed;
  slideVideo?: SlideVideo;
  slideReferences?: SlideReference[];
  options: QuestionOption[];
  correctOptions: string[];
  allowsMultiple: boolean;
  isPoll?: boolean;
  /** Poll-only authored setting; defaults to false. */
  liveResults?: boolean;
  explanation: string;
  timeLimitSec: number | null;
}

/**
 * A note about a deck that does not stop it loading, such as a header setting
 * that was ignored. `questionIndex` is -1 for the deck header, like
 * QuizParseError, and `lineNumber` is the line in the deck file when known.
 */
export interface ParseDiagnostic {
  severity: "info" | "warning";
  sourceFile: string;
  questionIndex: number;
  lineNumber?: number;
  message: string;
}

/** Blocking authoring issues, grouped by file without changing parser error text. */
export interface DeckValidationIssue {
  questionIndex: number;
  lineNumber?: number;
  detail: string;
  likelyFix: string;
}

export interface DeckValidationReport {
  issueCount: number;
  files: Array<{ sourceFile: string; issues: DeckValidationIssue[] }>;
}

/** Where a diagnostic points: "header, line 2", or "item 3, line 14" (items count from 1). */
export function diagnosticLocation(diagnostic: Pick<ParseDiagnostic, "questionIndex" | "lineNumber">): string {
  const place = diagnostic.questionIndex < 0 ? "header" : `item ${diagnostic.questionIndex + 1}`;
  return diagnostic.lineNumber === undefined ? place : `${place}, line ${diagnostic.lineNumber}`;
}

/** A diagnostic as one line of text: its location, a colon and its message. */
export function formatDiagnostic(diagnostic: ParseDiagnostic): string {
  return `${diagnosticLocation(diagnostic)}: ${diagnostic.message}`;
}

export interface Quiz {
  week: string;
  title: string;
  /** Optional per-deck mode from `dark: on|off`. The runtime theme remains the fallback. */
  theme?: DeckTheme;
  /** Optional per-deck colour scheme from `theme: <scheme>`. The runtime palette remains the fallback. */
  palette?: DeckPalette;
  /** Optional per-deck override. `false` disables globally enabled presenter notes. */
  presenterNotes?: boolean;
  /** Optional per-deck override for the panel's initial expanded state. */
  presenterNotesDefaultOpen?: boolean;
  /**
   * Whether the join form asks for a Participant ID (`student-id:` in the deck
   * header). Absent means on; `false` asks for a name only and uses it as the ID.
   */
  studentId?: boolean;
  /**
   * The appearance settings the deck header wrote and the parser accepted
   * (`title-size: large`, `accent-color: teal`), by dashed key. Absent when
   * the header has none.
   */
  styleSettings?: DeckStyleSettings;
  /** Those settings as CSS custom properties for the slide surface. Absent when the header has none. */
  style?: DeckStyle;
  questions: Question[];
  /**
   * The order items are shown in, as indexes into `questions`. Absent means the
   * array's own order. An adapter sets it when it adds, moves or removes items
   * in a running session: an item then keeps its index, so answers, timing and
   * reveals stay with it, and only its position changes. An index the order
   * leaves out is an item that was removed before anyone saw it. It has no
   * position and is never shown, released or counted. An order is replaced as a
   * whole: reading one freezes it.
   */
  itemOrder?: readonly number[];
  sourceFile: string;
}

/** True when `order` names at least one of `count` items, and none of them twice. */
export function isItemOrder(order: unknown, count: number): order is readonly number[] {
  return Array.isArray(order) && order.length > 0 && order.length <= count && new Set(order).size === order.length
    && Array.from(order).every((index) => Number.isInteger(index) && index >= 0 && index < count);
}

type OrderedDeck = Pick<Quiz, "questions" | "itemOrder">;
/** The place of every item, by its index, for the deck size it was checked against. Kept with its order, which is frozen when it is first read. */
const itemPlaces = new WeakMap<readonly number[], { count: number; places: (number | undefined)[] }>();

/**
 * Item indexes in the order they are shown. A present but damaged order throws:
 * guessing one could show an item, or its answer, too early.
 */
export function itemOrder(quiz: OrderedDeck): readonly number[] {
  const order = quiz.itemOrder, count = quiz.questions.length;
  if (order === undefined) return quiz.questions.map((_, index) => index);
  if (itemPlaces.get(order)?.count === count) return order;
  if (!isItemOrder(order, count)) throw new RangeError("Invalid item order.");
  const places: (number | undefined)[] = [];
  order.forEach((index, place) => { places[index] = place; });
  itemPlaces.set(Object.freeze(order), { count, places });
  return order;
}

/** Where an item is shown, from 0, or -1 when it is not. */
export function itemPosition(quiz: OrderedDeck, index: number): number {
  if (quiz.questions[index] === undefined) return -1;
  return quiz.itemOrder === undefined ? index : itemPlaces.get(itemOrder(quiz))!.places[index] ?? -1;
}

/** How many items are shown. */
export const itemCount = (quiz: OrderedDeck): number => quiz.itemOrder === undefined ? quiz.questions.length : itemOrder(quiz).length;

/** The index of the item `step` places from the one at `index`, or undefined past either end. */
export function itemBeside(quiz: OrderedDeck, index: number, step: 1 | -1): number | undefined {
  const from = itemPosition(quiz, index), place = from + step;
  // From before the first item (index -1), a step forward is the first item. An item that is not shown has no neighbours.
  if (from < 0 && index >= 0 || place < 0 || place >= itemCount(quiz)) return undefined;
  return quiz.itemOrder === undefined ? place : itemOrder(quiz)[place];
}

export type SessionMode = "strict" | "open";

/** Independent of the legacy participant identity/session mode. */
export type SessionPolicy = {
  schemaVersion: 1;
  pacing: "presenter-paced" | "self-paced";
  ranking: "correctness" | "speed";
  effectiveTiming: "authored" | "untimed";
} | {
  schemaVersion: 2;
  pacing: "presenter-paced" | "self-paced";
  ranking: "automatic";
  effectiveTiming: "authored" | "untimed";
};
export interface SessionResultScope {
  schemaVersion: 1;
  /** Fixed at first finalization. Absent on older schema-1 records, where it is 1. */
  resultVersion?: number;
  releasedQuestionIndexes: number[];
  scoredQuestionIndexes: number[];
  endedAt: number;
  disclosed: boolean;
}
export interface SessionResultMetadata {
  schemaVersion: 1;
  resultVersion?: number;
  endedAt?: number;
  policy: SessionPolicy;
  effectiveRanking: "correctness" | "speed";
  releasedQuestionIndexes: number[];
  scoredQuestionIndexes: number[];
  finality: "provisional" | "ended" | "undisclosed";
}


export interface Participant {
  studentId: string;
  displayName?: string;
  /** Random per-session key that public payloads use instead of `studentId`. */
  publicKey: string;
  /** Public name, unique in the session, fixed when the participant first joins. */
  label: string;
  /** Why the label differs from what the participant typed, when it does. */
  labelNote?: string;
  sessionToken: string;
  clientInstanceId?: string;
  socketId: string;
  joinedAt: number;
  connected: boolean;
  /** The presenter freed this seat: the next join with its ID (or name) takes it over and keeps its answers. */
  released?: boolean;
}

export interface Submission {
  /** Server-owned acceptance order within this seat, question and attempt after a re-run. Absent means unordered. */
  acceptedRevision?: number;
  /** Attempt answered; absent means 1. Written only for attempts above 1. */
  attempt?: number;
  /** Content version answered, supplied by the host; absent means unknown, never 0. */
  contentVersion?: number;
  studentId: string;
  questionIndex: number;
  selectedOptions: string[];
  responseText?: string;
  submittedAt: number;
  responseTimeMs: number;
}

/** Per-item timing, preserved across navigation and observational messages. */
export interface QuestionTiming {
  /** Unknown for legacy records: never infer a historical first opening. */
  firstOpenedAt?: number;
  startedAt: number;
  deadlineAt: number | null;
  restarts: { restartedAt: number; previousStartedAt: number; previousDeadlineAt: number | null }[];
  /** Explicit restart invalidates fair time-based comparisons; legacy ranking is unchanged. */
  timingFairnessInvalidated?: true;
  /**
   * How this opening was closed, kept when the presenter goes back from a closed
   * question before revealing it. Written only with a stored item order, or for a host that may add one.
   */
  closed?: "presenter" | "timer";
}

/** An earlier question attempt, retained independently of the active answers. */
export interface ArchivedAttempt {
  /** Zero-based item position in the deck. */
  questionIndex: number;
  /** Attempt number, starting at 1. */
  attempt: number;
  /** Caller-supplied archive time in epoch milliseconds. */
  archivedAt: number;
  /** Active answers from this attempt, one per seat and item. */
  submissions: Submission[];
  /** Snapshot of the item these answers addressed, when available. */
  question?: Question;
  /** Opening, deadline and restart history for this attempt. */
  timing?: QuestionTiming;
  /** Whether this attempt had been revealed. Absent means unrevealed. */
  revealed?: boolean;
  /** Public keys hidden by the presenter for this item. */
  hiddenResponses?: string[];
  /** Public keys explicitly shown for this item. */
  shownResponses?: string[];
  /** Explicit presenter poll visibility override, including false. */
  liveResultsOverride?: boolean;
}

/** Independent of presentation position and deliberate result finality. Missing means legacy. */
export interface SessionAvailability {
  schemaVersion: 1;
  availableUntil: number;
  generation: number;
}
export type SessionAvailabilityPhase = "active" | "expired" | "ended" | "deleted";
/** Public lifecycle metadata contains no seat, content or result evidence. */
export interface SessionAvailabilityPayload {
  schemaVersion: 1;
  phase: SessionAvailabilityPhase;
  serverNow: number;
  availableUntil?: number;
  recoverBefore?: number;
  deleteAt?: number;
  resultRetainedUntil?: number;
}
export interface SessionAvailabilityAlarm {
  sessionId: string;
  generation: number;
  availableUntil: number;
  phase: "expire" | "purge";
  dueAt: number;
  endedAt?: number;
}
export const DEFAULT_SESSION_AVAILABILITY_MS = 4 * 60 * 60 * 1000;
export const SESSION_RECOVERY_MS = 7 * 24 * 60 * 60 * 1000;
/** The longest a session may stay open, counted from its start or from an extension. Whole days. */
export const MAX_SESSION_AVAILABILITY_MS = 180 * 24 * 60 * 60 * 1000;
/** The same limit for the sentences that name it, so that no sentence carries a number of its own. */
export const MAX_SESSION_AVAILABILITY_DAYS = MAX_SESSION_AVAILABILITY_MS / (24 * 60 * 60 * 1000);

export interface Session {
  /** Adapter-owned retention durations. Never accepted from participant commands.
   * Omitted values preserve the standalone engine defaults. */
  retention?: { recoveryMs: number; resultsMs: number };
  availability?: SessionAvailability;
  /** Terminal tombstone, never a presentation state or result disclosure. */
  deletedAt?: number;
  /** Legacy End audit only; new policy sessions use resultScope. */
  endedAt?: number;
  resultsDisclosed?: boolean;
  /** New sessions pin authored content at first Start; effective timing stays a separate policy. */
  deckSnapshot?: Quiz;
  policy?: SessionPolicy;
  policyFrozen?: boolean;
  releasedQuestionIndexes?: Set<number>;
  resultScope?: SessionResultScope;
  sessionId: string;
  sessionCode: string;
  week: string;
  mode: SessionMode;
  state: SessionState;
  currentQuestionIndex: number;
  questionStartedAt?: number;
  /** Compatibility alias for the current item's deadline. */
  questionDeadlineAt?: number | null;
  questionTiming?: Record<string, QuestionTiming>;
  revealedQuestionIndexes?: Set<number>;
  /**
   * Open responses the presenter has hidden from the projector: for each
   * question index (as a string key) the public keys of the hidden responses.
   * Plain data, so it survives session serialisation.
   */
  hiddenResponses?: Record<string, string[]>;
  /** Set only at creation. Absent/false preserves legacy default-visible moderation. */
  openResponsesHiddenByDefault?: boolean;
  /** Explicitly shown public keys per item for default-hidden sessions. */
  shownResponses?: Record<string, string[]>;
  /** Per-poll presenter overrides, keyed by item index. Never edits the deck. */
  liveResultsOverrides?: Record<string, boolean>;
  /** Whether the question now closed was closed by its timer running out, not by the presenter. */
  closedByTimer?: boolean;
  /**
   * The presenter has stopped new participants from joining (absent or false when joining is open).
   * A join that would make a new seat is refused; a rejoin to an existing seat still works.
   */
  joinLocked?: boolean;
  participants: Map<string, Participant>;
  submissions: Submission[];
  /** Current attempt per item index; missing map/key means 1. Only values above 1 are stored. */
  questionAttempts?: Record<string, number>;
  /**
   * Earlier attempts; absent when no question has been archived. Session
   * versions share this array, so replace it (and its entries), never mutate it.
   */
  attemptArchive?: ArchivedAttempt[];
  createdAt: number;
}

// ── Persistence Types ───────────────────────

/** Snapshot of a session written to data/sessions/<id>.json on session end */
export interface SessionSnapshot {
  liveResultsOverrides?: Record<string, boolean>;
  availability?: SessionAvailability;
  deckSnapshot?: Quiz;
  policy?: SessionPolicy;
  policyFrozen?: boolean;
  releasedQuestionIndexes?: number[];
  resultScope?: SessionResultScope;
  sessionId: string;
  sessionCode: string;
  week: string;
  mode: SessionMode;
  questionCount: number;
  participantCount: number;
  participants: { studentId: string; displayName?: string; joinedAt: number }[];
  createdAt: number;
  endedAt: number;
  /** Timing audit history, including explicit restart fairness invalidation. */
  questionTiming?: Record<string, QuestionTiming>;
}

/** Per-week leaderboard results written to data/winners/weekNN.json */
export interface WeeklyResult {
  metadata?: SessionResultMetadata;
  week: string;
  sessionId: string;
  totalQuestions: number;
  completedAt: number;
  entries: LeaderboardEntry[];
}

/** Cumulative leaderboard entry derived from all weekly results */
export interface CumulativeLeaderboardEntry {
  rank: number;
  studentId: string;
  displayName?: string;
  totalCorrect: number;
  totalTimeMs: number;
  weeksParticipated: number;
}

/** A saved-results row with the Participant ID and typed name replaced by a label. */
export interface PublicCumulativeLeaderboardEntry {
  rank: number;
  label: string;
  totalCorrect: number;
  totalTimeMs: number;
  weeksParticipated: number;
}

/** Access info returned by /api/access-info */
export interface AccessInfo {
  fullUrl: string;
  shortUrl: string;
  qrCodeDataUrl: string;
  qrTargetUrl: string;
  presentationUrl?: string;
  source: "public-override" | "tailscale" | "lan-fallback";
  warning?: string;
  detectedAt: number;
}

// ── REST API Paths (additional) ─────────────
// (The API object above includes ACCESS_INFO and QR_CODE already)

// ── Constants ───────────────────────────────
export const DEFAULT_TIME_LIMIT_SEC = 35;
/** Longest open response a participant can send, in characters. */
export const MAX_OPEN_RESPONSE_LENGTH = 1000;
export const SESSION_CODE_LENGTH = 6;
export const DEFAULT_PORT = 3000;
export const TICK_INTERVAL_MS = 1000;
export const DATA_DIR = "data";

export * from "./setting-keys";
export * from "./deck-style";
export * from "./identity";
export * from "./videoProviders";
export * from "./videoLinks";

export interface ParticipantStudyItemPayload extends QuestionOpenPayload {
  /** Only present for a live poll this seat has voted on. */
  pollLive?: PollLivePayload;
}

/** Seat-authenticated released content, own answers and eligible live aggregates. */
export interface ParticipantStudyPayload {
  availability?: SessionAvailabilityPayload;
  policy: SessionPolicy | null;
  items: ParticipantStudyItemPayload[];
  currentQuestionIndex: number;
  state: SessionState;
  answers: StudentAnswer[];
  answeredQuestions: number[];
  answerableQuestionIndexes: number[];
}

/** Advisory only. An in-flight answer may change counts before End is committed. */
export interface EndSessionAdvisory {
  unfinishedParticipantCount: number;
  unshownQuestionCount: number;
}
export interface ParticipantQuestionResult {
  question: QuestionOpenPayload;
  answer: StudentAnswer | null;
  /** Only scored questions carry correctness or an answer key. */
  correct?: boolean;
  correctOptions?: string[];
  explanation?: string;
  /** Final aggregate only for a live poll this participant voted on. */
  pollLive?: PollLiveCounts;
}
/** Deliberately separate from instructor results. Never carries another participant's text or identity. */
export interface ParticipantResultsPayload {
  schemaVersion: 1;
  /** Legacy records have version 0 and no invented final timestamp. */
  resultVersion: number;
  endedAt: number | null;
  deckTitle: string;
  policy: SessionPolicy | null;
  publicKey: string;
  summary: { answeredCount: number; availableQuestionCount: number; scoredQuestionCount?: number };
  questions: ParticipantQuestionResult[];
  /** Omitted entirely when no scored question was released. */
  leaderboard?: { publicKey: string; label: string; rank: number; score: number }[];
}
export const PARTICIPANT_RESULT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export * from "./deck-style-header";
