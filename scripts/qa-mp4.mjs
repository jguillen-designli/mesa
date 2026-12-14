// t124: `node scripts/qa-mp4.mjs <run dir>...` makes an .mp4 copy of each top-level .webm of a QA run, next to it, so the
// recording plays and previews on any phone (Mesa's Ver / Descargar / Compartir prefers the .mp4 and falls back to the .webm).
// The qa agent runs it once per run, right after recording (MESA_QA_RECORDINGS and MESA_FFMPEG come from the shell or, only those two keys, from <repo>/.env.local); Mesa itself never runs ffmpeg, so its PATH does not matter.
//
// Exit codes: 0 done (or nothing to do), 1 a conversion failed (one line on stderr, no .part left behind), 2 ffmpeg not
// found (nothing written), 3 a folder is not <MESA_QA_RECORDINGS>/<ticket ref>/<run>/ or the root is unset (nothing written).
// No shell: ffmpeg is started with execFile, so a file name is never parsed by one.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

/** In order: MESA_FFMPEG, then these, then `ffmpeg` on PATH. A process started by pnpm may not have /opt/homebrew/bin on PATH. */
export const FFMPEG_CANDIDATES = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"];
export const FFMPEG_NOT_FOUND = "ffmpeg not found (set MESA_FFMPEG)";

// The same rules as src/lib/qa/recordings.ts (REF_RE, RUN_RE, the .webm part of FILE_RE): this script is plain node, it cannot import that TypeScript.
const REF_RE = /^[A-Za-z0-9_-]+$/;
const RUN_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-([0-9a-f]{7})(?:-([a-z0-9-]+))?$/;
const WEBM_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.webm$/;
/** A conversion that takes longer than this is a stuck ffmpeg. */
const FFMPEG_TIMEOUT_MS = 15 * 60 * 1000;

const isExecutable = (p) => {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * The ffmpeg to run: { path } or { error }. MESA_FFMPEG, when set and not blank, is the only candidate (a wrong path is an
 * error, never a silent fallback to another ffmpeg); otherwise the two Homebrew locations, then PATH. `exists` is injectable.
 */
export function resolveFfmpeg({ env = process.env, exists = isExecutable } = {}) {
  const forced = env.MESA_FFMPEG?.trim();
  if (forced) return exists(forced) ? { path: forced } : { error: FFMPEG_NOT_FOUND };
  for (const p of FFMPEG_CANDIDATES) if (exists(p)) return { path: p };
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, "ffmpeg");
    if (exists(p)) return { path: p };
  }
  return { error: FFMPEG_NOT_FOUND };
}

/** The approved conversion: H.264 yuv420p with even sides, faststart (plays while downloading), no audio (there is none). */
export function ffmpegArgs(input, outPart) {
  return [
    "-hide_banner", "-loglevel", "error", "-y",
    "-i", input,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
    "-movflags", "+faststart", "-an", "-f", "mp4", outPart,
  ];
}

/** The real path of MESA_QA_RECORDINGS (a leading ~ expanded), or null when it is unset, missing or not a folder. */
function rootOf(env) {
  const raw = env.MESA_QA_RECORDINGS?.trim();
  if (!raw) return null;
  const expanded = raw === "~" ? os.homedir() : /^~[\\/]/.test(raw) ? path.join(os.homedir(), raw.slice(2)) : raw;
  try {
    const real = fs.realpathSync(expanded);
    return fs.statSync(real).isDirectory() ? real : null;
  } catch {
    return null;
  }
}

/** The folder's real path when it is exactly <root>/<ref>/<run>/ (a symlink or a `..` that leaves that place fails), else null. */
function runDirOf(root, dir) {
  try {
    const real = fs.realpathSync(dir);
    if (!fs.statSync(real).isDirectory()) return null;
    const run = path.basename(real);
    const ref = path.basename(path.dirname(real));
    if (!RUN_RE.test(run) || !REF_RE.test(ref)) return null;
    return real === path.join(root, ref, run) ? real : null;
  } catch {
    return null;
  }
}

/** The run's real top-level .webm files (a symlink, a folder or an odd name is not one), sorted. */
function webmsOf(dir) {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!WEBM_RE.test(name)) continue;
    const st = fs.lstatSync(path.join(dir, name));
    if (st.isFile()) out.push({ name, mtimeMs: st.mtimeMs });
  }
  return out;
}

/** True when `<base>.mp4` is a real file at least as new as its .webm. */
function upToDate(mp4, webmMtimeMs) {
  try {
    const st = fs.lstatSync(mp4);
    return st.isFile() && st.mtimeMs >= webmMtimeMs;
  } catch {
    return false;
  }
}

const defaultRun = (cmd, args) =>
  new Promise((resolve, reject) => {
    // stdout and stderr are ignored on purpose: `-loglevel error` is quiet and its text could carry paths.
    execFile(cmd, args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 1024 * 1024, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });

/** Runs the script; returns the exit code. Everything it touches is injectable for tests. */
export async function main(argv, { env = process.env, exists = isExecutable, run = defaultRun, stdout = (l) => console.log(l), stderr = (l) => console.error(l) } = {}) {
  const dirs = argv.filter((a) => a !== "");
  if (!dirs.length) {
    stderr("usage: node scripts/qa-mp4.mjs <run dir>...");
    return 3;
  }
  const root = rootOf(env);
  if (!root) {
    stderr("MESA_QA_RECORDINGS is unset or not a folder");
    return 3;
  }
  // Every folder is checked before anything is written: one that is not a run of the recordings root stops the whole call.
  const real = [];
  for (const d of dirs) {
    const r = runDirOf(root, path.resolve(d));
    if (!r) {
      stderr(`not a run folder of MESA_QA_RECORDINGS: ${d}`);
      return 3;
    }
    real.push(r);
  }
  const ffmpeg = resolveFfmpeg({ env, exists });
  if (!ffmpeg.path) {
    stderr(ffmpeg.error);
    return 2;
  }
  const failed = [];
  for (const dir of real) {
    const webms = webmsOf(dir);
    if (!webms.length) stdout(`qa-mp4: no .webm in ${path.basename(dir)}`);
    for (const { name, mtimeMs } of webms) {
      const base = name.slice(0, -".webm".length);
      const mp4 = path.join(dir, `${base}.mp4`);
      const part = `${mp4}.part`;
      if (upToDate(mp4, mtimeMs)) {
        stdout(`qa-mp4: ${base}.mp4 is up to date`);
        continue;
      }
      try {
        // A stale .part (even a symlink) goes first, so ffmpeg never writes through it.
        fs.rmSync(part, { force: true });
        await run(ffmpeg.path, ffmpegArgs(path.join(dir, name), part));
        const st = fs.lstatSync(part);
        if (!st.isFile() || st.size === 0) throw new Error("empty output");
        fs.renameSync(part, mp4);
        stdout(`qa-mp4: ${base}.mp4 (${st.size} bytes)`);
      } catch {
        fs.rmSync(part, { force: true });
        failed.push(name);
      }
    }
  }
  if (failed.length) {
    stderr(`ffmpeg failed to convert ${failed.join(", ")}`);
    return 1;
  }
  return 0;
}

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The only keys the env file may supply: where the recordings are and which ffmpeg to run. Anything else in it (PATH, NODE_OPTIONS, a token) is ignored. */
export const ENV_FILE_KEYS = ["MESA_QA_RECORDINGS", "MESA_FFMPEG"];

/**
 * `env` with MESA_QA_RECORDINGS and MESA_FFMPEG added from an env file (KEY=VALUE lines); a variable already in `env` wins, even an
 * empty one. A qa agent's shell does not carry MESA_QA_RECORDINGS (it lives in <repo>/.env.local, the file scripts/serve.mjs and
 * scripts/tunnel.mjs read), but this script runs ffmpeg, so it takes only those two keys: a PATH or NODE_OPTIONS in the file never
 * reaches the process or the ffmpeg lookup. A missing or unreadable file changes nothing; no value from it is ever printed.
 */
export function withEnvFile(env, file) {
  try {
    const parsed = parseEnv(fs.readFileSync(file, "utf8"));
    const picked = {};
    for (const key of ENV_FILE_KEYS) if (Object.hasOwn(parsed, key) && !Object.hasOwn(env, key)) picked[key] = parsed[key];
    return { ...env, ...picked };
  } catch {
    return env;
  }
}

/** main() as the command line runs it: the environment completed from <repo>/.env.local (both injectable). */
export function cli(argv, { env = process.env, envFile = path.join(REPO, ".env.local"), ...deps } = {}) {
  return main(argv, { ...deps, env: withEnvFile(env, envFile) });
}

const entry = (() => {
  try {
    return process.argv[1] ? pathToFileURL(fs.realpathSync(process.argv[1])).href : "";
  } catch {
    return "";
  }
})();
if (import.meta.url === entry) process.exitCode = await cli(process.argv.slice(2));
