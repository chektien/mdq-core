import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { pressesOf } from "../presses";

/**
 * Shows `live`, except that while a button inside `box` is pressed it keeps showing what was there when the press began. A list
 * that refreshes by itself then cannot put another row, or words nobody has read, under a finger that is already down. Values
 * that act, such as a callback, belong in `live` too, so the click does what the button said.
 */
export function useHeldWhilePressed<T>(live: T, enabled: (view: T) => boolean) {
  const box = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<{ view: T } | null>(null);
  const view = held ? held.view : live, on = enabled(view);
  const shown = useRef(view);
  useLayoutEffect(() => { shown.current = view; });
  useEffect(() => {
    const page = box.current?.ownerDocument.defaultView;
    if (!on || !page) return;
    const { presses, listeners } = pressesOf(page);
    const update = () => {
      const pressed = presses.on((button) => box.current?.contains(button as Node) === true);
      setHeld((now) => pressed ? now ?? { view: shown.current } : null);
    };
    listeners.add(update);
    return () => { listeners.delete(update); setHeld(null); };
  }, [on]);
  const guard = {
    /** A click that did not begin on its own button is not a press of it. */
    onClickCapture: (event: MouseEvent) => {
      const page = box.current?.ownerDocument.defaultView;
      if (!on || !page || pressesOf(page).presses.owns((event.target as Element).closest("button"))) return;
      event.preventDefault(); event.stopPropagation();
    },
    /** A held Enter is one press. */
    onKeyDown: (event: KeyboardEvent) => { if (on && event.repeat && event.key === "Enter") event.preventDefault(); },
  };
  return { view, box, guard };
}
