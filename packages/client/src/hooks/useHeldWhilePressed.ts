import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { clickMeant, pressesOf } from "../presses";

/** How long something has to have been on the page before a click whose press is not known may act on it. */
const SETTLED_MS = 1000;

/**
 * Shows `live`, except that while a button inside `box` is pressed it keeps showing what was there when the press began. A list
 * that refreshes by itself then cannot put another row, or words nobody has read, under a finger that is already down. Values
 * that act, such as a callback, belong in `live` too, so the click does what the button said. `same` tells a refresh that
 * changes nothing a reader would see.
 */
export function useHeldWhilePressed<T>(live: T, enabled: (view: T) => boolean, same: (before: T, now: T) => boolean) {
  const box = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<{ view: T } | null>(null);
  const view = held ? held.view : live, on = enabled(view);
  const shown = useRef<{ view: T; since: number } | null>(null);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { view, since: before && same(before.view, view) ? before.since : Date.now() };
  });
  useEffect(() => {
    const page = box.current?.ownerDocument.defaultView;
    if (!on || !page) return;
    const { presses, listeners } = pressesOf(page);
    const update = () => {
      const pressed = presses.on((button) => box.current?.contains(button as Node) === true);
      setHeld((now) => pressed ? now ?? { view: shown.current!.view } : null);
    };
    listeners.add(update);
    return () => { listeners.delete(update); setHeld(null); };
  }, [on]);
  const guard = {
    onClickCapture: (event: MouseEvent) => {
      const page = box.current?.ownerDocument.defaultView;
      if (!on || !page) return;
      const settled = shown.current !== null && Date.now() - shown.current.since >= SETTLED_MS;
      if (clickMeant(pressesOf(page).presses, event.nativeEvent as PointerEvent, (event.target as Element).closest("button"), settled)) return;
      event.preventDefault(); event.stopPropagation();
    },
    /** A held Enter is one press. */
    onKeyDown: (event: KeyboardEvent) => { if (on && event.repeat && event.key === "Enter") event.preventDefault(); },
  };
  return { view, box, guard };
}
