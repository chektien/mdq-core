interface Press { button: object | null; released: boolean }

/** The presses under way on a page, by pointer or key. Two can overlap, as when Enter is pressed while the mouse is held. */
export class Presses {
  private readonly open = new Map<unknown, Press>();

  begin(input: unknown, button: object | null): void { this.open.set(input, { button, released: false }); }
  /** Let go. A click can still follow, so the press stays until `finish`, which leaves a newer press of the same input alone. */
  release(input: unknown): { finish: () => void } {
    const press = this.open.get(input);
    if (press) press.released = true;
    return { finish: () => { if (press && this.open.get(input) === press) this.open.delete(input); } };
  }
  /** Over with no click to come: a cancelled touch, or a key that clicked as it went down. */
  end(input: unknown): void { this.open.delete(input); }
  /** The click has come. */
  clicked(): void { for (const [input, press] of this.open) if (press.released) this.open.delete(input); }
  clear(): void { this.open.clear(); }
  on(test: (button: object) => boolean): boolean { return [...this.open.values()].some(({ button }) => button !== null && test(button)); }
  /**
   * Whether a click on this button is one that was meant. After a touch the browser clicks whatever is under the finger by
   * then, which can be another button. With no press under way the click comes from assistive technology or a script.
   */
  owns(button: object | null): boolean { return this.open.size === 0 || this.on((pressed) => pressed === button); }
}

/** Long enough for the click that follows a touch. */
export const CLICK_WAIT_MS = 700;
const pages = new WeakMap<Window, { presses: Presses; listeners: Set<() => void> }>();

/** One record for each window, kept for as long as the page is open, so a list that is put back during a press still knows of it. */
export function pressesOf(page: Window): { presses: Presses; listeners: Set<() => void> } {
  const known = pages.get(page);
  if (known) return known;
  const presses = new Presses(), listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  const buttonOf = (event: Event) => (event.target as Element | null)?.closest?.("button") ?? null;
  const letGo = (input: unknown) => { const { finish } = presses.release(input); setTimeout(() => { finish(); changed(); }, CLICK_WAIT_MS); };
  const isPress = (event: KeyboardEvent) => event.key === "Enter" || event.key === " ";
  page.addEventListener("pointerdown", (event) => { presses.begin(event.pointerId, buttonOf(event)); changed(); }, true);
  page.addEventListener("pointerup", (event) => letGo(event.pointerId), true);
  page.addEventListener("pointercancel", (event) => { presses.end(event.pointerId); changed(); }, true);
  page.addEventListener("keydown", (event) => { const button = buttonOf(event); if (button && isPress(event) && !event.repeat) { presses.begin("key", button); changed(); } }, true);
  page.addEventListener("keyup", (event) => { if (event.key === " ") letGo("key"); else if (event.key === "Enter") { presses.end("key"); changed(); } }, true);
  page.addEventListener("click", () => { presses.clicked(); changed(); });
  page.addEventListener("blur", () => { presses.clear(); changed(); });
  const record = { presses, listeners };
  pages.set(page, record);
  return record;
}
