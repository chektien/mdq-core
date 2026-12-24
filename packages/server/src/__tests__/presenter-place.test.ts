import { presenterPlace } from "../../../client/src/presenterPlace";

describe("presenter place", () => {
  it("uses the index itself when the session has no stored order", () => {
    for (let count = 0; count <= 5; count++) for (let current = -1; current < count; current++) {
      const seen = [3, 0, 4, 1].filter((index) => index < count);
      expect(presenterPlace(undefined, count, current, seen)).toEqual({
        isFirst: current <= 0, isLast: current >= count - 1,
        previous: current > 0 ? current - 1 : null, next: current >= 0 ? current + 1 : 0,
        review: [...seen].sort((a, b) => a - b).filter((index) => current < 0 || index <= current),
      });
    }
  });

  it("follows an order that leaves out a removed item", () => {
    // Three items are shown. Index 1 was removed, and index 4 is the highest.
    expect(presenterPlace([4, 0, 2], 3, 4, [])).toEqual({ isFirst: true, isLast: false, previous: null, next: 0, review: [] });
    expect(presenterPlace([4, 0, 2], 3, 2, [])).toMatchObject({ isLast: true, previous: 0, next: null });
  });

  it("follows a stored order", () => {
    const order = [3, 0, 2, 1];
    expect(presenterPlace(order, 4, -1, [])).toMatchObject({ isFirst: true, isLast: false, previous: null, next: 3 });
    expect(presenterPlace(order, 4, 3, [0, 3])).toEqual({ isFirst: true, isLast: false, previous: null, next: 0, review: [3] });
    // Item 0 was first, and an item was added before it: Prev must be available.
    expect(presenterPlace(order, 4, 0, [0, 1, 3])).toEqual({ isFirst: false, isLast: false, previous: 3, next: 2, review: [3, 0] });
    // Item 1 has the lower index but is last, and item 3 has the highest index but is not.
    expect(presenterPlace(order, 4, 1, [0, 1, 3])).toEqual({ isFirst: false, isLast: true, previous: 2, next: null, review: [3, 0, 1] });
  });

  it.each([[[0, 1]], [[0, 1, 1]], [[0, 1, -1]], [[0, 1, 2, 3]]])("offers no way on with an order %j that does not fit the deck", (order) => {
    expect(presenterPlace(order, 3, 1, [0, 1])).toEqual({ isFirst: true, isLast: true, previous: null, next: null, review: [] });
  });
});
