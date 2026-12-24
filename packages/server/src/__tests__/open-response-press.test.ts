import path from "path";
import { buildSync } from "esbuild";
import React, { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import type { OpenResponseEntry } from "@mdq/shared";

type Props = { children?: ReactNode; onClick: () => void; onPointerDown: () => void; onKeyDown: (event: { key: string; repeat: boolean; preventDefault: () => void }) => void };
const refs: { current: unknown }[] = [];
let slot = 0;
const root = path.resolve(__dirname, "../../..");
const bundle = buildSync({ entryPoints: [path.join(root, "client/src/components/OpenResponseList.tsx")], bundle: true, platform: "node", format: "cjs", jsx: "automatic", write: false, packages: "external" });
const compiled = { exports: {} as { default: (props: Record<string, unknown>) => ReactElement } };
// The component itself, called as React would, with a ref that lasts from one refresh of the list to the next.
new Function("require", "module", "exports", bundle.outputFiles[0].text)((name: string) => name === "react"
  ? { ...React, useState: (value: unknown) => [value, () => undefined], useRef: (value: unknown) => (refs[slot++] ??= { current: value }) } : require(name), compiled, compiled.exports);

const row = (publicKey: string, responseText: string, hidden = true): OpenResponseEntry => ({ publicKey, label: publicKey, responseText, hidden } as OpenResponseEntry);
const read = [row("ann", "Read"), row("bob", "Also read")], later = [row("cat", "New"), row("ann", "Swapped in"), row("bob", "Also read")];

describe("Show and Hide while the list refreshes", () => {
  let sent: unknown[][];
  beforeEach(() => { refs.length = 0; sent = []; });
  const buttons = (responses: OpenResponseEntry[], name: string) => {
    slot = 0;
    const found: ReactElement<Props>[] = [], visit = (node: ReactNode): void => { if (!isValidElement<Props>(node)) return;
      if (node.type === "button" && node.props.children === name) found.push(node); Children.toArray(node.props.children).forEach(visit); };
    visit(compiled.exports.default({ responses, onToggleHidden: (entry: OpenResponseEntry, hidden: boolean) => sent.push([entry.responseText, hidden]),
      onSetAllHidden: (hidden: boolean, rows: OpenResponseEntry[]) => sent.push([hidden, rows.map((entry) => entry.responseText)]) }));
    return found;
  };
  const key = (name: string, repeat = false) => ({ key: name, repeat, preventDefault: () => sent.push(["stopped"]) });

  it.each(["pointer", "Enter", " "])("acts on what was there when the press began (%s)", (how) => {
    const begin = (button: ReactElement<Props>) => how === "pointer" ? button.props.onPointerDown() : button.props.onKeyDown(key(how));
    begin(buttons(read, "Show all")[0]); buttons(later, "Show all")[0].props.onClick();
    begin(buttons(read, "Show")[0]); buttons(later, "Show")[1].props.onClick();
    expect(sent).toEqual([[false, ["Read", "Also read"]], ["Read", false]]);
    // The next press reads the list again.
    sent = []; begin(buttons(later, "Show all")[0]); buttons(later, "Show all")[0].props.onClick();
    expect(sent).toEqual([[false, ["New", "Swapped in", "Also read"]]]);
  });
  it("does nothing on an answer that was not there, follows the button's own word, and works for a click with no press before it", () => {
    buttons(read, "Show")[0].props.onPointerDown(); buttons(later, "Show")[0].props.onClick();
    expect(sent).toEqual([]);
    // Someone else shows it during the press. The button said Show, and that is what it does.
    buttons(read, "Show")[0].props.onPointerDown(); buttons([row("ann", "Read", false)], "Hide")[0].props.onClick();
    buttons(later, "Hide all")[0].props.onClick(); buttons(later, "Show")[1].props.onClick();
    expect(sent).toEqual([["Read", false], [true, ["New", "Swapped in", "Also read"]], ["Swapped in", false]]);
  });
  it("takes a held Enter as one press, and leaves other keys alone", () => {
    const all = buttons(read, "Show all")[0];
    all.props.onKeyDown(key("Enter")); all.props.onClick();
    buttons(later, "Show all")[0].props.onKeyDown(key("Enter", true)); buttons(later, "Show all")[0].props.onKeyDown(key("Tab"));
    expect(sent).toEqual([[false, ["Read", "Also read"]], ["stopped"]]);
  });
});
