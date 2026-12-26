interface Press { button: object | null; released: boolean; kind: string }

/** Long enough for the click that follows a touch. */
export const CLICK_WAIT_MS = 700;

/** The presses under way on a page. Each finger, the mouse and each key is an input of its own, and they can overlap. */
export class Presses {
  private readonly open = new Map<string, Press>();

  /**
   * `kind` is "key", or what sort of pointer it is. `first` says that no other pointer of that kind is down, so one that is still
   * kept was let go unseen, as happens when the part of the page under a finger is replaced.
   */
  begin(input: string, button: object | null, kind = "key", first = false): void {
    if (first) for (const [other, press] of this.open) if (press.kind === kind) this.open.delete(other);
    this.open.delete(input);
    this.open.set(input, { button, released: false, kind });
  }
  /** Let go. A click can still follow, so the press stays until `finish`, which leaves a newer press of the same input alone. */
  release(input: string): { finish: () => void } {
    const press = this.open.get(input);
    if (press) press.released = true;
    return { finish: () => { if (press && this.open.get(input) === press) this.open.delete(input); } };
  }
  /** Over with no click to come: a cancelled touch, or an Enter, which clicks as it goes down. */
  end(input: string): void { this.open.delete(input); }
  endKeys(): void { for (const [input, press] of this.open) if (press.kind === "key") this.open.delete(input); }
  /** A click has come, and with it the end of every press that was let go. */
  clicked(): void { for (const [input, press] of this.open) if (press.released) this.open.delete(input); }
  on(test: (button: object) => boolean): boolean { return [...this.open.values()].some(({ button }) => button !== null && test(button)); }
  /** The press a pointer's click came from. A browser that does not name the pointer means the one let go last. */
  behind(input?: string): Press | undefined {
    return input !== undefined ? this.open.get(input) : [...this.open.values()].filter((press) => press.kind !== "key" && press.released).at(-1);
  }
}

const pages = new WeakMap<Window, { presses: Presses; listeners: Set<() => void> }>();
const pointer = (event: { pointerId?: number }) => `pointer ${event.pointerId}`;

/**
 * Whether a click on this button is one that was meant. A key, assistive technology or a script clicks the button it is on. After
 * a touch the browser clicks whatever is under the finger by then, so a pointer's click counts only where its press began. When
 * nothing is known of the press, `settled` says whether what is on the page has stood there long enough to have been read.
 */
export function clickMeant(presses: Presses, click: { detail: number; pointerId?: number }, button: object | null, settled: boolean): boolean {
  if (click.detail === 0) return true;
  const press = presses.behind(click.pointerId !== undefined && click.pointerId >= 0 ? pointer(click) : undefined);
  return press ? press.button === button : settled;
}

/** One record for each window, kept for as long as the page is open, so a list that is put back during a press still knows of it. */
export function pressesOf(page: Window): { presses: Presses; listeners: Set<() => void> } {
  const known = pages.get(page);
  if (known) return known;
  const presses = new Presses(), listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  const buttonOf = (event: Event) => (event.target as Element | null)?.closest?.("button") ?? null;
  const letGo = (input: string) => { const { finish } = presses.release(input); setTimeout(() => { finish(); changed(); }, CLICK_WAIT_MS); };
  const keyOf = (event: KeyboardEvent) => event.key === "Enter" || event.key === " " ? `key ${event.key}` : null;
  page.addEventListener("pointerdown", (event) => { presses.begin(pointer(event), buttonOf(event), event.pointerType || "pointer", event.isPrimary); changed(); }, true);
  page.addEventListener("pointerup", (event) => letGo(pointer(event)), true);
  page.addEventListener("pointercancel", (event) => { presses.end(pointer(event)); changed(); }, true);
  // The mouse was let go where this page could not see it.
  page.addEventListener("pointermove", (event) => { if (event.pointerType === "mouse" && event.buttons === 0 && presses.behind(pointer(event))?.released === false) { presses.end(pointer(event)); changed(); } }, true);
  page.addEventListener("keydown", (event) => { const key = keyOf(event), button = buttonOf(event); if (key && button && !event.repeat) { presses.begin(key, button); changed(); } }, true);
  page.addEventListener("keyup", (event) => { const key = keyOf(event); if (key === "key Enter") { presses.end(key); changed(); } else if (key) letGo(key); }, true);
  page.addEventListener("click", () => { presses.clicked(); changed(); });
  // A key let go elsewhere is not heard of. A pointer is, wherever the focus has gone.
  page.addEventListener("blur", () => { presses.endKeys(); changed(); });
  const record = { presses, listeners };
  pages.set(page, record);
  return record;
}
