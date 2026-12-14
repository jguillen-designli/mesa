import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "@/lib/db/sqlite";
import { createRepos, type Repos } from "@/lib/repo";
import { listQaRuns } from "@/lib/qa/recordings";
import { loadRecordings } from "./read";

const T0 = new Date("2026-12-14T10:00:00.000Z");
const A = "20261214-1009-b61d37c-full";
const B = "20261214-1130-a1b2c3d";
let r: Repos;
let root: string;
beforeEach(() => {
  r = createRepos(openDb(":memory:"));
  r.sessions.touch({ id: "lead" }, T0);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mesa-qa-rec-")));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const ticket = (title: string) => r.tickets.create({ direction: "andres_asks", title, body: title, ownerSession: "lead" }, T0);
const run = (ref: string, name: string) => fs.mkdirSync(path.join(root, ref, name), { recursive: true });

describe("loadRecordings (t125)", () => {
  it("groups by ticket with its title, the ticket with the newest run first, runs newest first", () => {
    const a = ticket("Ticket A");
    const b = ticket("Ticket B");
    run(a.ref, A);
    run(a.ref, "20261214-1003-c8d1483-full");
    run(b.ref, B);
    const { groups } = loadRecordings(r, root);
    expect(groups.map((g) => [g.ref, g.title])).toEqual([
      [b.ref, "Ticket B"],
      [a.ref, "Ticket A"],
    ]);
    expect(groups[1]!.runs.map((x) => x.run)).toEqual([A, "20261214-1003-c8d1483-full"]);
    expect(groups[1]!.runs).toEqual(listQaRuns(root, a.ref));
  });

  it("a folder whose ref is not a Mesa ticket has no title and keeps its runs", () => {
    run("t9999", A);
    expect(loadRecordings(r, root).groups).toEqual([{ ref: "t9999", title: null, runs: listQaRuns(root, "t9999") }]);
  });

  it("no root, a missing root or a root with no runs gives no groups", () => {
    fs.mkdirSync(path.join(root, "t1"));
    expect(loadRecordings(r, null).groups).toEqual([]);
    expect(loadRecordings(r, path.join(root, "nope")).groups).toEqual([]);
    expect(loadRecordings(r, root).groups).toEqual([]);
  });

  it("is cut to the 50 tickets with the newest runs, and says how many it shows", () => {
    for (let n = 1; n <= 60; n++) run(`t${1000 + n}`, `20261214-${String(Math.floor((n - 1) / 30)).padStart(2, "0")}${String(((n - 1) % 30) * 2).padStart(2, "0")}-b61d37c`);
    const data = loadRecordings(r, root);
    expect(data.groups).toHaveLength(50);
    expect(data.groups[0]!.ref).toBe("t1060");
    expect(data.groups[49]!.ref).toBe("t1011");
    expect(data.cutAt).toBe(50);
    fs.rmSync(path.join(root, "t1060"), { recursive: true });
    for (let n = 1; n <= 10; n++) fs.rmSync(path.join(root, `t${1000 + n}`), { recursive: true });
    expect(loadRecordings(r, root).cutAt).toBeUndefined();
  });

  it("a folder named like a ticket's id, or a case variant of its ref, is no ticket's folder: no title", () => {
    const a = ticket("Ticket A");
    run(a.id, A);
    run(a.ref.toUpperCase(), B);
    const { groups } = loadRecordings(r, root);
    expect(groups.map((g) => g.title)).toEqual([null, null]);
    expect(groups.map((g) => g.ref).sort()).toEqual([a.id, a.ref.toUpperCase()].sort());
  });

  it("a folder that is exactly a ticket's ref keeps its title", () => {
    const a = ticket("Ticket A");
    run(a.ref, A);
    expect(loadRecordings(r, root).groups.map((g) => g.title)).toEqual(["Ticket A"]);
  });
});
