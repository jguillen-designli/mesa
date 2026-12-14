// t123: scanning MESA_QA_RECORDINGS/<ticket ref>/<run>/. Fixtures come from a temp folder that mirrors the real shape under
// ~/Movies/mesa-qa/t119 (one run with index.html + .webm + .last-run.json, one with only a trace folder). Marked it.fails
// in the red commit.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listQaRuns, parseRange, qaRoot, resolveRunFile, resolveRunTarget } from "./recordings";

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
  it.fails("is null when the variable is unset, empty, missing or not a folder", () => {
    expect(qaRoot({})).toBeNull();
    expect(qaRoot({ MESA_QA_RECORDINGS: "  " })).toBeNull();
    expect(qaRoot({ MESA_QA_RECORDINGS: path.join(root, "nope") })).toBeNull();
    fs.writeFileSync(path.join(root, "file"), "x");
    expect(qaRoot({ MESA_QA_RECORDINGS: path.join(root, "file") })).toBeNull();
  });
  it.fails("is the real path of the folder", () => {
    fs.symlinkSync(root, path.join(outside, "link"));
    expect(qaRoot({ MESA_QA_RECORDINGS: path.join(outside, "link") })).toBe(root);
  });
  it.fails("expands a leading ~ to the home folder", () => {
    expect(qaRoot({ MESA_QA_RECORDINGS: "~" })).toBe(fs.realpathSync(os.homedir()));
    expect(qaRoot({ MESA_QA_RECORDINGS: "~/mesa-qa-t123-does-not-exist" })).toBeNull();
  });
});

describe("listQaRuns", () => {
  it.fails("reads the run's folder name, date, sha, tag, video, index and verdict", () => {
    mk("t119", RUN, { "index.html": "<html></html>", "t119-full-walkthrough.webm": "0123456789", ".last-run.json": '{"status":"passed","failedTests":[]}' });
    expect(listQaRuns(root, "t119")).toEqual([
      {
        run: RUN,
        date: "2026-12-14T10:09",
        sha: "b61d37c",
        tag: "full",
        video: { name: "t119-full-walkthrough.webm", size: 10 },
        hasIndex: true,
        scenarios: [],
        verdict: "pass",
      },
    ]);
  });

  it.fails("a run with only a trace folder has no video and no index, and a run name without a tag has tag null", () => {
    mk("t119", OLD, { "t119-full-Walkthrough-qa/": "", ".last-run.json": '{"status":"interrupted","failedTests":[]}' });
    mk("t119", "20261214-1100-aaaaaaa");
    const runs = listQaRuns(root, "t119");
    expect(runs.map((x) => x.run)).toEqual(["20261214-1100-aaaaaaa", OLD]);
    expect(runs[1]).toMatchObject({ video: null, hasIndex: false, verdict: "fail", sha: "c8d1483", tag: "full" });
    expect(runs[0]).toMatchObject({ tag: null, verdict: null, video: null });
  });

  it.fails("lists newest first, at most 20, and ignores any other name in the ticket folder", () => {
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

  it.fails("takes the first top-level .webm by name and ignores a .webm in a subfolder", () => {
    mk("t1", RUN, { "b.webm": "bbbb", "a.webm": "aa", "sub/": "" });
    fs.writeFileSync(path.join(root, "t1", RUN, "sub", "z.webm"), "z");
    expect(only("t1", RUN)!.video).toEqual({ name: "a.webm", size: 2 });
  });

  it.fails("never throws: no root, a missing ticket folder, a bad ref or a folder that cannot be read give []", () => {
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
  it.fails("scenarios decide: fail if any fails, else pass, over the Playwright status", () => {
    expect(verdictOf({ "scenarios.json": scen(["a", 0, "pass"], ["b", 9, "pass"]), ".last-run.json": '{"status":"failed"}' })).toBe("pass");
    expect(verdictOf({ "scenarios.json": scen(["a", 0, "pass"], ["b", 9, "fail"]), ".last-run.json": '{"status":"passed"}' })).toBe("fail");
  });
  it.fails("without scenarios, Playwright's .last-run.json status: passed is pass, failed, timedout and interrupted are fail", () => {
    expect(verdictOf({ ".last-run.json": '{"status":"passed","failedTests":[]}' })).toBe("pass");
    for (const s of ["failed", "timedout", "interrupted"]) expect(verdictOf({ ".last-run.json": `{"status":"${s}"}` }), s).toBe("fail");
  });
  it.fails("neither, or an unreadable or unknown status, is null", () => {
    expect(verdictOf({})).toBeNull();
    expect(verdictOf({ ".last-run.json": "{not json" })).toBeNull();
    expect(verdictOf({ ".last-run.json": '{"status":"skipped"}' })).toBeNull();
    expect(verdictOf({ ".last-run.json": "[]" })).toBeNull();
  });
  it.fails("an empty scenarios array counts as no scenarios", () => {
    expect(verdictOf({ "scenarios.json": "[]", ".last-run.json": '{"status":"passed"}' })).toBe("pass");
  });
});

describe("scenarios.json", () => {
  const scenariosOf = (raw: string) => {
    fs.rmSync(path.join(root, "ts"), { recursive: true, force: true });
    mk("ts", RUN, { "scenarios.json": raw });
    return only("ts", RUN)!.scenarios;
  };
  it.fails("a valid array lists title, start and verdict in order", () => {
    expect(scenariosOf(scen(["Escenario 1: login", 0, "pass"], ["Escenario 2: logout", 12.5, "fail"]))).toEqual([
      { title: "Escenario 1: login", start: 0, verdict: "pass" },
      { title: "Escenario 2: logout", start: 12.5, verdict: "fail" },
    ]);
  });
  it.fails("keeps at most 50 scenarios and cuts a title at 200 characters", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ title: `s${i}`, start: i, verdict: "pass" }));
    expect(scenariosOf(JSON.stringify(many))).toHaveLength(50);
    expect(scenariosOf(scen(["x".repeat(500), 1, "pass"]))[0]!.title).toHaveLength(200);
  });
  it.fails("an invalid file gives no scenario list: not JSON, not an array, a bad row, a negative or non numeric start, another verdict", () => {
    for (const raw of ["{nope", "{}", '"x"', "[1]", "[null]", JSON.stringify([{ title: "a", start: -1, verdict: "pass" }]), JSON.stringify([{ title: "a", start: "3", verdict: "pass" }]), JSON.stringify([{ title: "a", start: 3, verdict: "skipped" }]), JSON.stringify([{ title: 5, start: 3, verdict: "pass" }]), JSON.stringify([{ start: 3, verdict: "pass" }])]) {
      expect(scenariosOf(raw), raw).toEqual([]);
    }
  });
  it.fails("a scenarios.json that is a symlink out of the run folder is not read", () => {
    fs.writeFileSync(path.join(outside, "s.json"), scen(["secret", 0, "fail"]));
    mk("tl", RUN);
    fs.symlinkSync(path.join(outside, "s.json"), path.join(root, "tl", RUN, "scenarios.json"));
    expect(only("tl", RUN)!.scenarios).toEqual([]);
    expect(only("tl", RUN)!.verdict).toBeNull();
  });
});

describe("path refusals", () => {
  it.fails("a ticket ref is used only when it is letters, digits, underscore and dash", () => {
    mk("t1", RUN, { "a.webm": "x" });
    mk("../" + path.basename(outside), RUN, { "a.webm": "x" });
    for (const ref of ["..", "../" + path.basename(outside), "../t1", "t1/..", "t1/", "a/b", ".", "t 1", "t1\0", "~", "%2e%2e"]) {
      expect(listQaRuns(root, ref), ref).toEqual([]);
      expect(resolveRunFile(root, ref, RUN, "a.webm"), ref).toBeNull();
      expect(resolveRunTarget(root, ref, RUN), ref).toBeNull();
    }
    expect(resolveRunFile(root, "t1", RUN, "a.webm")).not.toBeNull();
  });

  it.fails("a ticket folder or a run folder that is a symlink leaving its place is not listed and not served", () => {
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

  it.fails("a run folder that is a symlink to another run of the same ticket is not listed twice or served under another name", () => {
    mk("t3", RUN, { "a.webm": "x" });
    fs.symlinkSync(path.join(root, "t3", RUN), path.join(root, "t3", "20261214-1200-1111111"));
    expect(listQaRuns(root, "t3").map((x) => x.run)).toEqual([RUN]);
    expect(resolveRunFile(root, "t3", "20261214-1200-1111111", "a.webm")).toBeNull();
  });

  it.fails("a video symlinked out of the run folder is not listed as the run's video and not served", () => {
    fs.writeFileSync(path.join(outside, "secret.webm"), "secret");
    mk("t4", RUN, { "index.html": "<html></html>" });
    fs.symlinkSync(path.join(outside, "secret.webm"), path.join(root, "t4", RUN, "a.webm"));
    fs.symlinkSync(path.join(outside, "secret.webm"), path.join(root, "t4", RUN, "b.webm"));
    expect(only("t4", RUN)!.video).toBeNull();
    expect(resolveRunFile(root, "t4", RUN, "a.webm")).toBeNull();
  });

  it.fails("an index.html that is a symlink out of the run folder does not count", () => {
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
  it.fails("serves the run's own .webm, .html and .json with the type and the size", () => {
    expect(resolveRunFile(root, "t1", RUN, "walk.webm")).toEqual({ path: path.join(root, "t1", RUN, "walk.webm"), size: 10, type: "video/webm" });
    expect(resolveRunFile(root, "t1", RUN, "index.html")).toMatchObject({ size: 15, type: "text/html; charset=utf-8" });
    expect(resolveRunFile(root, "t1", RUN, "scenarios.json")).toMatchObject({ type: "application/json" });
  });
  it.fails("refuses a hidden file, a path, a parent, another extension, a folder and a file that is not there", () => {
    for (const file of [".last-run.json", ".env.json", "../walk.webm", "a/../walk.webm", "sub/walk.webm", "..", "notes.txt", "dir.webm", "gone.webm", "", "walk.webm/", "walk.WEBM", "-x.webm", "a b.webm"]) {
      expect(resolveRunFile(root, "t1", RUN, file), file).toBeNull();
    }
  });
  it.fails("refuses a run name that is not a run, or that is gone, and a missing root", () => {
    for (const run of ["..", ".", "latest", "20261214-1009-b61d37c-FULL", `${RUN}/..`, "20261214-1009-b61d37c-full/", "20261214-1010-b61d37c-gone"]) {
      expect(resolveRunFile(root, "t1", run, "walk.webm"), run).toBeNull();
    }
    expect(resolveRunFile(null, "t1", RUN, "walk.webm")).toBeNull();
  });
});

describe("resolveRunTarget (Ver en Finder)", () => {
  it.fails("is the run's video when there is one, selected in its folder", () => {
    mk("t1", RUN, { "walk.webm": "x", "index.html": "x" });
    expect(resolveRunTarget(root, "t1", RUN)).toEqual({ path: path.join(root, "t1", RUN, "walk.webm"), kind: "video" });
  });
  it.fails("is the run folder when the run has no video", () => {
    mk("t1", OLD, { "trace/": "" });
    expect(resolveRunTarget(root, "t1", OLD)).toEqual({ path: path.join(root, "t1", OLD), kind: "folder" });
  });
  it.fails("is null for a run that is gone or not a run name", () => {
    mk("t1", RUN);
    expect(resolveRunTarget(root, "t1", "20261214-1010-b61d37c-gone")).toBeNull();
    expect(resolveRunTarget(root, "t1", "..")).toBeNull();
    expect(resolveRunTarget(null, "t1", RUN)).toBeNull();
  });
});

describe("parseRange", () => {
  it.fails("a single range: bytes=a-b, bytes=a- and the last n bytes, ends clamped to the file", () => {
    expect(parseRange("bytes=2-5", 10)).toEqual({ start: 2, end: 5 });
    expect(parseRange("bytes=0-0", 10)).toEqual({ start: 0, end: 0 });
    expect(parseRange("bytes=7-", 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange("bytes=-3", 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange("bytes=-50", 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange("bytes=0-999", 10)).toEqual({ start: 0, end: 9 });
    expect(parseRange(" bytes=1-2 ", 10)).toEqual({ start: 1, end: 2 });
  });
  it.fails("a range that starts at or after the end, or asks for the last 0 bytes, is unsatisfiable", () => {
    for (const h of ["bytes=10-", "bytes=10-12", "bytes=99-", "bytes=-0"]) expect(parseRange(h, 10), h).toBe("unsatisfiable");
    expect(parseRange("bytes=0-", 0)).toBe("unsatisfiable");
    expect(parseRange("bytes=-5", 0)).toBe("unsatisfiable");
  });
  it.fails("no header, another unit, a malformed range or several ranges are ignored: the whole file", () => {
    for (const h of [null, "", "items=0-1", "bytes=", "bytes=a-b", "bytes=5-2", "bytes=0-1,3-4", "bytes=-", "bytes=1.5-3", "bytes=--3", "0-4"]) expect(parseRange(h, 10), String(h)).toBeNull();
  });
});
