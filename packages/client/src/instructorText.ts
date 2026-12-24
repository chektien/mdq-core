/** Small pieces of presenter-facing wording that more than one view uses. */
import type { QuestionType } from "@mdq/shared";

export function answeredLabel(submitted: number, _total: number): string {
  return `${submitted} answered`;
}

export function restartCountdownDetail(question: { questionType: QuestionType; isPoll: boolean }, speedRanking: boolean): string | null {
  return speedRanking && question.questionType === "multiple_choice" && !question.isPoll
    ? "Ties will no longer use answer speed"
    : null;
}

/** Who sets the pace of a session, as the presenter chose it. */
export function pacingLabel(selfPaced: boolean): string {
  return selfPaced ? "Self-paced" : "Presenter-paced";
}

/** What opening a closed question again does, beyond taking answers. */
export function reopenDetail(question: { questionType: QuestionType; isPoll: boolean; timeLimitSec: number | null }, speedRanking: boolean): string | null {
  return [question.timeLimitSec !== null && question.timeLimitSec > 0 ? "Full time again" : null, restartCountdownDetail(question, speedRanking)].filter(Boolean).join(". ") || null;
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** "2 quiz questions and 1 slide", leaving out any part that is zero. Empty when nothing is left. */
export function formatRemaining(quizQuestions: number, slides: number): string {
  return [
    quizQuestions > 0 ? pluralize(quizQuestions, "quiz question") : null,
    slides > 0 ? pluralize(slides, "slide") : null,
  ].filter(Boolean).join(" and ");
}

/** What a closed question is called: "Time's up" only when the timer ran out, otherwise "Answers closed". */
export function closedLabel(timedOut: boolean): string {
  return timedOut ? "Time's up" : "Answers closed";
}

/** "3/8" from the engine's question numbers (slides are not counted); undefined on a slide or from an older server. */
export function positionLabel(question: { questionNumber?: number; questionTotal?: number } | null | undefined): string | undefined {
  if (!question?.questionNumber || !question.questionTotal) return undefined;
  return `${question.questionNumber}/${question.questionTotal}`;
}
