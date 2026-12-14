// t125: the "Grabaciones" entry in the rail (after Proyectos, no count) and in the phone's Más sheet (a link, not a tab).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Counts } from "@/lib/domain/types";

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: () => {} }) }));

import { NAV, PHONE_NAV, Rail } from "./Rail";
import { SettingsSheet } from "./SettingsSheet";

const counts: Counts = { hoy: 1, tablero: 2, tickets: 3, salidas: 4, approvals: 0, doneToday: 5, itemsDoneToday: 6, calendar: 7, proyectos: 8, stations: {} as Counts["stations"] };
const rail = (path: string) => {
  pathname = path;
  return renderToStaticMarkup(createElement(Rail, { counts }));
};
const linkOf = (html: string, href: string) => new RegExp(`<a [^>]*href="${href}"[^>]*>.*?</a>`).exec(html)?.[0] ?? "";

describe("Grabaciones in the rail (t125)", () => {
  it("is in the main nav right after Proyectos, with no count", () => {
    const i = NAV.findIndex((n) => n.href === "/proyectos");
    expect(NAV[i + 1]).toMatchObject({ href: "/grabaciones", label: "Grabaciones" });
    expect(NAV[i + 1]!.count).toBeUndefined();
    expect(NAV[NAV.length - 1]!.href).toBe("/grabaciones");
  });

  it("the rail shows the link without a count and marks it as the current page on /grabaciones", () => {
    const here = linkOf(rail("/grabaciones"), "/grabaciones");
    expect(here).toContain('aria-current="page"');
    expect(here).toContain("Grabaciones");
    expect(here).not.toContain("<b>");
    expect(linkOf(rail("/tickets"), "/grabaciones")).not.toContain("aria-current");
    expect(linkOf(rail("/tickets"), "/proyectos")).toContain("<b>8</b>");
  });

  it("the other entries keep their counts", () => {
    expect(NAV.filter((n) => n.href !== "/grabaciones").every((n) => typeof n.count === "function")).toBe(true);
  });

  it("is not a tab of the phone bar, which stays as it is", () => {
    expect(PHONE_NAV.map((n) => n.href)).toEqual(["/", "/tablero", "/tickets", "/salidas", "/proyectos"]);
    expect(NAV.some((n) => n.href === "/grabaciones")).toBe(true);
  });
});

describe("Grabaciones in the Más sheet (t125)", () => {
  const sheet = (path: string) => {
    pathname = path;
    return renderToStaticMarkup(createElement(SettingsSheet, { open: true, onClose: () => {}, counts, health: [] }));
  };
  it("shows a Grabaciones link after Calendario", () => {
    const html = sheet("/");
    const link = linkOf(html, "/grabaciones");
    expect(link).toContain("Grabaciones");
    expect(link).not.toContain("<b>");
    expect(html.indexOf('href="/grabaciones"')).toBeGreaterThan(html.indexOf('href="/calendario"'));
    expect(html.indexOf('href="/grabaciones"')).toBeLessThan(html.indexOf('href="/telefono"'));
  });
  it("marks it as the current page on /grabaciones", () => {
    expect(linkOf(sheet("/grabaciones"), "/grabaciones")).toContain('aria-current="page"');
  });
});
