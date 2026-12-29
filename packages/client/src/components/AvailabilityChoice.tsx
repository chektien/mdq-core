import { useId } from "react";
import { MAX_SESSION_AVAILABILITY_DAYS, MAX_SESSION_AVAILABILITY_MS } from "@mdq/shared";
import { availabilityTimezone, formatAvailabilityTime, localAvailabilityInput } from "./SessionAvailabilityInfo";

export const AVAILABILITY_PRESETS = [
  { key: "2h", label: "2 hours", duration: 2 * 3_600_000 },
  { key: "4h", label: "4 hours", duration: 4 * 3_600_000 },
  { key: "24h", label: "24 hours", duration: 24 * 3_600_000 },
  { key: "3d", label: "3 days", duration: 72 * 3_600_000 },
  { key: "7d", label: "1 week", duration: 7 * 24 * 3_600_000 },
  { key: "30d", label: "1 month (30 days)", duration: 30 * 24 * 3_600_000 },
  { key: "90d", label: "3 months (90 days)", duration: 90 * 24 * 3_600_000 },
] as const;
export type AvailabilityChoice = { kind: "preset"; key: string } | { kind: "exact"; value: string };
export function availabilityRequest(choice: AvailabilityChoice): { availableForMs: number } | { availableUntil: number } {
  return choice.kind === "preset" ? { availableForMs: AVAILABILITY_PRESETS.find(p => p.key === choice.key)?.duration ?? 4 * 3_600_000 } : { availableUntil: new Date(choice.value).getTime() };
}
export function choiceDeadline(choice: AvailabilityChoice, now: number): number {
  const request = availabilityRequest(choice);
  return "availableForMs" in request ? now + request.availableForMs : request.availableUntil;
}
export function deadlineProblem(choice: AvailabilityChoice, now: number, previous?: number): string | null {
  const until = choiceDeadline(choice, now);
  if (!Number.isSafeInteger(until) || until <= now) return "Choose a time later than now.";
  if (previous !== undefined && until <= previous) return "Choose a time after the current end.";
  if (until > now + MAX_SESSION_AVAILABILITY_MS) return `Choose a time within the next ${MAX_SESSION_AVAILABILITY_DAYS} days.`;
  if (choice.kind === "exact" && localAvailabilityInput(until) !== choice.value) return "This local time is unavailable. Choose another time.";
  return null;
}
export function firstCustomTime(now: number, previous?: number): string {
  const lower = Math.max(now, previous ?? now);
  return localAvailabilityInput(Math.ceil((lower + 1) / 900_000) * 900_000);
}
export function latestCustomTime(now: number): string {
  return localAvailabilityInput(Math.floor((now + MAX_SESSION_AVAILABILITY_MS) / 900_000) * 900_000);
}
/** Browsers do not enforce a time input's min and max, and a day change keeps
 * the old time. Pull a complete local day and time into the allowed window. */
export function boundedCustomTime(value: string, now: number, previous?: number): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value;
  const first = firstCustomTime(now, previous), last = latestCustomTime(now);
  return value < first ? first : value > last ? last : value;
}
export function allowedDays(now: number, previous?: number): { value: string; label: string }[] {
  const first = new Date(Math.max(now, previous ?? now));
  first.setHours(12, 0, 0, 0);
  const last = localAvailabilityInput(now + MAX_SESSION_AVAILABILITY_MS).slice(0, 10);
  const days: { value: string; label: string }[] = [];
  for (;;) {
    const value = localAvailabilityInput(first.getTime()).slice(0, 10);
    if (value > last) break;
    days.push({ value, label: new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(first) });
    first.setDate(first.getDate() + 1);
  }
  return days;
}
/** Only allowed days exist in the select, including on browsers with unbounded system pickers. */
export default function AvailabilityChoiceControl({ choice, onChange, now, previous, disabled = false, extension = false }: {
  choice: AvailabilityChoice; onChange: (choice: AvailabilityChoice) => void; now: number; previous?: number; disabled?: boolean; extension?: boolean;
}) {
  const id = useId();
  const problem = deadlineProblem(choice, now, previous);
  const until = choiceDeadline(choice, now);
  const days = allowedDays(now, previous);
  const custom = choice.kind === "exact" ? choice.value : firstCustomTime(now, previous);
  const day = custom.slice(0, 10), time = custom.slice(11, 16);
  const max = latestCustomTime(now);
  const min = localAvailabilityInput(Math.max(now, previous ?? now));
  const exact = (value: string) => onChange({ kind: "exact", value: boundedCustomTime(value, now, previous) });
  const latest = new Date(max).getTime();
  const presets = extension ? AVAILABILITY_PRESETS.filter(p => p.key !== "4h") : AVAILABILITY_PRESETS;
  return <fieldset className="availability-choice" disabled={disabled}>
    <legend>{extension ? "New end time" : "Available until"}</legend>
    {presets.map(p => {
      const blocked = previous !== undefined && now + p.duration <= previous;
      return <label className="availability-option" key={p.key}>
        <input type="radio" name={`${id}-choice`} checked={choice.kind === "preset" && choice.key === p.key} disabled={blocked} onChange={() => onChange({ kind: "preset", key: p.key })} />
        <span>{p.label} {extension ? "from now" : "from when you present"}{blocked && " · already open longer"}</span>
      </label>;
    })}
    <label className="availability-option"><input type="radio" name={`${id}-choice`} checked={choice.kind === "exact"} onChange={() => onChange({ kind: "exact", value: firstCustomTime(now, previous) })} />Choose day and time</label>
    {choice.kind === "exact" && <div className="availability-day-time">
      <div className="availability-field"><label htmlFor={`${id}-day`}>Day</label><select id={`${id}-day`} value={day} onChange={e => exact(`${e.target.value}T${time || "12:00"}`)}>
        {!days.some(d => d.value === day) && <option value={day} disabled>Choose an allowed day</option>}
        {days.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
      </select></div>
      <div className="availability-field"><label htmlFor={`${id}-time`}>Time ({availabilityTimezone()})</label><input id={`${id}-time`} type="time" step="60" value={time} min={day === min.slice(0, 10) ? min.slice(11, 16) : undefined} max={day === max.slice(0, 10) ? max.slice(11, 16) : undefined} onChange={e => exact(`${day}T${e.target.value}`)} /></div>
    </div>}
    {problem ? <p role="alert">{problem}{choice.kind === "exact" && day === max.slice(0, 10) && ` Latest allowed is ${formatAvailabilityTime(latest)}.`}</p>
      : <p className="availability-preview">{extension ? "Until" : choice.kind === "preset" ? "Expected until" : "Until"} {formatAvailabilityTime(until)}{choice.kind === "exact" && until === latest && ", the latest allowed"}</p>}
    {!extension && <p className="availability-preview">Up to {MAX_SESSION_AVAILABILITY_DAYS} days. Availability ending closes answers without showing results.</p>}
  </fieldset>;
}
