/// <reference lib="dom" />
import fs from "fs";
import path from "path";

const clientSrc = path.resolve(__dirname, "..", "..", "..", "client", "src");
const read = (rel: string): string => fs.readFileSync(path.join(clientSrc, rel), "utf-8");

describe("open response moderation in the client", () => {
  const list = read("components/OpenResponseList.tsx");
  const instructor = read("views/InstructorView.tsx");
  const projector = read("views/PresentationView.tsx");
  const student = read("views/StudentView.tsx");

  it("gives every response a real Hide / Show button whose name starts with its visible word", () => {
    expect(list).toMatch(/<button[^>]*\n?[^>]*type="button"[^>]*\n?[^>]*className="open-response-toggle/);
    expect(list).not.toContain("aria-pressed={hidden}");
    expect(list).toContain('aria-label={`${hidden ? "Show" : "Hide"} response from ${participantLabel}`}');
    expect(list).toContain('{hidden ? "Show" : "Hide"}');
    expect(list).toContain("Hidden from the projector");
  });

  it("offers the toggle to the instructor only, and never while reviewing an earlier question", () => {
    expect(instructor).toContain("const moderationProps = isReviewing || !sock.connected");
    expect(projector).not.toContain("onToggleHidden");
    expect(projector).not.toContain("setResponseHidden");
  });

  it("shows the projector the real total and shown responses while open", () => {
    expect(projector).toContain("<OpenResponseCount count={liveResponseCount} responses={liveOpenResponses} />");
    expect(projector).toContain("answerCount?.openResponseTotal");
    expect(projector).toContain("answerCount?.openResponses");
    expect(projector.match(/total={currentReveal.openResponseTotal}/g)).toHaveLength(2);
    // The projector names the real total and lists what is shown; the empty label only when nothing was submitted.
    expect(list).toContain("total === 0 && <p className=\"open-response-empty text-sm\">{emptyLabel}</p>");
    expect(list).not.toContain("All responses are hidden from the projector.");
    // Only the presenter is told how many are hidden.
    expect(list).toContain("{onToggleHidden && (hiddenCount > 0 || hiddenByDefault) && (");
  });

  it("offers bulk controls and a default-hidden hint only to the presenter", () => {
    expect(list).toContain("{onSetAllHidden && (");
    expect(list).toContain(">Show all</button>");
    expect(list).toContain(">Hide all</button>");
    expect(list).toContain("New responses start hidden.");
    expect(instructor).toContain("onSetAllHidden: setAllHidden");
    expect(projector).not.toContain("onSetAllHidden");
  });

  it("sends the words on the presenter's page with every Show, one or all", async () => {
    const sent: Record<string, unknown>[] = [], fetched = global.fetch, page = global as unknown as { window?: unknown }, before = page.window;
    page.window = { setTimeout, clearTimeout };
    global.fetch = (async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return new Response("{}", { status: 200 }); }) as typeof fetch;
    try {
      const { setResponseHidden, setAllResponsesHidden } = await import("../../../client/src/hooks/api");
      const row = (publicKey: string, responseText: string, hidden: boolean) => ({ publicKey, label: publicKey, responseText, submittedAt: 1, hidden });
      const rows = [row("a", "First", true), row("b", "Second", false), row("c", "Third", true)];
      await setResponseHidden("room", 2, rows[0], false); await setResponseHidden("room", 2, rows[1], true);
      await setAllResponsesHidden("room", 2, false, rows); await setAllResponsesHidden("room", 2, true, rows);
      expect(sent).toEqual([{ questionIndex: 2, publicKey: "a", hidden: false, reviewed: "First" }, { questionIndex: 2, publicKey: "b", hidden: true },
        { questionIndex: 2, hidden: false, reviewed: { a: "First", c: "Third" } }, { questionIndex: 2, hidden: true }]);
    } finally { global.fetch = fetched; page.window = before; }
    expect(list).toContain("onSetAllHidden(false, responses)");
  });

  it("links to the results download from the ended screen and the live controls", () => {
    expect(instructor).toContain("Download results (CSV)");
    expect(instructor.match(/resultsCsvUrl\(/g)!.length).toBeGreaterThanOrEqual(2);
  });

  it("caps the phone's response box at the engine's limit", () => {
    expect(student).not.toContain("maxLength={MAX_OPEN_RESPONSE_LENGTH}");
    expect(student).toContain("clampOpenResponse(e.target.value)");
    expect(student).toContain("characters left");
  });
});
