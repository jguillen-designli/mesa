// t123: the pure helpers behind the "Grabaciones QA" block. Marked it.fails in the red commit.
import { describe, expect, it } from "vitest";
import { isMacHostname, mmss, qaFileUrl, runDateLabel, verdictLabel } from "./qa";

describe("mmss", () => {
  it.fails("shows minutes and seconds, minutes past 59 stay minutes", () => {
    expect(mmss(0)).toBe("00:00");
    expect(mmss(65)).toBe("01:05");
    expect(mmss(176.9)).toBe("02:56");
    expect(mmss(3725)).toBe("62:05");
  });
  it.fails("a bad offset reads 00:00", () => {
    expect(mmss(-4)).toBe("00:00");
    expect(mmss(Number.NaN)).toBe("00:00");
  });
});

describe("runDateLabel", () => {
  it.fails('reads "14 dic · 10:09" with a Spanish month', () => {
    expect(runDateLabel("2026-12-14T10:09")).toBe("14 dic · 10:09");
    expect(runDateLabel("2026-01-03T08:05")).toBe("3 ene · 08:05");
    expect(runDateLabel("2026-08-31T23:59")).toBe("31 ago · 23:59");
  });
});

describe("verdictLabel", () => {
  it.fails("Pasó, Falló or Sin veredicto", () => {
    expect(verdictLabel("pass")).toBe("Pasó");
    expect(verdictLabel("fail")).toBe("Falló");
    expect(verdictLabel(null)).toBe("Sin veredicto");
  });
});

describe("qaFileUrl", () => {
  it.fails("points at the ticket's own route, with the start offset as a media fragment", () => {
    expect(qaFileUrl("t119", "20261214-1009-b61d37c-full", "index.html")).toBe("/api/tickets/t119/qa/20261214-1009-b61d37c-full/index.html");
    expect(qaFileUrl("t119", "20261214-1009-b61d37c-full", "t119-full.webm", 75.6)).toBe("/api/tickets/t119/qa/20261214-1009-b61d37c-full/t119-full.webm#t=75");
    expect(qaFileUrl("t119", "20261214-1009-b61d37c-full", "t119-full.webm", 0)).toBe("/api/tickets/t119/qa/20261214-1009-b61d37c-full/t119-full.webm#t=0");
  });
});

describe("isMacHostname", () => {
  it.fails("is true only for a loopback host (the browser on the Mac), as Abrir carpeta on a salida", () => {
    for (const h of ["localhost", "127.0.0.1", "[::1]", "LOCALHOST"]) expect(isMacHostname(h), h).toBe(true);
    for (const h of ["mesa.example.com", "192.168.1.20", "localhost.evil.com", ""]) expect(isMacHostname(h), h).toBe(false);
  });
});
