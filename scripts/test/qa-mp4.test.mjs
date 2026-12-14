// t124: scripts/qa-mp4.mjs makes the .mp4 copy of a QA run's .webm. The tests use a stub ffmpeg (MESA_FFMPEG), never the
// one installed on the machine, except the last one, which skips itself when there is none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cli, ffmpegArgs, resolveFfmpeg, withEnvFile } from "../qa-mp4.mjs";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "qa-mp4.mjs");
const RUN = "20261214-1009-b61d37c-full";
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), p)));

// ---------- the ffmpeg lookup (D7): injected existence checks, no disk ----------

const existsIn = (...paths) => (p) => paths.includes(p);

test("MESA_FFMPEG wins when it exists", () => {
  const env = { MESA_FFMPEG: "/opt/custom/ffmpeg", PATH: "/usr/bin" };
  const got = resolveFfmpeg({ env, exists: existsIn("/opt/custom/ffmpeg", "/opt/homebrew/bin/ffmpeg") });
  assert.deepEqual(got, { path: "/opt/custom/ffmpeg" });
});

test("MESA_FFMPEG set to a path that is not there is an error, never a fallback to another ffmpeg", () => {
  const env = { MESA_FFMPEG: "/opt/custom/ffmpeg", PATH: "/usr/bin" };
  const got = resolveFfmpeg({ env, exists: existsIn("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg") });
  assert.equal(got.path, undefined);
  assert.match(got.error, /ffmpeg not found/);
});

test("an empty MESA_FFMPEG counts as unset", () => {
  const got = resolveFfmpeg({ env: { MESA_FFMPEG: "  ", PATH: "" }, exists: existsIn("/opt/homebrew/bin/ffmpeg") });
  assert.deepEqual(got, { path: "/opt/homebrew/bin/ffmpeg" });
});

test("without MESA_FFMPEG the order is /opt/homebrew/bin, /usr/local/bin, then PATH", () => {
  const env = { PATH: "/a:/b" };
  const all = existsIn("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/a/ffmpeg", "/b/ffmpeg");
  assert.deepEqual(resolveFfmpeg({ env, exists: all }), { path: "/opt/homebrew/bin/ffmpeg" });
  assert.deepEqual(resolveFfmpeg({ env, exists: existsIn("/usr/local/bin/ffmpeg", "/a/ffmpeg") }), { path: "/usr/local/bin/ffmpeg" });
  assert.deepEqual(resolveFfmpeg({ env, exists: existsIn("/a/ffmpeg", "/b/ffmpeg") }), { path: "/a/ffmpeg" });
  assert.deepEqual(resolveFfmpeg({ env, exists: existsIn("/b/ffmpeg") }), { path: "/b/ffmpeg" });
});

test("no ffmpeg anywhere: the message names MESA_FFMPEG", () => {
  const got = resolveFfmpeg({ env: { PATH: "/a:/b" }, exists: () => false });
  assert.deepEqual(got, { error: "ffmpeg not found (set MESA_FFMPEG)" });
});

test("the ffmpeg arguments are the approved ones, the output a .part file", () => {
  assert.deepEqual(ffmpegArgs("/r/walk.webm", "/r/walk.mp4.part"), [
    "-hide_banner", "-loglevel", "error", "-y",
    "-i", "/r/walk.webm",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
    "-movflags", "+faststart", "-an", "-f", "mp4", "/r/walk.mp4.part",
  ]);
});

// ---------- the script itself, with a stub ffmpeg ----------

/** A recordings root with one ticket's run folder holding walk.webm, a stub ffmpeg and the log the stub writes its arguments to. */
function setup({ stub = "ok" } = {}) {
  const root = tmp("mesa-qa-mp4-root-");
  const runDir = join(root, "t124", RUN);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "walk.webm"), "webm-bytes");
  const bin = tmp("mesa-qa-mp4-bin-");
  const log = join(bin, "args.log");
  const ffmpeg = join(bin, "ffmpeg");
  const body =
    stub === "ok"
      ? 'printf "%s\\n" "$@" > "$STUB_LOG"\nfor last; do :; done\nprintf "mp4-bytes" > "$last"\n'
      : 'printf "%s\\n" "$@" > "$STUB_LOG"\nfor last; do :; done\nprintf "partial" > "$last"\necho "boom /secret/path" >&2\nexit 1\n';
  writeFileSync(ffmpeg, `#!/bin/sh\n${body}`);
  chmodSync(ffmpeg, 0o755);
  const run = (dirs, extraEnv = {}) =>
    spawnSync(process.execPath, [SCRIPT, ...dirs], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, MESA_QA_RECORDINGS: root, MESA_FFMPEG: ffmpeg, STUB_LOG: log, ...extraEnv },
    });
  const cleanup = () => {
    rmSync(root, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  };
  return { root, runDir, bin, log, ffmpeg, run, cleanup };
}

test("converts each top-level .webm of the run to <base>.mp4 through the stub, with the approved arguments", () => {
  const s = setup();
  try {
    writeFileSync(join(s.runDir, "second.webm"), "x");
    const res = s.run([s.runDir]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(readFileSync(join(s.runDir, "walk.mp4"), "utf8"), "mp4-bytes");
    assert.ok(existsSync(join(s.runDir, "second.mp4")));
    assert.deepEqual(readdirSync(s.runDir).filter((n) => n.endsWith(".part")), []);
    // the log holds the arguments of the last call, in name order: walk.webm after second.webm
    assert.deepEqual(readFileSync(s.log, "utf8").trim().split("\n"), ffmpegArgs(join(s.runDir, "walk.webm"), join(s.runDir, "walk.mp4.part")));
  } finally {
    s.cleanup();
  }
});

test("an .mp4 newer than its .webm is skipped, an older one is made again", () => {
  const s = setup();
  try {
    const webm = join(s.runDir, "walk.webm");
    const mp4 = join(s.runDir, "walk.mp4");
    writeFileSync(mp4, "kept");
    const now = Date.now() / 1000;
    utimesSync(webm, now - 100, now - 100);
    utimesSync(mp4, now - 50, now - 50);
    assert.equal(s.run([s.runDir]).status, 0);
    assert.equal(readFileSync(mp4, "utf8"), "kept");
    assert.equal(existsSync(s.log), false, "ffmpeg was not called");
    utimesSync(mp4, now - 200, now - 200);
    assert.equal(s.run([s.runDir]).status, 0);
    assert.equal(readFileSync(mp4, "utf8"), "mp4-bytes");
  } finally {
    s.cleanup();
  }
});

test("a failed conversion removes the .part, prints one English line and exits 1", () => {
  const s = setup({ stub: "fail" });
  try {
    const res = s.run([s.runDir]);
    assert.equal(res.status, 1);
    const lines = res.stderr.trim().split("\n");
    assert.equal(lines.length, 1);
    assert.match(lines[0], /ffmpeg failed/);
    assert.equal(res.stderr.includes("/secret/path"), false, "ffmpeg's own message is not echoed");
    assert.deepEqual(readdirSync(s.runDir).sort(), ["walk.webm"]);
  } finally {
    s.cleanup();
  }
});

test("MESA_FFMPEG pointing at nothing: exit 2, ffmpeg not found, nothing written", () => {
  const s = setup();
  try {
    const before = readdirSync(s.runDir).sort();
    const res = s.run([s.runDir], { MESA_FFMPEG: join(s.bin, "nope") });
    assert.equal(res.status, 2);
    assert.equal(res.stderr.trim(), "ffmpeg not found (set MESA_FFMPEG)");
    assert.deepEqual(readdirSync(s.runDir).sort(), before);
  } finally {
    s.cleanup();
  }
});

test("a run folder outside MESA_QA_RECORDINGS, or no root: exit 3 and nothing written, not even for the valid folder next to it", () => {
  const s = setup();
  const other = tmp("mesa-qa-mp4-other-");
  try {
    const stray = join(other, "t124", RUN);
    mkdirSync(stray, { recursive: true });
    writeFileSync(join(stray, "walk.webm"), "x");
    const res = s.run([s.runDir, stray]);
    assert.equal(res.status, 3);
    assert.equal(existsSync(join(stray, "walk.mp4")), false);
    assert.equal(existsSync(join(s.runDir, "walk.mp4")), false);
    assert.equal(s.run([s.runDir], { MESA_QA_RECORDINGS: "" }).status, 3);
    assert.equal(s.run([s.runDir], { MESA_QA_RECORDINGS: join(s.root, "nope") }).status, 3);
    assert.equal(existsSync(join(s.runDir, "walk.mp4")), false);
  } finally {
    s.cleanup();
    rmSync(other, { recursive: true, force: true });
  }
});

test("the folder must be exactly <root>/<ref>/<run>: not the root, the ticket folder, another depth, a bad name or a symlink", () => {
  const s = setup();
  const other = tmp("mesa-qa-mp4-other-");
  try {
    writeFileSync(join(other, "walk.webm"), "x");
    mkdirSync(join(s.root, "t124", "latest"));
    writeFileSync(join(s.root, "t124", "latest", "walk.webm"), "x");
    mkdirSync(join(s.root, "bad ref", RUN), { recursive: true });
    writeFileSync(join(s.root, "bad ref", RUN, "walk.webm"), "x");
    mkdirSync(join(s.runDir, "deeper"));
    writeFileSync(join(s.runDir, "deeper", "walk.webm"), "x");
    symlinkSync(other, join(s.root, "t124", "20261214-1200-1111111"));
    for (const dir of [s.root, join(s.root, "t124"), join(s.root, "t124", "latest"), join(s.root, "bad ref", RUN), join(s.runDir, "deeper"), join(s.root, "t124", "20261214-1200-1111111"), join(s.root, "nope", RUN), `${s.runDir}/..`]) {
      const res = s.run([dir]);
      assert.equal(res.status, 3, dir);
    }
    assert.equal(existsSync(join(other, "walk.mp4")), false);
    assert.equal(existsSync(join(s.runDir, "walk.mp4")), false);
  } finally {
    s.cleanup();
    rmSync(other, { recursive: true, force: true });
  }
});

test("only real top-level lowercase .webm files are converted: not a symlink, a subfolder's file, an upper case name or a .part", () => {
  const s = setup();
  const other = tmp("mesa-qa-mp4-other-");
  try {
    writeFileSync(join(other, "secret.webm"), "secret");
    symlinkSync(join(other, "secret.webm"), join(s.runDir, "link.webm"));
    mkdirSync(join(s.runDir, "sub"));
    writeFileSync(join(s.runDir, "sub", "in.webm"), "x");
    writeFileSync(join(s.runDir, "Big.WEBM"), "x");
    writeFileSync(join(s.runDir, "-flag.webm"), "x");
    const res = s.run([s.runDir]);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(readdirSync(s.runDir).filter((n) => n.endsWith(".mp4")), ["walk.mp4"]);
    assert.equal(existsSync(join(s.runDir, "sub", "in.mp4")), false);
    assert.equal(existsSync(join(other, "secret.mp4")), false);
  } finally {
    s.cleanup();
    rmSync(other, { recursive: true, force: true });
  }
});

test("a stale .mp4.part, even a symlink, is replaced and never written through", () => {
  const s = setup();
  const other = tmp("mesa-qa-mp4-other-");
  try {
    writeFileSync(join(other, "victim"), "untouched");
    symlinkSync(join(other, "victim"), join(s.runDir, "walk.mp4.part"));
    const res = s.run([s.runDir]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(readFileSync(join(other, "victim"), "utf8"), "untouched");
    assert.equal(lstatSync(join(s.runDir, "walk.mp4")).isFile(), true);
    assert.equal(existsSync(join(s.runDir, "walk.mp4.part")), false);
  } finally {
    s.cleanup();
    rmSync(other, { recursive: true, force: true });
  }
});

test("a run folder with no .webm is fine: exit 0, one line saying so, nothing written", () => {
  const s = setup();
  try {
    rmSync(join(s.runDir, "walk.webm"));
    const res = s.run([s.runDir]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /no \.webm/);
    assert.deepEqual(readdirSync(s.runDir), []);
  } finally {
    s.cleanup();
  }
});

// ---------- the CLI reads <repo>/.env.local: agent shells do not carry MESA_QA_RECORDINGS ----------

/** cli() in process with an injected env and env file, a fake ffmpeg run and captured output. */
function viaCli(s, dirs, { env, file }) {
  const calls = [];
  const out = [];
  const envFile = join(s.bin, ".env.local");
  if (file !== undefined) writeFileSync(envFile, file);
  const run = async (cmd, args) => {
    calls.push({ cmd, args });
    writeFileSync(args.at(-1), "mp4-bytes");
  };
  return cli(dirs, { env, envFile, run, stdout: (l) => out.push(l), stderr: (l) => out.push(l) }).then((code) => ({ code, calls, out }));
}

test("the CLI takes MESA_QA_RECORDINGS and MESA_FFMPEG from .env.local when the process env lacks them", async () => {
  const s = setup();
  try {
    const r = await viaCli(s, [s.runDir], { env: { PATH: "" }, file: `# comment\nMESA_QA_RECORDINGS=${s.root}\nMESA_FFMPEG="${s.ffmpeg}"\nOTHER=1\n` });
    assert.equal(r.code, 0, r.out.join("\n"));
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].cmd, s.ffmpeg);
    assert.equal(readFileSync(join(s.runDir, "walk.mp4"), "utf8"), "mp4-bytes");
  } finally {
    s.cleanup();
  }
});

test("a value already in the process env wins over .env.local, an empty one too", async () => {
  const s = setup();
  const other = tmp("mesa-qa-mp4-other-");
  try {
    const file = `MESA_QA_RECORDINGS=${s.root}\nMESA_FFMPEG=${s.ffmpeg}\n`;
    const wrongRoot = await viaCli(s, [s.runDir], { env: { MESA_QA_RECORDINGS: other }, file });
    assert.equal(wrongRoot.code, 3);
    const emptyRoot = await viaCli(s, [s.runDir], { env: { MESA_QA_RECORDINGS: "" }, file });
    assert.equal(emptyRoot.code, 3);
    const wrongFfmpeg = await viaCli(s, [s.runDir], { env: { MESA_QA_RECORDINGS: s.root, MESA_FFMPEG: join(s.bin, "nope") }, file });
    assert.equal(wrongFfmpeg.code, 2);
    assert.equal(existsSync(join(s.runDir, "walk.mp4")), false);
  } finally {
    s.cleanup();
    rmSync(other, { recursive: true, force: true });
  }
});

test("a missing or unreadable .env.local changes nothing, and no value from the file is ever printed", async () => {
  const s = setup();
  try {
    const none = await viaCli(s, [s.runDir], { env: { PATH: "" } });
    assert.equal(none.code, 3);
    const secret = "s3cret-value-123";
    const junk = await viaCli(s, [s.runDir], { env: { PATH: "" }, file: `API_TOKEN=${secret}\nMESA_QA_RECORDINGS=/nowhere/${secret}\nMESA_FFMPEG=/nowhere/${secret}\n` });
    assert.equal(junk.code, 3);
    assert.equal(junk.out.join("\n").includes(secret), false);
    const ffmpegGone = await viaCli(s, [s.runDir], { env: { PATH: "" }, file: `MESA_QA_RECORDINGS=${s.root}\nMESA_FFMPEG=/nowhere/${secret}\n` });
    assert.equal(ffmpegGone.code, 2);
    assert.equal(ffmpegGone.out.join("\n").includes(secret), false);
  } finally {
    s.cleanup();
  }
});

// ---------- t126: withEnvFile takes only MESA_QA_RECORDINGS and MESA_FFMPEG from the file ----------

test("withEnvFile adds MESA_QA_RECORDINGS and MESA_FFMPEG from the file and no other key", () => {
  const dir = tmp("mesa-qa-mp4-envfile-");
  try {
    const file = join(dir, ".env.local");
    writeFileSync(file, "MESA_QA_RECORDINGS=/from/file\nMESA_FFMPEG=/from/file/ffmpeg\nPATH=/somewhere\nNODE_OPTIONS=--require /x.js\nMESA_TOKEN=tok-123\nOTHER=1\n");
    const got = withEnvFile({ HOME: "/h" }, file);
    assert.deepEqual(got, { HOME: "/h", MESA_QA_RECORDINGS: "/from/file", MESA_FFMPEG: "/from/file/ffmpeg" });
    // a key of the process env stays as it is, and a key of the file that the env lacks does not appear
    const kept = withEnvFile({ PATH: "/usr/bin", MESA_TOKEN: "mine" }, file);
    assert.equal(kept.PATH, "/usr/bin");
    assert.equal(kept.MESA_TOKEN, "mine");
    assert.equal("NODE_OPTIONS" in kept, false);
    assert.equal("OTHER" in kept, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("withEnvFile: the process env wins for both keys, even an empty value; a missing or unreadable file returns env unchanged", () => {
  const dir = tmp("mesa-qa-mp4-envfile-");
  try {
    const file = join(dir, ".env.local");
    writeFileSync(file, "MESA_QA_RECORDINGS=/from/file\nMESA_FFMPEG=/from/file/ffmpeg\nPATH=/somewhere\n");
    assert.deepEqual(withEnvFile({ MESA_QA_RECORDINGS: "", MESA_FFMPEG: "" }, file), { MESA_QA_RECORDINGS: "", MESA_FFMPEG: "" });
    assert.deepEqual(withEnvFile({ MESA_QA_RECORDINGS: "/mine" }, file), { MESA_QA_RECORDINGS: "/mine", MESA_FFMPEG: "/from/file/ffmpeg" });
    const env = { PATH: "/usr/bin" };
    assert.equal(withEnvFile(env, join(dir, "missing")), env);
    assert.equal(withEnvFile(env, dir), env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a PATH in .env.local is never used to find ffmpeg: exit 2, not that ffmpeg", async () => {
  const s = setup();
  const fakeBin = tmp("mesa-qa-mp4-pathbin-");
  try {
    writeFileSync(join(fakeBin, "ffmpeg"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(fakeBin, "ffmpeg"), 0o755);
    const envFile = join(s.bin, ".env.local");
    writeFileSync(envFile, `PATH=${fakeBin}\n`);
    const calls = [];
    const out = [];
    // no MESA_FFMPEG, no Homebrew ffmpeg: only the file's PATH holds one
    const exists = (p) => p === join(fakeBin, "ffmpeg");
    const code = await cli([s.runDir], { env: { MESA_QA_RECORDINGS: s.root }, envFile, exists, run: async (cmd) => calls.push(cmd), stdout: (l) => out.push(l), stderr: (l) => out.push(l) });
    assert.equal(code, 2, out.join("\n"));
    assert.deepEqual(calls, []);
    assert.equal(existsSync(join(s.runDir, "walk.mp4")), false);
  } finally {
    rmSync(fakeBin, { recursive: true, force: true });
    s.cleanup();
  }
});

// ---------- the real thing, only where ffmpeg is installed ----------

const REAL = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((p) => existsSync(p));

test("with the real ffmpeg a tiny odd-sized clip becomes an even-sized, playable mp4", { skip: REAL ? false : "no ffmpeg on this machine" }, () => {
  const s = setup();
  try {
    const webm = join(s.runDir, "walk.webm");
    const made = spawnSync(REAL, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=63x47:rate=5:duration=1", "-c:v", "libvpx", "-y", webm], { encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const res = s.run([s.runDir], { MESA_FFMPEG: REAL });
    assert.equal(res.status, 0, res.stderr);
    const mp4 = readFileSync(join(s.runDir, "walk.mp4"));
    assert.equal(mp4.subarray(4, 8).toString(), "ftyp");
    const probe = join(dirname(REAL), "ffprobe");
    if (existsSync(probe)) {
      const out = spawnSync(probe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,pix_fmt", "-of", "csv=p=0", join(s.runDir, "walk.mp4")], { encoding: "utf8" });
      assert.equal(out.stdout.trim(), "h264,62,46,yuv420p");
    }
  } finally {
    s.cleanup();
  }
});
