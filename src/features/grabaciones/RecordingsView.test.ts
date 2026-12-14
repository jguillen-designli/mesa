// t125: what /grabaciones draws. Server render: onMac is false there (the phone card), which is the one the Mac swaps for Abrir / Ver en Finder.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { qaDownloadUrl, qaFileUrl, type QaRun } from "@/lib/domain/qa";
import { QaRuns } from "@/features/tickets/QaRuns";
import { RecordingsView } from "./RecordingsView";
import type { RecordingsData } from "./read";

const RUN = "20261214-1009-b61d37c-full";
const OLD = "20261214-1003-c8d1483-full";
const mkRun = (over: Partial<QaRun> = {}): QaRun => ({
  run: RUN,
  date: "2026-12-14T10:09",
  sha: "b61d37c",
  tag: "full",
  mp4: { name: "walk.mp4", size: 4 },
  webm: { name: "walk.webm", size: 8 },
  video: { name: "walk.mp4", size: 4 },
  hasIndex: true,
  scenarios: [{ title: "Abre el panel", start: 3, verdict: "pass" }],
  verdict: "pass",
  ...over,
});
const render = (data: RecordingsData) => renderToStaticMarkup(createElement(RecordingsView, { data }));
const headings = (html: string) => [...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => m[1]!);

const data: RecordingsData = {
  groups: [
    { ref: "t2", title: "Ticket B <b>x</b>", runs: [mkRun({ run: "20261214-1130-a1b2c3d", date: "2026-12-14T11:30", sha: "a1b2c3d", tag: null })] },
    { ref: "t1", title: "Ticket A", runs: [mkRun(), mkRun({ run: OLD, date: "2026-12-14T10:03", sha: "c8d1483" })] },
    { ref: "t999", title: null, runs: [mkRun({ video: null, mp4: null, webm: null })] },
  ],
};

describe("RecordingsView (t125)", () => {
  it.fails("one group per ticket in the order given, the heading linking to the ticket", () => {
    const h = headings(render(data));
    expect(h).toHaveLength(3);
    expect(h[0]).toContain('href="/tickets?t=t2"');
    expect(h[0]).toContain("t2 · Ticket B &lt;b&gt;x&lt;/b&gt;");
    expect(h[1]).toContain('href="/tickets?t=t1"');
    expect(h[1]).toContain("t1 · Ticket A");
  });

  it.fails("an unknown ticket shows its ref as plain text, no link and no title", () => {
    const h = headings(render(data))[2]!;
    expect(h).toBe("t999");
    expect(h).not.toContain("<a");
  });

  it.fails("each run is the ticket view's card: date, sha, tag, verdict, scenarios; older runs fold under Ejecuciones anteriores", () => {
    const html = render(data);
    expect(html).toContain("14 dic · 11:30");
    expect(html).toContain("14 dic · 10:09");
    expect(html).toContain("<code");
    expect(html).toContain("b61d37c");
    expect(html).toContain("Pasó");
    expect(html).toContain("Abre el panel");
    expect(html).toContain("Ejecuciones anteriores (1)");
    expect(html.match(/Ejecuciones anteriores/g)).toHaveLength(1);
    expect(html.indexOf("14 dic · 10:09")).toBeLessThan(html.indexOf("14 dic · 10:03"));
  });

  it.fails("the phone card has Ver and Descargar through the existing file url; a run without a video says Solo en el Mac", () => {
    const html = render(data);
    expect(html).toContain(`href="${qaDownloadUrl("t1", RUN, "walk.mp4").replaceAll("&", "&amp;")}"`);
    expect(html).toContain(">Ver<");
    expect(html).toContain(">Descargar<");
    expect(html).toContain("Solo en el Mac");
    expect(html).not.toContain(qaFileUrl("t999", RUN, "index.html"));
  });

  it.fails("is the same card QaRuns draws in the ticket", () => {
    const card = (html: string) => /<article[\s\S]*?<\/article>/.exec(html)?.[0];
    const mine = render({ groups: [{ ref: "t1", title: "Ticket A", runs: [mkRun()] }] });
    const ticketView = renderToStaticMarkup(createElement(QaRuns, { ticketRef: "t1", runs: [mkRun()] }));
    expect(card(mine)).toBeTruthy();
    expect(card(mine)).toBe(card(ticketView));
  });

  it.fails("without runs it says there are none and that they are deleted after 7 days, with no groups", () => {
    const html = render({ groups: [] });
    expect(html).toContain("No hay grabaciones QA en este Mac.");
    expect(html).toContain("7 días");
    expect(headings(html)).toEqual([]);
  });
});
