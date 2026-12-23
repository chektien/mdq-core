import { isItemOrder } from "@mdq/shared";

export interface PresenterPlace {
  isFirst: boolean;
  isLast: boolean;
  /** Index of the item before and after the current one, or null past either end. */
  previous: number | null;
  next: number | null;
  /** Items already shown, up to the current one, in the order they are shown. */
  review: number[];
}

/**
 * Where the presenter is in the deck. `order` is the session's stored item order.
 * Without one, an item's index is its place.
 */
export function presenterPlace(order: readonly number[] | undefined, count: number, current: number, seen: readonly number[]): PresenterPlace {
  const stored = isItemOrder(order, count) ? order : null;
  const placeOf = (index: number) => stored ? stored.indexOf(index) : index;
  const itemAt = (place: number): number | null => stored ? stored[place] ?? null : place;
  const place = placeOf(current);
  return {
    isFirst: place <= 0,
    isLast: place >= count - 1,
    previous: place > 0 ? itemAt(place - 1) : null,
    next: itemAt(current >= 0 ? place + 1 : 0),
    review: [...seen].sort((a, b) => placeOf(a) - placeOf(b)).filter((index) => current < 0 || placeOf(index) <= place),
  };
}
