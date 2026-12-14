// QA recordings on this Mac (t123, mp4 t124, hardened t126). Server only. A QA run lives in MESA_QA_RECORDINGS/<ticket ref>/<run>/ (index.html,
// one .webm and its .mp4 copy, scenarios.json, Playwright's .last-run.json); Mesa finds them by scanning that folder, nothing is registered.
// Every path is resolved to its real path and must sit exactly where the name says it does: <root>/<ref>/<run>/<file>. A symlink or a
// `..` that leaves that place is not listed and not served. The name check is only the first half: a file is then OPENED once (O_NOFOLLOW |
// O_NONBLOCK) and judged on the open descriptor: a regular file with exactly one name (nlink 1, so a hard link, from either name, is
// refused), still reachable under that name as the same dev/ino, in a run folder that still resolves to itself. The listing and the JSON
// reads use the same rule, and the route streams from that same descriptor. Nothing here throws.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { QaRun, QaScenario, QaVerdict } from "@/lib/domain/qa";

/** What the routes answer (a 404) when a run or file is not there: the daily job deletes runs after 7 days. */
export const QA_GONE = "Esta grabación ya no está en el Mac (se borran a los 7 días).";

export type ByteRange = { start: number; end: number };

/** A ticket ref as a folder name. */
const REF_RE = /^[A-Za-z0-9_-]+$/;
/** yyyymmdd-hhmm-<sha7>[-<tag>], e.g. 20261214-1009-b61d37c-full. */
const RUN_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-([0-9a-f]{7})(?:-([a-z0-9-]+))?$/;
/** A file Mesa serves: a direct child, no hidden file, no slash. */
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(mp4|webm|html|json)$/;
const TYPES: Record<string, string> = { mp4: "video/mp4", webm: "video/webm", html: "text/html; charset=utf-8", json: "application/json" };

const MAX_RUNS = 20;
const MAX_SCENARIOS = 50;
const MAX_TITLE = 200;
const MAX_JSON_BYTES = 512 * 1024;

/** The recordings folder: MESA_QA_RECORDINGS with a leading ~ expanded, as a real path; null when unset, missing or not a folder. */
export function qaRoot(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.MESA_QA_RECORDINGS?.trim();
  if (!raw) return null;
  const expanded = raw === "~" ? os.homedir() : /^~[\\/]/.test(raw) ? path.join(os.homedir(), raw.slice(2)) : raw;
  return realDir(expanded);
}

function realDir(p: string): string | null {
  try {
    const real = fs.realpathSync(p);
    return fs.statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

/**
 * Read-only, never through a symlink at the last component, and never blocking on a FIFO or a device (the descriptor is judged after the
 * open). null when the platform lacks O_NOFOLLOW or O_NONBLOCK: a file is then refused, never opened without them (a FIFO opened
 * without O_NONBLOCK would freeze the event loop). `constants` is injectable for the test.
 */
export function openFlags(constants: Record<string, number | undefined> = fs.constants): number | null {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
  return typeof O_RDONLY === "number" && typeof O_NOFOLLOW === "number" && typeof O_NONBLOCK === "number" ? O_RDONLY | O_NOFOLLOW | O_NONBLOCK : null;
}
const OPEN_FLAGS = openFlags();

/**
 * A file directly inside `dir` (already a real path), by its own name, opened once: the open descriptor and its size from fstat, or null
 * when it is missing, is a symlink (even one that points at another file of the same folder, which would serve index.html as a video),
 * is not a regular file (a FIFO), has another name (nlink !== 1, a hard link such as outside/secret.mp4 linked into the run, or the
 * run's own index.html linked as a video: both names are refused), is no longer the file the name points at (dev/ino of the descriptor
 * and of lstat(name) differ: swapped after the open) or sits in a run folder that no longer resolves to itself. On every refusal the
 * descriptor is closed; on success the caller owns it.
 */
function openChild(dir: string, name: string): { fd: number; path: string; size: number } | null {
  if (OPEN_FLAGS === null) return null;
  let fd: number | null = null;
  try {
    const full = path.join(dir, name);
    fd = fs.openSync(full, OPEN_FLAGS);
    const st = fs.fstatSync(fd);
    if (st.isFile() && st.nlink === 1) {
      const named = fs.lstatSync(full);
      if (named.isFile() && named.dev === st.dev && named.ino === st.ino && fs.realpathSync(dir) === dir) {
        const opened = { fd, path: full, size: st.size };
        fd = null;
        return opened;
      }
    }
  } catch {
    // fall through: any failure is a refusal
  }
  if (fd !== null) {
    try {
      fs.closeSync(fd);
    } catch {
      // nothing left to do
    }
  }
  return null;
}

/** openChild for callers that only need to know the file is servable: the real path and size, the descriptor already closed. */
function childFile(dir: string, name: string): { path: string; size: number } | null {
  const f = openChild(dir, name);
  if (!f) return null;
  try {
    fs.closeSync(f.fd);
  } catch {
    // the file was judged; a failing close changes nothing
  }
  return { path: f.path, size: f.size };
}

function parseRun(run: string): { date: string; sha: string; tag: string | null } | null {
  const m = RUN_RE.exec(run);
  if (!m) return null;
  const [, y, mo, d, h, mi, sha, tag] = m;
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31 || Number(h) > 23 || Number(mi) > 59) return null;
  return { date: `${y}-${mo}-${d}T${h}:${mi}`, sha: sha!, tag: tag ?? null };
}

/** <root>/<ref> as a real path that is exactly that place (a symlinked ticket folder is refused). */
function refDirOf(root: string | null | undefined, ref: string): string | null {
  if (!root || !REF_RE.test(ref)) return null;
  const rootReal = realDir(root);
  if (!rootReal) return null;
  const refDir = realDir(path.join(rootReal, ref));
  return refDir === path.join(rootReal, ref) ? refDir : null;
}

/** <root>/<ref>/<run> as a real path that is exactly that place (a symlinked run folder is refused). */
function runDirOf(root: string | null | undefined, ref: string, run: string): string | null {
  if (!parseRun(run)) return null;
  const refDir = refDirOf(root, ref);
  if (!refDir) return null;
  const dir = realDir(path.join(refDir, run));
  return dir === path.join(refDir, run) ? dir : null;
}

/** The run's first top-level file with this extension by name that really is a file of the run folder (a `.mp4.part` never matches). */
function firstOf(dir: string, ext: "mp4" | "webm"): { name: string; path: string; size: number } | null {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => FILE_RE.test(n) && n.endsWith(`.${ext}`)).sort();
  } catch {
    return null;
  }
  for (const name of names) {
    const f = childFile(dir, name);
    if (f) return { name, ...f };
  }
  return null;
}

/** The run's videos: the .mp4 and the .webm, and the one Mesa plays and shares (the mp4 when there is one, D2). */
function videosOf(dir: string) {
  const mp4 = firstOf(dir, "mp4");
  const webm = firstOf(dir, "webm");
  return { mp4, webm, video: mp4 ?? webm };
}

const brief = (f: { name: string; size: number } | null) => (f ? { name: f.name, size: f.size } : null);

/** A top-level json of the run, read through the same descriptor rule as the videos (a swap between check and read cannot redirect it). */
function readJson(dir: string, name: string): unknown {
  const f = openChild(dir, name);
  if (!f) return undefined;
  try {
    if (f.size > MAX_JSON_BYTES) return undefined;
    return JSON.parse(fs.readFileSync(f.fd, "utf8"));
  } catch {
    return undefined;
  } finally {
    try {
      fs.closeSync(f.fd);
    } catch {
      // nothing left to do
    }
  }
}

/** scenarios.json: a JSON array of { title, start (seconds), verdict }. Any problem gives no list. */
function scenariosOf(dir: string): QaScenario[] {
  const raw = readJson(dir, "scenarios.json");
  if (!Array.isArray(raw)) return [];
  const out: QaScenario[] = [];
  for (const row of raw) {
    if (typeof row !== "object" || row === null) return [];
    const { title, start, verdict } = row as Record<string, unknown>;
    if (typeof title !== "string" || !title.trim()) return [];
    if (typeof start !== "number" || !Number.isFinite(start) || start < 0) return [];
    if (verdict !== "pass" && verdict !== "fail") return [];
    if (out.length < MAX_SCENARIOS) out.push({ title: title.slice(0, MAX_TITLE), start, verdict });
  }
  return out;
}

/** The scenarios decide when there are some; else Playwright's .last-run.json status. */
function verdictOf(dir: string, scenarios: QaScenario[]): QaVerdict {
  if (scenarios.length) return scenarios.some((s) => s.verdict === "fail") ? "fail" : "pass";
  const last = readJson(dir, ".last-run.json");
  const status = typeof last === "object" && last !== null && !Array.isArray(last) ? (last as { status?: unknown }).status : undefined;
  if (status === "passed") return "pass";
  if (status === "failed" || status === "timedout" || status === "interrupted") return "fail";
  return null;
}

/** The ticket's runs, newest first, at most 20. Anything that goes wrong gives []. */
export function listQaRuns(root: string | null | undefined, ref: string): QaRun[] {
  try {
    const refDir = refDirOf(root, ref);
    if (!refDir) return [];
    const runs: QaRun[] = [];
    for (const name of fs.readdirSync(refDir).sort().reverse()) {
      if (runs.length >= MAX_RUNS) break;
      const info = parseRun(name);
      const dir = info ? runDirOf(root, ref, name) : null;
      if (!info || !dir) continue;
      const { mp4, webm, video } = videosOf(dir);
      const scenarios = scenariosOf(dir);
      runs.push({
        run: name,
        date: info.date,
        sha: info.sha,
        tag: info.tag,
        mp4: brief(mp4),
        webm: brief(webm),
        video: brief(video),
        hasIndex: childFile(dir, "index.html") !== null,
        scenarios,
        verdict: verdictOf(dir, scenarios),
      });
    }
    return runs;
  } catch {
    return [];
  }
}

/** A run file opened for serving (t126): the open descriptor (the caller closes it, or hands it to a stream), its path, its size from fstat and its type. */
export type OpenedRunFile = { fd: number; path: string; size: number; type: string };

/**
 * The file route's one open: a file of the run, by its exact on-disk name, opened once and checked on the descriptor (openChild), or null
 * for anything else. The caller owns the descriptor and must close it or hand it to a stream; the size, the range and the bytes all
 * come from this descriptor, never from the path again.
 */
export function openRunFile(root: string | null | undefined, ref: string, run: string, file: string): OpenedRunFile | null {
  try {
    if (!FILE_RE.test(file)) return null;
    const dir = runDirOf(root, ref, run);
    // The exact on-disk name only: on a case-insensitive disk (APFS) "Index.html" would open index.html under another name.
    const f = dir && fs.readdirSync(dir).includes(file) ? openChild(dir, file) : null;
    return f ? { ...f, type: TYPES[file.slice(file.lastIndexOf(".") + 1)]! } : null;
  } catch {
    return null;
  }
}

/** A file of the run the route may serve, without keeping it open: the real path, its size and its content type; null for anything else. */
export function resolveRunFile(root: string | null | undefined, ref: string, run: string, file: string): { path: string; size: number; type: string } | null {
  const f = openRunFile(root, ref, run, file);
  if (!f) return null;
  try {
    fs.closeSync(f.fd);
  } catch {
    // the file was judged; a failing close changes nothing
  }
  return { path: f.path, size: f.size, type: f.type };
}

/** What "Ver en Finder" shows: the run's video (the mp4 when there is one) selected in its folder, or the run folder when it has no video. */
export function resolveRunTarget(root: string | null | undefined, ref: string, run: string): { path: string; kind: "video" | "folder" } | null {
  try {
    const dir = runDirOf(root, ref, run);
    if (!dir) return null;
    const { video } = videosOf(dir);
    return video ? { path: video.path, kind: "video" } : { path: dir, kind: "folder" };
  } catch {
    return null;
  }
}

/**
 * One byte range of a file of `size` bytes. null: no Range, or one that is not a single well-formed bytes range (ignored,
 * the whole file is answered). "unsatisfiable": well formed but outside the file (416).
 */
export function parseRange(header: string | null, size: number): ByteRange | "unsatisfiable" | null {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
  if (!m || (m[1] === "" && m[2] === "")) return null;
  const [first, last] = [m[1]!, m[2]!];
  if (first === "") {
    const n = Number(last);
    return n === 0 || size === 0 || !Number.isSafeInteger(n) ? "unsatisfiable" : { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(first);
  if (last !== "" && Number(last) < start) return null;
  if (!Number.isSafeInteger(start) || start >= size) return "unsatisfiable";
  return { start, end: last === "" ? size - 1 : Math.min(Number(last), size - 1) };
}

/** One ticket folder's runs (t125). */
export type QaGroup = { ref: string; runs: QaRun[] };

/** The page keeps this many tickets, the ones with the newest runs (the scan and the props stay bounded; a group holds at most MAX_RUNS runs). */
export const MAX_GROUPS = 50;

/**
 * Every ticket's runs under the root (the Grabaciones page, t125): one group per ticket folder that holds at least one valid run, the
 * ticket with the newest run first, at most `limit` (MAX_GROUPS) of them. Each group is exactly listQaRuns(root, ref), so a symlinked
 * ticket folder, a plain file, a hidden or non-ref name and a run that listQaRuns refuses never show up. Only the newest real run folder's name is
 * read for every folder (one that cannot be read is skipped); the runs themselves are read for the groups that are kept. Anything that goes wrong gives [].
 */
export function listAllQaRuns(root: string | null | undefined, limit = MAX_GROUPS): QaGroup[] {
  try {
    const rootReal = root ? realDir(root) : null;
    if (!rootReal) return [];
    const found: { ref: string; newest: string }[] = [];
    for (const ref of fs.readdirSync(rootReal)) {
      // Each folder on its own: one that cannot be read (permissions) or that the 7-day cleanup deletes mid-scan is skipped, never the page.
      try {
        const refDir = refDirOf(rootReal, ref);
        if (!refDir) continue;
        // Ranked by its newest name that is a real run folder (the check listQaRuns makes): a file or a symlink shaped like a run counts for nothing.
        const names = fs.readdirSync(refDir).filter((n) => parseRun(n)).sort().reverse();
        const newest = names.find((n) => runDirOf(rootReal, ref, n));
        if (newest) found.push({ ref, newest });
      } catch {
        continue;
      }
    }
    found.sort((a, b) => b.newest.localeCompare(a.newest) || a.ref.localeCompare(b.ref));
    const groups: QaGroup[] = [];
    for (const { ref } of found) {
      if (groups.length >= limit) break;
      const runs = listQaRuns(rootReal, ref);
      if (runs.length) groups.push({ ref, runs });
    }
    // The same minute (or no difference) falls back to the run name and the ref so the order never depends on the disk.
    return groups.sort((a, b) => b.runs[0]!.date.localeCompare(a.runs[0]!.date) || b.runs[0]!.run.localeCompare(a.runs[0]!.run) || a.ref.localeCompare(b.ref));
  } catch {
    return [];
  }
}
