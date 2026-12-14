// t123: the pure helpers behind the "Grabaciones QA" block.
import { describe, expect, it } from "vitest";
import { isMacHostname, isQaVideoFile, mmss, qaDownloadName, qaDownloadUrl, qaFileUrl, qaShareTitle, qaVideoType, runDateLabel, verdictLabel } from "./qa";

describe("mmss", () => {
  it("shows minutes and seconds, minutes past 59 stay minutes", () => {
    expect(mmss(0)).toBe("00:00");
    expect(mmss(65)).toBe("01:05");
    expect(mmss(176.9)).toBe("02:56");
    expect(mmss(3725)).toBe("62:05");
  });
  it("a bad offset reads 00:00", () => {
    expect(mmss(-4)).toBe("00:00");
    expect(mmss(Number.NaN)).toBe("00:00");
  });
});

describe("runDateLabel", () => {
  it('reads "14 dic · 10:09" with a Spanish month', () => {
    expect(runDateLabel("2026-12-14T10:09")).toBe("14 dic · 10:09");
    expect(runDateLabel("2026-01-03T08:05")).toBe("3 ene · 08:05");
    expect(runDateLabel("2026-08-31T23:59")).toBe("31 ago · 23:59");
  });
});

describe("verdictLabel", () => {
  it("Pasó, Falló or Sin veredicto", () => {
    expect(verdictLabel("pass")).toBe("Pasó");
    expect(verdictLabel("fail")).toBe("Falló");
    expect(verdictLabel(null)).toBe("Sin veredicto");
  });
});

describe("qaFileUrl", () => {
  it("points at the ticket's own route, with the start offset as a media fragment", () => {
    expect(qaFileUrl("t119", "20261214-1009-b61d37c-full", "index.html")).toBe("/api/tickets/t119/qa/20261214-1009-b61d37c-full/index.html");
    expect(qaFileUrl("t119", "20261214-1009-b61d37c-full", "t119-full.webm", 75.6)).toBe("/api/tickets/t119/qa/20261214-1009-b61d37c-full/t119-full.webm#t=75");
    expect(qaFileUrl("t119", "20261214-1009-b61d37c-full", "t119-full.webm", 0)).toBe("/api/tickets/t119/qa/20261214-1009-b61d37c-full/t119-full.webm#t=0");
  });
});

describe("isMacHostname", () => {
  it("is true only for a loopback host (the browser on the Mac), as Abrir carpeta on a salida", () => {
    for (const h of ["localhost", "127.0.0.1", "[::1]", "LOCALHOST"]) expect(isMacHostname(h), h).toBe(true);
    for (const h of ["mesa.example.com", "192.168.1.20", "localhost.evil.com", ""]) expect(isMacHostname(h), h).toBe(false);
  });
});

// t124: the phone's Ver / Descargar / Compartir helpers.
const RUN = "20261214-1009-b61d37c-full";

describe("isQaVideoFile and qaVideoType (t124)", () => {
  it.fails("only a lowercase .mp4 or .webm name is a video, and its type follows the extension", () => {
    expect(isQaVideoFile("walk.mp4")).toBe(true);
    expect(isQaVideoFile("t119-full-Walkthrough.webm")).toBe(true);
    expect(qaVideoType("walk.mp4")).toBe("video/mp4");
    expect(qaVideoType("walk.webm")).toBe("video/webm");
    for (const n of ["index.html", "scenarios.json", ".last-run.json", "walk.MP4", "walk.mp4.part", "walk.mp4/", "walk.mp4\n", "a/walk.mp4", "..", "", "walk%2Emp4", "-x.mp4", "walk.mov"]) {
      expect(isQaVideoFile(n), n).toBe(false);
      expect(qaVideoType(n), n).toBeNull();
    }
  });
});

describe("qaDownloadUrl and qaDownloadName (t124)", () => {
  it.fails("the download link is the file route with ?download=1, saved as <ref>-<run>.<ext>", () => {
    expect(qaDownloadUrl("t119", RUN, "walk.mp4")).toBe(`/api/tickets/t119/qa/${RUN}/walk.mp4?download=1`);
    expect(qaDownloadUrl("t119", RUN, "walk.webm")).toBe(`/api/tickets/t119/qa/${RUN}/walk.webm?download=1`);
    expect(qaDownloadName("t119", RUN, "walk.mp4")).toBe(`t119-${RUN}.mp4`);
    expect(qaDownloadName("t119", RUN, "walk.webm")).toBe(`t119-${RUN}.webm`);
  });
});

describe("qaShareTitle (t124)", () => {
  it.fails('reads "<ref> · QA <date>" with the run label', () => {
    expect(qaShareTitle("t119", "2026-12-14T10:09")).toBe("t119 · QA 14 dic · 10:09");
  });
});
