import path from "path";
import { buildSync } from "esbuild";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MAX_SESSION_AVAILABILITY_DAYS } from "@mdq/shared";

const root = path.resolve(__dirname, "..", "..", "..");
const bundled = buildSync({ entryPoints: [path.join(root, "client/src/components/AvailabilityChoice.tsx")], bundle: true, platform: "node", format: "cjs", jsx: "automatic", write: false, packages: "external", alias: { "@mdq/shared": path.join(root, "shared/src/index.ts") } });
const compiled = { exports: {} };
new Function("require", "module", "exports", bundled.outputFiles[0].text)(require, compiled, compiled.exports);
type Choice = { kind: "preset"; key: string } | { kind: "exact"; value: string };
const choice = compiled.exports as {
  default: ComponentType<{ choice: Choice; onChange: (choice: Choice) => void; now: number; previous?: number; extension?: boolean }>;
  boundedCustomTime: (value: string, now: number, previous?: number) => string;
  firstCustomTime: (now: number, previous?: number) => string;
  latestCustomTime: (now: number) => string;
  deadlineProblem: (choice: Choice, now: number, previous?: number) => string | null;
};

// Local wall-clock times, and no clock changes from April to September, so the expectations hold in the usual test time zones.
const now = new Date(2027, 3, 5, 17, 10).getTime();
const lastDay = new Date(2027, 3, 5 + MAX_SESSION_AVAILABILITY_DAYS, 12);
const last = `${lastDay.getFullYear()}-${String(lastDay.getMonth() + 1).padStart(2, "0")}-${String(lastDay.getDate()).padStart(2, "0")}`;

describe("custom availability day and time stay within the allowed window", () => {
  it("pulls a later time on the last allowed day back to the latest allowed time", () => {
    expect(choice.latestCustomTime(now)).toBe(`${last}T17:00`);
    const bounded = choice.boundedCustomTime(`${last}T18:30`, now);
    expect(bounded).toBe(`${last}T17:00`);
    expect(choice.deadlineProblem({ kind: "exact", value: bounded }, now)).toBeNull();
  });

  it("pulls an earlier time up to the first allowed time, after the current end when extending", () => {
    expect(choice.boundedCustomTime("2027-04-05T09:00", now)).toBe(choice.firstCustomTime(now));
    const previous = new Date(2027, 3, 6, 10, 0).getTime();
    expect(choice.boundedCustomTime("2027-04-06T08:00", now, previous)).toBe("2027-04-06T10:15");
  });

  it("keeps an allowed or incomplete value unchanged", () => {
    expect(choice.boundedCustomTime("2027-04-27T09:45", now)).toBe("2027-04-27T09:45");
    expect(choice.boundedCustomTime(`${last}T`, now)).toBe(`${last}T`);
  });

  it("says when the chosen end is the latest allowed", () => {
    const html = renderToStaticMarkup(createElement(choice.default, { choice: { kind: "exact", value: `${last}T17:00` }, onChange: () => undefined, now, extension: true }));
    expect(html).toContain(", the latest allowed");
    expect(html).not.toContain('role="alert"');
  });

  it("names the limit that is enforced, in the hint and in the refusal", () => {
    const html = renderToStaticMarkup(createElement(choice.default, { choice: { kind: "preset", key: "4h" }, onChange: () => undefined, now }));
    expect(html).toContain(`Up to ${MAX_SESSION_AVAILABILITY_DAYS} days.`);
    const beyond = new Date(lastDay); beyond.setDate(beyond.getDate() + 1);
    const local = `${beyond.getFullYear()}-${String(beyond.getMonth() + 1).padStart(2, "0")}-${String(beyond.getDate()).padStart(2, "0")}T12:00`;
    expect(choice.deadlineProblem({ kind: "exact", value: local }, now)).toBe(`Choose a time within the next ${MAX_SESSION_AVAILABILITY_DAYS} days.`);
  });
});
