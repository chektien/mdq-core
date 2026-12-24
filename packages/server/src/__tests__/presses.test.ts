/// <reference lib="dom" />
import { CLICK_WAIT_MS, Presses, pressesOf } from "../../../client/src/presses";

const button = (name: string) => ({ name, closest: () => target(name) }), known = new Map<string, object>();
const target = (name: string): object => { if (!known.has(name)) known.set(name, button(name)); return known.get(name)!; };
const show = target("Show"), hide = target("Hide");

describe("which click belongs to which press", () => {
  it("is the one on the button where a press began, or any when nothing is pressed", () => {
    const presses = new Presses();
    expect(presses.owns(show)).toBe(true);
    presses.begin(1, hide); presses.release(1);
    expect([presses.owns(hide), presses.owns(show), presses.owns(null)]).toEqual([true, false, false]);
    presses.clicked();
    expect(presses.owns(show)).toBe(true);
    // A press that began beside a button owns no button.
    presses.begin(1, null); expect(presses.owns(show)).toBe(false);
  });
  it("keeps overlapping presses apart, and a cancelled one leaves nothing behind", () => {
    const presses = new Presses();
    presses.begin(1, show); presses.begin("key", show); presses.clicked(); presses.end("key");
    expect(presses.on((pressed) => pressed === show)).toBe(true);
    presses.begin(7, hide); presses.end(7);
    expect([presses.owns(show), presses.owns(hide)]).toEqual([true, false]);
    presses.end(1); expect([presses.owns(show), presses.owns(hide)]).toEqual([true, true]);
  });
  it("does not let the end of one press take a newer one of the same pointer with it", () => {
    const presses = new Presses();
    presses.begin(1, show); const { finish } = presses.release(1);
    presses.begin(1, hide); finish();
    expect(presses.owns(hide)).toBe(true); expect(presses.owns(show)).toBe(false);
  });
});

describe("presses on a page", () => {
  type Listener = (event: Record<string, unknown>) => void;
  const pageOf = () => { const on = new Map<string, Listener>(); const page = { addEventListener: (type: string, listener: Listener) => { on.set(type, listener); } } as unknown as Window;
    return { record: pressesOf(page), again: () => pressesOf(page), fire: (type: string, event: Record<string, unknown> = {}) => on.get(type)!(event) }; };
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it("ends a press with its click, or a moment after letting go when none comes", () => {
    const { record, again, fire } = pageOf(), changes = jest.fn(); record.listeners.add(changes);
    expect(again()).toBe(record);
    fire("pointerdown", { pointerId: 1, target: show }); expect(record.presses.on(() => true)).toBe(true);
    fire("pointerup", { pointerId: 1 }); expect(record.presses.on(() => true)).toBe(true);
    fire("click"); expect(record.presses.on(() => true)).toBe(false);
    fire("pointerdown", { pointerId: 1, target: show }); fire("pointerup", { pointerId: 1 });
    jest.advanceTimersByTime(CLICK_WAIT_MS - 1); expect(record.presses.on(() => true)).toBe(true);
    jest.advanceTimersByTime(1); expect(record.presses.on(() => true)).toBe(false);
    expect(changes).toHaveBeenCalled();
  });
  it("ends at once when a touch is cancelled or the page is left, and only Enter and Space on a button press it", () => {
    const { record: { presses }, fire } = pageOf();
    fire("pointerdown", { pointerId: 3, target: show }); fire("pointercancel", { pointerId: 3 }); expect(presses.on(() => true)).toBe(false);
    fire("pointerdown", { pointerId: 4, target: show }); fire("blur"); expect(presses.on(() => true)).toBe(false);
    for (const event of [{ key: "Tab", target: show }, { key: "Enter", repeat: true, target: show }, { key: "Enter", target: { closest: () => null } }]) fire("keydown", event);
    expect(presses.on(() => true)).toBe(false);
    fire("keydown", { key: "Enter", target: show }); expect(presses.owns(hide)).toBe(false); fire("keyup", { key: "Enter" }); expect(presses.owns(hide)).toBe(true);
    // Space clicks as it comes up, so its press waits for the click.
    fire("keydown", { key: " ", target: show }); fire("keyup", { key: " " }); expect(presses.on(() => true)).toBe(true); fire("click"); expect(presses.on(() => true)).toBe(false);
  });
});
