// t123: scanning MESA_QA_RECORDINGS/<ticket ref>/<run>/. Fixtures come from a temp folder that mirrors the real shape under
// ~/Movies/mesa-qa/t119 (one run with index.html + .webm + .last-run.json, one with only a trace folder).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listAllQaRuns, listQaRuns, openFlags, openRunFile, parseRange, qaRoot, resolveRunFile, resolveRunTarget } from "./recordings";

let root: string;
let outside: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mesa-qa-root-")));
  outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mesa-qa-outside-")));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

const RUN = "20261214-1009-b61d37c-full";
const OLD = "20261214-1003-c8d1483-full";
/** Writes <root>/<ref>/<run>/<file> for each entry; a folder entry ends with "/". */
const mk = (ref: string, run: string, files: Record<string, string> = {}) => {
  const dir = path.join(root, ref, run);
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith("/")) fs.mkdirSync(path.join(dir, name), { recursive: true });
    else fs.writeFileSync(path.join(dir, name), data);
  }
  return dir;
};
const scen = (...rows: [string, number, string][]) => JSON.stringify(rows.map(([title, start, verdict]) => ({ title, start, verdict })));
const only = (ref: string, run: string) => listQaRuns(root, ref).find((x) => x.run === run);

describe("qaRoot", () => {
  it("is null when the variable is unset, empty, missing or not a folder", () => {
    expect(qaRoot({})).toBeNull();
    expect(qaRoot({ MESA_QA_RECORDINGS: "  " })).toBeNull();
    expect(qaRoot({ MESA_QA_RECORDINGS: path.join(root, "nope") })).toBeNull();
    fs.writeFileSync(path.join(root, "file"), "x");
    expect(qaRoot({ MESA_QA_RECORDINGS: path.join(root, "file") })).toBeNull();
  });
  it("is the real path of the folder", () => {
    fs.symlinkSync(root, path.join(outside, "link"));
    expect(qaRoot({ MESA_QA_RECORDINGS: path.join(outside, "link") })).toBe(root);
  });
  it("expands a leading ~ to the home folder", () => {
    expect(qaRoot({ MESA_QA_RECORDINGS: "~" })).toBe(fs.realpathSync(os.homedir()));
    expect(qaRoot({ MESA_QA_RECORDINGS: "~/mesa-qa-t123-does-not-exist" })).toBeNull();
  });
});

describe("listQaRuns", () => {
  it("reads the run's folder name, date, sha, tag, video, mp4, webm, index and verdict", () => {
    mk("t119", RUN, { "index.html": "<html></html>", "t119-full-walkthrough.webm": "0123456789", ".last-run.json": '{"status":"passed","failedTests":[]}' });
    expect(listQaRuns(root, "t119")).toEqual([
      {
        run: RUN,
        date: "2026-12-14T10:09",
        sha: "b61d37c",
        tag: "full",
        video: { name: "t119-full-walkthrough.webm", size: 10 },
        mp4: null,
        webm: { name: "t119-full-walkthrough.webm", size: 10 },
        hasIndex: true,
        scenarios: [],
        verdict: "pass",
      },
    ]);
  });

  it("a run with only a trace folder has no video and no index, and a run name without a tag has tag null", () => {
    mk("t119", OLD, { "t119-full-Walkthrough-qa/": "", ".last-run.json": '{"status":"interrupted","failedTests":[]}' });
    mk("t119", "20261214-1100-aaaaaaa");
    const runs = listQaRuns(root, "t119");
    expect(runs.map((x) => x.run)).toEqual(["20261214-1100-aaaaaaa", OLD]);
    expect(runs[1]).toMatchObject({ video: null, hasIndex: false, verdict: "fail", sha: "c8d1483", tag: "full" });
    expect(runs[0]).toMatchObject({ tag: null, verdict: null, video: null });
  });

  it("lists newest first, at most 20, and ignores any other name in the ticket folder", () => {
    for (let i = 0; i < 23; i++) mk("t5", `20261201-10${String(i).padStart(2, "0")}-abcdef${i % 10}`);
    mk("t5", "latest");
    mk("t5", "20261201-1000-ABCDEF0");
    mk("t5", "2026-12-01-1000-abcdef0");
    mk("t5", "20261301-1000-abcdef0");
    fs.writeFileSync(path.join(root, "t5", "20261299-1000-abcdef0"), "a file named like a run");
    const runs = listQaRuns(root, "t5");
    expect(runs).toHaveLength(20);
    expect(runs[0]!.run).toBe("20261201-1022-abcdef2");
    expect(runs.every((x) => /^\d{8}-\d{4}-[0-9a-f]{7}(-[a-z0-9-]+)?$/.test(x.run))).toBe(true);
  });

  it("takes the first top-level .webm by name and ignores a .webm in a subfolder", () => {
    mk("t1", RUN, { "b.webm": "bbbb", "a.webm": "aa", "sub/": "" });
    fs.writeFileSync(path.join(root, "t1", RUN, "sub", "z.webm"), "z");
    expect(only("t1", RUN)!.video).toEqual({ name: "a.webm", size: 2 });
  });

  it("lists the first top-level .mp4 and .webm by name, and the video is the mp4 when there is one", () => {
    mk("t1", RUN, { "b.webm": "bbbb", "a.webm": "aa", "b.mp4": "mmmmmm", "a.mp4": "mmm", "sub/": "" });
    fs.writeFileSync(path.join(root, "t1", RUN, "sub", "0.mp4"), "z");
    const run = only("t1", RUN)!;
    expect(run.mp4).toEqual({ name: "a.mp4", size: 3 });
    expect(run.webm).toEqual({ name: "a.webm", size: 2 });
    expect(run.video).toEqual({ name: "a.mp4", size: 3 });
  });

  it("a run with only a .webm has mp4 null and the webm is the video; with only an .mp4 the webm is null", () => {
    mk("t1", RUN, { "walk.webm": "0123456789" });
    mk("t1", OLD, { "walk.mp4": "012" });
    expect(only("t1", RUN)).toMatchObject({ mp4: null, webm: { name: "walk.webm", size: 10 }, video: { name: "walk.webm", size: 10 } });
    expect(only("t1", OLD)).toMatchObject({ mp4: { name: "walk.mp4", size: 3 }, webm: null, video: { name: "walk.mp4", size: 3 } });
  });

  it("a half-written .mp4.part is never listed, so a run with only a .part falls back to the webm", () => {
    mk("t1", RUN, { "walk.webm": "0123456789", "walk.mp4.part": "half" });
    expect(only("t1", RUN)).toMatchObject({ mp4: null, video: { name: "walk.webm", size: 10 } });
    mk("t1", OLD, { "walk.mp4.part": "half" });
    expect(only("t1", OLD)).toMatchObject({ mp4: null, webm: null, video: null });
  });

  it("an .mp4 that is a symlink out of the run folder, or an upper case .MP4, is not listed", () => {
    fs.writeFileSync(path.join(outside, "secret.mp4"), "secret");
    mk("t1", RUN, { "walk.webm": "0123456789", "Shout.MP4": "x" });
    fs.symlinkSync(path.join(outside, "secret.mp4"), path.join(root, "t1", RUN, "a.mp4"));
    expect(only("t1", RUN)).toMatchObject({ mp4: null, video: { name: "walk.webm", size: 10 } });
  });

  it("never throws: no root, a missing ticket folder, a bad ref or a folder that cannot be read give []", () => {
    expect(listQaRuns(null, "t1")).toEqual([]);
    expect(listQaRuns(undefined, "t1")).toEqual([]);
    expect(listQaRuns(path.join(root, "nope"), "t1")).toEqual([]);
    expect(listQaRuns(root, "t404")).toEqual([]);
    expect(listQaRuns(root, "")).toEqual([]);
    fs.writeFileSync(path.join(root, "afile"), "x");
    expect(listQaRuns(root, "afile")).toEqual([]);
  });
});

describe("verdict", () => {
  const verdictOf = (files: Record<string, string>) => {
    fs.rmSync(path.join(root, "tv"), { recursive: true, force: true });
    mk("tv", RUN, files);
    return only("tv", RUN)!.verdict;
  };
  it("scenarios decide: fail if any fails, else pass, over the Playwright status", () => {
    expect(verdictOf({ "scenarios.json": scen(["a", 0, "pass"], ["b", 9, "pass"]), ".last-run.json": '{"status":"failed"}' })).toBe("pass");
    expect(verdictOf({ "scenarios.json": scen(["a", 0, "pass"], ["b", 9, "fail"]), ".last-run.json": '{"status":"passed"}' })).toBe("fail");
  });
  it("without scenarios, Playwright's .last-run.json status: passed is pass, failed, timedout and interrupted are fail", () => {
    expect(verdictOf({ ".last-run.json": '{"status":"passed","failedTests":[]}' })).toBe("pass");
    for (const s of ["failed", "timedout", "interrupted"]) expect(verdictOf({ ".last-run.json": `{"status":"${s}"}` }), s).toBe("fail");
  });
  it("neither, or an unreadable or unknown status, is null", () => {
    expect(verdictOf({})).toBeNull();
    expect(verdictOf({ ".last-run.json": "{not json" })).toBeNull();
    expect(verdictOf({ ".last-run.json": '{"status":"skipped"}' })).toBeNull();
    expect(verdictOf({ ".last-run.json": "[]" })).toBeNull();
  });
  it("an empty scenarios array counts as no scenarios", () => {
    expect(verdictOf({ "scenarios.json": "[]", ".last-run.json": '{"status":"passed"}' })).toBe("pass");
  });
});

describe("scenarios.json", () => {
  const scenariosOf = (raw: string) => {
    fs.rmSync(path.join(root, "ts"), { recursive: true, force: true });
    mk("ts", RUN, { "scenarios.json": raw });
    return only("ts", RUN)!.scenarios;
  };
  it("a valid array lists title, start and verdict in order", () => {
    expect(scenariosOf(scen(["Escenario 1: login", 0, "pass"], ["Escenario 2: logout", 12.5, "fail"]))).toEqual([
      { title: "Escenario 1: login", start: 0, verdict: "pass" },
      { title: "Escenario 2: logout", start: 12.5, verdict: "fail" },
    ]);
  });
  it("keeps at most 50 scenarios and cuts a title at 200 characters", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ title: `s${i}`, start: i, verdict: "pass" }));
    expect(scenariosOf(JSON.stringify(many))).toHaveLength(50);
    expect(scenariosOf(scen(["x".repeat(500), 1, "pass"]))[0]!.title).toHaveLength(200);
  });
  it("an invalid file gives no scenario list: not JSON, not an array, a bad row, a negative or non numeric start, another verdict", () => {
    for (const raw of ["{nope", "{}", '"x"', "[1]", "[null]", JSON.stringify([{ title: "a", start: -1, verdict: "pass" }]), JSON.stringify([{ title: "a", start: "3", verdict: "pass" }]), JSON.stringify([{ title: "a", start: 3, verdict: "skipped" }]), JSON.stringify([{ title: 5, start: 3, verdict: "pass" }]), JSON.stringify([{ start: 3, verdict: "pass" }])]) {
      expect(scenariosOf(raw), raw).toEqual([]);
    }
  });
  it("a scenarios.json that is a symlink out of the run folder is not read", () => {
    fs.writeFileSync(path.join(outside, "s.json"), scen(["secret", 0, "fail"]));
    mk("tl", RUN);
    fs.symlinkSync(path.join(outside, "s.json"), path.join(root, "tl", RUN, "scenarios.json"));
    expect(only("tl", RUN)!.scenarios).toEqual([]);
    expect(only("tl", RUN)!.verdict).toBeNull();
  });
});

describe("path refusals", () => {
  it("a ticket ref is used only when it is letters, digits, underscore and dash", () => {
    mk("t1", RUN, { "a.webm": "x" });
    mk("../" + path.basename(outside), RUN, { "a.webm": "x" });
    for (const ref of ["..", "../" + path.basename(outside), "../t1", "t1/..", "t1/", "a/b", ".", "t 1", "t1\0", "~", "%2e%2e"]) {
      expect(listQaRuns(root, ref), ref).toEqual([]);
      expect(resolveRunFile(root, ref, RUN, "a.webm"), ref).toBeNull();
      expect(resolveRunTarget(root, ref, RUN), ref).toBeNull();
    }
    expect(resolveRunFile(root, "t1", RUN, "a.webm")).not.toBeNull();
  });

  it("a ticket folder or a run folder that is a symlink leaving its place is not listed and not served", () => {
    mk("../" + path.basename(outside), RUN, { "a.webm": "x" });
    // outside/<RUN> holds a video; a symlinked ticket folder and a symlinked run folder both point at it
    fs.symlinkSync(outside, path.join(root, "tlink"));
    expect(listQaRuns(root, "tlink")).toEqual([]);
    expect(resolveRunFile(root, "tlink", RUN, "a.webm")).toBeNull();
    fs.mkdirSync(path.join(root, "t2"));
    fs.symlinkSync(path.join(outside, RUN), path.join(root, "t2", RUN));
    expect(listQaRuns(root, "t2")).toEqual([]);
    expect(resolveRunFile(root, "t2", RUN, "a.webm")).toBeNull();
    expect(resolveRunTarget(root, "t2", RUN)).toBeNull();
  });

  it("a run folder that is a symlink to another run of the same ticket is not listed twice or served under another name", () => {
    mk("t3", RUN, { "a.webm": "x" });
    fs.symlinkSync(path.join(root, "t3", RUN), path.join(root, "t3", "20261214-1200-1111111"));
    expect(listQaRuns(root, "t3").map((x) => x.run)).toEqual([RUN]);
    expect(resolveRunFile(root, "t3", "20261214-1200-1111111", "a.webm")).toBeNull();
  });

  it("a video symlinked out of the run folder is not listed as the run's video and not served", () => {
    fs.writeFileSync(path.join(outside, "secret.webm"), "secret");
    mk("t4", RUN, { "index.html": "<html></html>" });
    fs.symlinkSync(path.join(outside, "secret.webm"), path.join(root, "t4", RUN, "a.webm"));
    fs.symlinkSync(path.join(outside, "secret.webm"), path.join(root, "t4", RUN, "b.webm"));
    expect(only("t4", RUN)!.video).toBeNull();
    expect(resolveRunFile(root, "t4", RUN, "a.webm")).toBeNull();
  });

  it("a symlink inside the run folder is not a video: not listed and not served, to index.html or to a real video", () => {
    mk("t5", RUN, { "index.html": "<html></html>", "walk.webm": "0123456789", "walk.mp4": "012" });
    const dir = path.join(root, "t5", RUN);
    fs.symlinkSync(path.join(dir, "index.html"), path.join(dir, "alias.mp4"));
    fs.symlinkSync("index.html", path.join(dir, "alias.webm"));
    fs.symlinkSync("walk.mp4", path.join(dir, "aaa.mp4"));
    fs.symlinkSync("walk.webm", path.join(dir, "aaa.webm"));
    expect(only("t5", RUN)).toMatchObject({ mp4: { name: "walk.mp4", size: 3 }, webm: { name: "walk.webm", size: 10 }, video: { name: "walk.mp4", size: 3 } });
    for (const file of ["alias.mp4", "alias.webm", "aaa.mp4", "aaa.webm"]) expect(resolveRunFile(root, "t5", RUN, file), file).toBeNull();
    expect(resolveRunFile(root, "t5", RUN, "walk.mp4")).not.toBeNull();
  });
  it("a run whose only videos are symlinks inside the folder has no video", () => {
    mk("t5", RUN, { "index.html": "<html></html>" });
    fs.symlinkSync("index.html", path.join(root, "t5", RUN, "alias.mp4"));
    expect(only("t5", RUN)).toMatchObject({ mp4: null, webm: null, video: null });
    expect(resolveRunTarget(root, "t5", RUN)).toEqual({ path: path.join(root, "t5", RUN), kind: "folder" });
  });

  it("an index.html that is a symlink out of the run folder does not count", () => {
    fs.writeFileSync(path.join(outside, "x.html"), "<html></html>");
    mk("t4", RUN);
    fs.symlinkSync(path.join(outside, "x.html"), path.join(root, "t4", RUN, "index.html"));
    expect(only("t4", RUN)!.hasIndex).toBe(false);
    expect(resolveRunFile(root, "t4", RUN, "index.html")).toBeNull();
  });
});

describe("resolveRunFile", () => {
  beforeEach(() => {
    mk("t1", RUN, { "index.html": "<html>hi</html>", "walk.webm": "0123456789", "scenarios.json": "[]", ".last-run.json": "{}", "notes.txt": "x", "dir.webm/": "" });
  });
  it("serves the run's own .webm, .html and .json with the type and the size", () => {
    expect(resolveRunFile(root, "t1", RUN, "walk.webm")).toEqual({ path: path.join(root, "t1", RUN, "walk.webm"), size: 10, type: "video/webm" });
    expect(resolveRunFile(root, "t1", RUN, "index.html")).toMatchObject({ size: 15, type: "text/html; charset=utf-8" });
    expect(resolveRunFile(root, "t1", RUN, "scenarios.json")).toMatchObject({ type: "application/json" });
  });
  it("serves the run's own .mp4 as video/mp4 with its size", () => {
    mk("t1", RUN, { "walk.mp4": "012345678" });
    expect(resolveRunFile(root, "t1", RUN, "walk.mp4")).toEqual({ path: path.join(root, "t1", RUN, "walk.mp4"), size: 9, type: "video/mp4" });
  });
  it("refuses a half-written .part, an upper case .MP4, a case-folded name and an .mp4 symlinked out of the run folder", () => {
    mk("t1", RUN, { "walk.mp4": "x", "walk.mp4.part": "half" });
    fs.writeFileSync(path.join(outside, "secret.mp4"), "secret");
    fs.symlinkSync(path.join(outside, "secret.mp4"), path.join(root, "t1", RUN, "leak.mp4"));
    expect(resolveRunFile(root, "t1", RUN, "walk.mp4")).not.toBeNull();
    for (const file of ["walk.mp4.part", "walk.MP4", "Walk.mp4", "leak.mp4", "walk.mp4/", "walk%2Emp4"]) expect(resolveRunFile(root, "t1", RUN, file), file).toBeNull();
  });
  it("refuses a hidden file, a path, a parent, another extension, a folder and a file that is not there", () => {
    for (const file of [".last-run.json", ".env.json", "../walk.webm", "a/../walk.webm", "sub/walk.webm", "..", "notes.txt", "dir.webm", "gone.webm", "", "walk.webm/", "walk.WEBM", "-x.webm", "a b.webm"]) {
      expect(resolveRunFile(root, "t1", RUN, file), file).toBeNull();
    }
  });
  it("refuses a run name that is not a run, or that is gone, and a missing root", () => {
    for (const run of ["..", ".", "latest", "20261214-1009-b61d37c-FULL", `${RUN}/..`, "20261214-1009-b61d37c-full/", "20261214-1010-b61d37c-gone"]) {
      expect(resolveRunFile(root, "t1", run, "walk.webm"), run).toBeNull();
    }
    expect(resolveRunFile(null, "t1", RUN, "walk.webm")).toBeNull();
  });
});

describe("resolveRunTarget (Ver en Finder)", () => {
  it("is the run's video when there is one, selected in its folder", () => {
    mk("t1", RUN, { "walk.webm": "x", "index.html": "x" });
    expect(resolveRunTarget(root, "t1", RUN)).toEqual({ path: path.join(root, "t1", RUN, "walk.webm"), kind: "video" });
  });
  it("is the run's mp4 when there is one next to the webm (the file Mesa prefers everywhere)", () => {
    mk("t1", RUN, { "walk.webm": "x", "walk.mp4": "y" });
    expect(resolveRunTarget(root, "t1", RUN)).toEqual({ path: path.join(root, "t1", RUN, "walk.mp4"), kind: "video" });
  });
  it("is the run folder when the run has no video", () => {
    mk("t1", OLD, { "trace/": "" });
    expect(resolveRunTarget(root, "t1", OLD)).toEqual({ path: path.join(root, "t1", OLD), kind: "folder" });
  });
  it("is null for a run that is gone or not a run name", () => {
    mk("t1", RUN);
    expect(resolveRunTarget(root, "t1", "20261214-1010-b61d37c-gone")).toBeNull();
    expect(resolveRunTarget(root, "t1", "..")).toBeNull();
    expect(resolveRunTarget(null, "t1", RUN)).toBeNull();
  });
});

describe("parseRange", () => {
  it("a single range: bytes=a-b, bytes=a- and the last n bytes, ends clamped to the file", () => {
    expect(parseRange("bytes=2-5", 10)).toEqual({ start: 2, end: 5 });
    expect(parseRange("bytes=0-0", 10)).toEqual({ start: 0, end: 0 });
    expect(parseRange("bytes=7-", 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange("bytes=-3", 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange("bytes=-50", 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange("bytes=0-999", 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange(" bytes=1-2 ", 10)).toEqual({ start: 1, end: 2 });
  });
  it("a range that starts at or after the end, or asks for the last 0 bytes, is unsatisfiable", () => {
    for (const h of ["bytes=10-", "bytes=10-12", "bytes=99-", "bytes=-0"]) expect(parseRange(h, 10), h).toBe("unsatisfiable");
    expect(parseRange("bytes=0-", 0)).toBe("unsatisfiable");
    expect(parseRange("bytes=-5", 0)).toBe("unsatisfiable");
  });
  it("no header, another unit, a malformed range or several ranges are ignored: the whole file", () => {
    for (const h of [null, "", "items=0-1", "bytes=", "bytes=a-b", "bytes=5-2", "bytes=0-1,3-4", "bytes=-", "bytes=1.5-3", "bytes=--3", "0-4"]) expect(parseRange(h, 10), String(h)).toBeNull();
  });
});

// t125: every ticket's runs for the Grabaciones page.
describe("listAllQaRuns (t125)", () => {
  const A = "20261214-1009-b61d37c-full";
  const B = "20261214-1130-a1b2c3d";
  const refsOf = (groups: { ref: string }[]) => groups.map((g) => g.ref);

  it("one group per ticket folder, the ticket with the newest run first, each group equal to listQaRuns", () => {
    mk("tA", OLD, { "walk.webm": "0123" });
    mk("tA", A);
    mk("tB", B, { "index.html": "<html></html>" });
    mk("tC", "20261201-0800-aaaaaaa");
    const groups = listAllQaRuns(root);
    expect(refsOf(groups)).toEqual(["tB", "tA", "tC"]);
    for (const g of groups) expect(g.runs, g.ref).toEqual(listQaRuns(root, g.ref));
    expect(groups[1]!.runs.map((x) => x.run)).toEqual([A, OLD]);
  });

  it("skips a symlinked ticket folder, a plain file, a hidden name and a name that is not a ref", () => {
    mk("tok", A);
    const elsewhere = path.join(outside, "tlink");
    fs.mkdirSync(path.join(elsewhere, A), { recursive: true });
    fs.symlinkSync(elsewhere, path.join(root, "tlink"));
    fs.writeFileSync(path.join(root, "afile"), "x");
    mk(".hidden", A);
    mk("has space", A);
    mk("dotted.name", A);
    expect(refsOf(listAllQaRuns(root))).toEqual(["tok"]);
  });

  it("a ticket folder with no valid run gives no group", () => {
    mk("tnone", "not-a-run");
    fs.mkdirSync(path.join(root, "tempty"));
    expect(listAllQaRuns(root)).toEqual([]);
  });

  it("is [] with no root, a missing root or a root that is a file", () => {
    mk("tok", A);
    expect(listAllQaRuns(null)).toEqual([]);
    expect(listAllQaRuns(undefined)).toEqual([]);
    expect(listAllQaRuns(path.join(root, "nope"))).toEqual([]);
    fs.writeFileSync(path.join(root, "afile"), "x");
    expect(listAllQaRuns(path.join(root, "afile"))).toEqual([]);
    expect(refsOf(listAllQaRuns(root))).toEqual(["tok"]);
  });

  it("keeps the 50 tickets with the newest runs: with 51 folders the oldest one is dropped, the order stays newest first", () => {
    for (let n = 0; n <= 50; n++) mk(`t${100 + n}`, `20261214-10${String(n).padStart(2, "0")}-b61d37c`);
    const groups = listAllQaRuns(root);
    expect(groups).toHaveLength(50);
    expect(refsOf(groups)[0]).toBe("t150");
    expect(refsOf(groups)).not.toContain("t100");
    expect(refsOf(groups)[49]).toBe("t101");
  });

  it("a group holds the ticket's 20 newest runs, as listQaRuns gives them", () => {
    for (let n = 0; n < 25; n++) mk("tbig", `20261214-10${String(n).padStart(2, "0")}-b61d37c`);
    const [g] = listAllQaRuns(root);
    expect(g!.runs).toHaveLength(20);
    expect(g!.runs).toEqual(listQaRuns(root, "tbig"));
  });

  it("takes a smaller limit, keeping the newest tickets", () => {
    mk("told", OLD);
    mk("tnew", B);
    mk("tmid", A);
    expect(refsOf(listAllQaRuns(root, 2))).toEqual(["tnew", "tmid"]);
  });

  it("one unreadable ticket folder is skipped, the others still list", () => {
    mk("tgood1", A);
    mk("tgood2", B);
    const bad = path.dirname(mk("tbad", "20261214-1200-b61d37c"));
    fs.chmodSync(bad, 0o000);
    try {
      expect(refsOf(listAllQaRuns(root))).toEqual(["tgood2", "tgood1"]);
    } finally {
      fs.chmodSync(bad, 0o755);
    }
  });

  it("a ticket folder that disappears during the ranking pass (pass 1) is skipped, the others still list", () => {
    mk("tgood1", A);
    mk("tgood2", B);
    mk("tgone", "20261214-1200-b61d37c");
    const real = fs.readdirSync;
    const spy = vi.spyOn(fs, "readdirSync").mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => {
      if (String(p).endsWith(`${path.sep}tgone`)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return (real as (...a: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.readdirSync);
    try {
      expect(refsOf(listAllQaRuns(root))).toEqual(["tgood2", "tgood1"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("a ticket folder that disappears during listQaRuns (pass 2) gives no group, the others still list, and pass 2 really ran", () => {
    mk("tgood1", A);
    mk("tgood2", B);
    mk("tgone", "20261214-1200-b61d37c");
    const real = fs.readdirSync;
    let reads = 0;
    const spy = vi.spyOn(fs, "readdirSync").mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => {
      // the ticket folder reads fine in the ranking pass and is gone by the time listQaRuns reads it again
      if (String(p).endsWith(`${path.sep}tgone`) && ++reads > 1) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return (real as (...a: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.readdirSync);
    try {
      expect(refsOf(listAllQaRuns(root))).toEqual(["tgood2", "tgood1"]);
      expect(reads).toBeGreaterThanOrEqual(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("a file named like a run does not rank its folder: the ticket with the newer real run keeps the slot", () => {
    mk("treal", A);
    mk("tfake", OLD);
    fs.writeFileSync(path.join(root, "tfake", "20261214-2359-aaaaaaa"), "x");
    expect(refsOf(listAllQaRuns(root, 1))).toEqual(["treal"]);
  });

  it("a symlink named like a run does not rank its folder either", () => {
    mk("treal", A);
    mk("tlinked", OLD);
    fs.mkdirSync(path.join(outside, "elsewhere"));
    fs.symlinkSync(path.join(outside, "elsewhere"), path.join(root, "tlinked", "20261214-2358-bbbbbbb"));
    expect(refsOf(listAllQaRuns(root, 1))).toEqual(["treal"]);
  });
});

// t126: a hard link or a non-regular file is neither listed nor read, and a file is opened once and checked on its descriptor.
describe("hard links and non-regular files (t126)", () => {
  afterEach(() => vi.restoreAllMocks());

  /** Runs `fn` once just before the first open or read of a file under root whose name ends with `name`. */
  const beforeTouch = (name: string, fn: () => void) => {
    let done = false;
    const fire = (p: unknown) => {
      if (!done && String(p).startsWith(root) && String(p).endsWith(name)) {
        done = true;
        fn();
      }
    };
    const open = fs.openSync;
    const read = fs.readFileSync;
    vi.spyOn(fs, "openSync").mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => (fire(p), (open as (...a: unknown[]) => number)(p, ...rest))) as never);
    vi.spyOn(fs, "readFileSync").mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => (fire(p), (read as (...a: unknown[]) => unknown)(p, ...rest))) as never);
  };

  it("a FIFO named like a video or a json is not listed, not read and not served, and nothing waits for a writer", () => {
    const dir = mk("t1", RUN, { "walk.webm": "0123456789" });
    for (const name of ["pipe.mp4", "scenarios.json", ".last-run.json", "index.html"]) execFileSync("mkfifo", [path.join(dir, name)]);
    expect(only("t1", RUN)).toMatchObject({ mp4: null, video: { name: "walk.webm", size: 10 }, hasIndex: false, scenarios: [], verdict: null });
    expect(resolveRunFile(root, "t1", RUN, "pipe.mp4")).toBeNull();
    expect(openRunFile(root, "t1", RUN, "pipe.mp4")).toBeNull();
  });

  it("hard.mp4 linked to index.html is not the mp4 or the video, both names of the pair are refused, and Ver en Finder picks the real video", () => {
    const dir = mk("t1", RUN, { "index.html": "<html></html>", "walk.webm": "0123456789" });
    fs.linkSync(path.join(dir, "index.html"), path.join(dir, "hard.mp4"));
    expect(only("t1", RUN)).toMatchObject({ mp4: null, webm: { name: "walk.webm", size: 10 }, video: { name: "walk.webm", size: 10 }, hasIndex: false });
    expect(resolveRunTarget(root, "t1", RUN)).toEqual({ path: path.join(dir, "walk.webm"), kind: "video" });
    expect(resolveRunFile(root, "t1", RUN, "hard.mp4")).toBeNull();
    expect(resolveRunFile(root, "t1", RUN, "index.html")).toBeNull();
  });

  it("a video that is a hard link to a file outside the run is not listed and not served", () => {
    fs.writeFileSync(path.join(outside, "secret.mp4"), "secret");
    const dir = mk("t1", RUN, { "walk.webm": "0123456789" });
    fs.linkSync(path.join(outside, "secret.mp4"), path.join(dir, "leak.mp4"));
    expect(only("t1", RUN)).toMatchObject({ mp4: null, video: { name: "walk.webm", size: 10 } });
    expect(resolveRunFile(root, "t1", RUN, "leak.mp4")).toBeNull();
  });

  it("a scenarios.json or .last-run.json that is a hard link is not read", () => {
    fs.writeFileSync(path.join(outside, "s.json"), scen(["secret", 0, "fail"]));
    fs.writeFileSync(path.join(outside, "l.json"), '{"status":"failed"}');
    const dir = mk("t1", RUN);
    fs.linkSync(path.join(outside, "s.json"), path.join(dir, "scenarios.json"));
    fs.linkSync(path.join(outside, "l.json"), path.join(dir, ".last-run.json"));
    expect(only("t1", RUN)).toMatchObject({ scenarios: [], verdict: null });
  });

  it("a scenarios.json swapped for a symlink between the check and the read is not read", () => {
    fs.writeFileSync(path.join(outside, "s.json"), scen(["secret", 0, "fail"]));
    const dir = mk("t1", RUN, { "scenarios.json": scen(["mine", 0, "pass"]) });
    beforeTouch("scenarios.json", () => {
      fs.rmSync(path.join(dir, "scenarios.json"));
      fs.symlinkSync(path.join(outside, "s.json"), path.join(dir, "scenarios.json"));
    });
    expect(only("t1", RUN)!.scenarios).toEqual([]);
  });

  it("listing a run opens its files through descriptors and closes every one of them", () => {
    mk("t1", RUN, { "index.html": "<html></html>", "walk.webm": "0123456789", "walk.mp4": "012", "scenarios.json": scen(["a", 0, "pass"]), ".last-run.json": '{"status":"passed"}' });
    const real = fs.openSync;
    const fds: number[] = [];
    vi.spyOn(fs, "openSync").mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => {
      const fd = (real as (...a: unknown[]) => number)(p, ...rest);
      if (String(p).startsWith(root)) fds.push(fd);
      return fd;
    }) as never);
    expect(only("t1", RUN)).toMatchObject({ mp4: { name: "walk.mp4", size: 3 }, hasIndex: true, verdict: "pass" });
    expect(fds.length).toBeGreaterThan(0);
    for (const fd of fds) expect(() => fs.fstatSync(fd)).toThrow();
  });
});

describe("openRunFile (t126)", () => {
  afterEach(() => vi.restoreAllMocks());
  const isOpen = (fd: number) => {
    try {
      fs.fstatSync(fd);
      return true;
    } catch {
      return false;
    }
  };
  /** Wraps fs.openSync: `before` runs once just before the first open under root, `after` once right after it. */
  const watchOpen = ({ before, after }: { before?: () => void; after?: () => void } = {}) => {
    const real = fs.openSync;
    const fds: number[] = [];
    let b = before;
    let a = after;
    const spy = vi.spyOn(fs, "openSync").mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => {
      const mine = String(p).startsWith(root);
      if (mine) {
        const run = b;
        b = undefined;
        run?.();
      }
      const fd = (real as (...x: unknown[]) => number)(p, ...rest);
      if (mine) {
        fds.push(fd);
        const run = a;
        a = undefined;
        run?.();
      }
      return fd;
    }) as never);
    return { fds, spy };
  };
  const fresh = () => {
    fs.rmSync(path.join(root, "t1"), { recursive: true, force: true });
    return mk("t1", RUN, { "index.html": "<html></html>", "walk.webm": "0123456789", "walk.mp4": "abcdefghij" });
  };

  it("opens once with O_NOFOLLOW and O_NONBLOCK and hands over the descriptor, the size from fstat and the type", () => {
    fresh();
    const w = watchOpen();
    const f = openRunFile(root, "t1", RUN, "walk.mp4")!;
    expect(f).not.toBeNull();
    try {
      expect(w.spy).toHaveBeenCalledTimes(1);
      const flags = w.spy.mock.calls[0]![1] as number;
      expect(flags & fs.constants.O_NOFOLLOW).toBe(fs.constants.O_NOFOLLOW);
      expect(flags & fs.constants.O_NONBLOCK).toBe(fs.constants.O_NONBLOCK);
      expect(f).toMatchObject({ fd: w.fds[0], size: 10, type: "video/mp4", path: path.join(root, "t1", RUN, "walk.mp4") });
      const buf = Buffer.alloc(10);
      expect(fs.readSync(f.fd, buf, 0, 10, 0)).toBe(10);
      expect(buf.toString()).toBe("abcdefghij");
    } finally {
      fs.closeSync(f.fd);
    }
  });

  const refusals: [string, (dir: string) => { file: string; before?: () => void; after?: () => void }, number][] = [
    ["a hard link to a file of the run", (dir) => (fs.linkSync(path.join(dir, "index.html"), path.join(dir, "hard.mp4")), { file: "hard.mp4" }), 1],
    ["a hard link to a file outside the run", (dir) => (fs.writeFileSync(path.join(outside, "secret.mp4"), "s"), fs.linkSync(path.join(outside, "secret.mp4"), path.join(dir, "leak.mp4")), { file: "leak.mp4" }), 1],
    ["the other name of a hard-linked pair", (dir) => (fs.linkSync(path.join(dir, "index.html"), path.join(dir, "hard.mp4")), { file: "index.html" }), 1],
    ["a symlink swapped in after the name check", (dir) => ({ file: "walk.mp4", before: () => (fs.rmSync(path.join(dir, "walk.mp4")), fs.symlinkSync("index.html", path.join(dir, "walk.mp4"))) }), 0],
    ["a symlink to a file outside the run swapped in after the name check", (dir) => ({ file: "walk.mp4", before: () => (fs.rmSync(path.join(dir, "walk.mp4")), fs.symlinkSync(path.join(outside, "x.mp4"), path.join(dir, "walk.mp4"))) }), 0],
    ["a FIFO swapped in after the name check", (dir) => ({ file: "walk.mp4", before: () => (fs.rmSync(path.join(dir, "walk.mp4")), execFileSync("mkfifo", [path.join(dir, "walk.mp4")])) }), 1],
    ["the name pointing at another inode after the open (dev/ino mismatch)", (dir) => ({ file: "walk.mp4", after: () => (fs.rmSync(path.join(dir, "walk.mp4")), fs.writeFileSync(path.join(dir, "walk.mp4"), "other")) }), 1],
    ["a hard link made after the open", (dir) => ({ file: "walk.mp4", after: () => fs.linkSync(path.join(dir, "walk.mp4"), path.join(dir, "late.mp4")) }), 1],
    ["the run folder swapped for a symlink after the open", (dir) => ({ file: "walk.mp4", after: () => (fs.mkdirSync(path.join(outside, "moved")), fs.writeFileSync(path.join(outside, "moved", "walk.mp4"), "m"), fs.renameSync(dir, `${dir}-old`), fs.symlinkSync(path.join(outside, "moved"), dir)) }), 1],
  ];
  for (const [title, setup, opens] of refusals) {
    it(`${title} is refused and no descriptor stays open`, () => {
      const dir = fresh();
      fs.writeFileSync(path.join(outside, "x.mp4"), "x");
      const { file, before, after } = setup(dir);
      const w = watchOpen({ before, after });
      expect(openRunFile(root, "t1", RUN, file)).toBeNull();
      expect(w.fds).toHaveLength(opens);
      expect(w.fds.filter(isOpen)).toEqual([]);
    });
  }
});

describe("open flags (t126)", () => {
  const C = { O_RDONLY: 0, O_NOFOLLOW: 256, O_NONBLOCK: 4 };
  it.fails("are read-only, no-follow and non-blocking", () => {
    expect(openFlags(C)).toBe(0 | 256 | 4);
    expect(openFlags(fs.constants)! & fs.constants.O_NONBLOCK).toBe(fs.constants.O_NONBLOCK);
  });
  it.fails("are null when O_NOFOLLOW or O_NONBLOCK is missing, so a file is refused instead of opened without it (a FIFO would block the event loop)", () => {
    expect(openFlags({ O_RDONLY: 0, O_NOFOLLOW: 256 })).toBeNull();
    expect(openFlags({ O_RDONLY: 0, O_NONBLOCK: 4 })).toBeNull();
    expect(openFlags({ O_RDONLY: 0 })).toBeNull();
  });
});
