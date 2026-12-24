/// <reference lib="dom" />
import { CLICK_WAIT_MS, clickMeant, Presses, pressesOf } from "../../../client/src/presses";

const target = (name: string) => { const button: { name: string; closest: () => object } = { name, closest: () => button }; return button; };
const show = target("Show"), hide = target("Hide"), beside = { closest: () => null };
const finger = (pointerId: number) => ({ detail: 1, pointerId }), unnamed = { detail: 1 }, helper = { detail: 0, pointerId: -1 };

describe("which click is meant", () => {
  type Listener = (event: Record<string, unknown>) => void;
  const pageOf = () => { const on = new Map<string, Listener>(), page = { addEventListener: (type: string, listener: Listener) => { on.set(type, listener); } } as unknown as Window, record = pressesOf(page);
    return { ...record, again: () => pressesOf(page), held: () => record.presses.on(() => true), fire: (type: string, event: Record<string, unknown> = {}) => on.get(type)!(event),
      down: (pointerId: number, on_: object, more = {}) => on.get("pointerdown")!({ pointerId, pointerType: "touch", isPrimary: true, target: on_, ...more }), up: (pointerId: number) => on.get("pointerup")!({ pointerId }),
      meant: (click: { detail: number; pointerId?: number }, button: object, settled = false) => clickMeant(record.presses, click, button, settled) }; };
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it("is a pointer's click where its own press began, whatever else is held", () => {
    const { down, up, meant, fire } = pageOf();
    down(1, show, { pointerType: "mouse" }); fire("keydown", { key: " ", target: show });
    // A finger pressed Hide, and Show has moved under it. The mouse and Space are on Show, but this click is the finger's.
    down(5, hide); up(5);
    expect([meant(finger(5), show), meant(finger(5), hide), meant(unnamed, show), meant(unnamed, hide)]).toEqual([false, true, false, true]);
    expect(meant(finger(1), show)).toBe(true);
    down(6, beside); up(6); expect([meant(finger(6), show), meant(finger(6), show, true)]).toEqual([false, false]);
  });
  it("is a click by a key, assistive technology or a script on any button, also while something is pressed", () => {
    const { down, up, meant } = pageOf();
    expect(meant(helper, show)).toBe(true);
    down(5, show); expect(meant(helper, hide)).toBe(true); up(5); expect(meant(helper, hide)).toBe(true);
    // The part of the page under the finger was replaced, and nothing was heard of the finger again.
    down(7, show); expect(meant(helper, hide)).toBe(true);
  });
  it("needs a page that has settled when nothing is known of a physical press", () => {
    const { meant, down, up } = pageOf();
    expect([meant(finger(3), show), meant(unnamed, show), meant(finger(3), show, true), meant(unnamed, show, true)]).toEqual([false, false, true, true]);
    // An unseen end of one touch does not stand in the way of the next.
    down(7, show); down(8, hide); up(8); expect(meant(finger(8), hide)).toBe(true); expect(meant(unnamed, hide)).toBe(true);
  });
  it("holds each key and pointer for itself", () => {
    const { fire, held, down } = pageOf();
    fire("keydown", { key: "Enter", target: show }); fire("keydown", { key: " ", target: show }); fire("keyup", { key: "Enter" }); expect(held()).toBe(true);
    fire("keyup", { key: " " }); expect(held()).toBe(true); fire("click"); expect(held()).toBe(false);
    down(1, show, { pointerType: "mouse" }); down(9, hide); fire("pointercancel", { pointerId: 9 }); expect(held()).toBe(true);
    // The focus can leave the page with the mouse still down. A key let go elsewhere is not heard of.
    fire("keydown", { key: " ", target: hide }); fire("blur"); expect(held()).toBe(true);
    fire("pointermove", { pointerId: 1, pointerType: "mouse", buttons: 1 }); expect(held()).toBe(true); fire("pointermove", { pointerId: 1, pointerType: "mouse", buttons: 0 }); expect(held()).toBe(false);
    for (const event of [{ key: "Tab", target: show }, { key: "Enter", repeat: true, target: show }, { key: "Enter", target: beside }]) fire("keydown", event);
    expect(held()).toBe(false);
  });
  it("ends a press with its click, or a moment after letting go, and leaves a newer one alone", () => {
    const { fire, held, down, up, again, listeners, presses } = pageOf(), changes = jest.fn(); listeners.add(changes);
    expect(again().presses).toBe(presses);
    down(4, show); up(4); expect(held()).toBe(true); fire("click"); expect(held()).toBe(false);
    down(1, show, { pointerType: "mouse" }); up(1); jest.advanceTimersByTime(CLICK_WAIT_MS - 1); expect(held()).toBe(true);
    down(1, hide, { pointerType: "mouse" }); jest.advanceTimersByTime(1); expect(held()).toBe(true);
    up(1); jest.advanceTimersByTime(CLICK_WAIT_MS); expect(held()).toBe(false); expect(changes).toHaveBeenCalled();
    expect(new Presses().behind()).toBeUndefined();
  });
});
