// t123: GET /api/tickets/:id/qa/:run/:file streams a run's recording (Range included) and POST .../reveal shows it in
// Finder. Both answer only to a request from this Mac.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const revealFile = vi.fn();
const spies = vi.hoisted(() => ({ createReadStream: vi.fn(), readFileSync: vi.fn(), readFile: vi.fn(), openSync: vi.fn(), realOpenSync: undefined as unknown as typeof import("node:fs").openSync, realCreateReadStream: undefined as unknown as typeof import("node:fs").createReadStream }));
// The route and the scan use node:fs through both the default and the named export: wrap them so a test sees what is read.
vi.mock("node:fs", async (orig) => {
  const actual = await orig<typeof import("node:fs")>();
  spies.realCreateReadStream = actual.createReadStream;
  spies.createReadStream.mockImplementation(actual.createReadStream);
  spies.readFileSync.mockImplementation(actual.readFileSync);
  spies.realOpenSync = actual.openSync;
  spies.openSync.mockImplementation(actual.openSync);
  const wrapped = { ...actual, createReadStream: spies.createReadStream, readFileSync: spies.readFileSync, openSync: spies.openSync };
  return { ...wrapped, default: wrapped };
});
vi.mock("@/lib/repo/reveal-file", async (orig) => ({ ...(await orig<typeof import("@/lib/repo/reveal-file")>()), revealFile: (p: string) => revealFile(p) }));

import { GET } from "@/app/api/tickets/[id]/qa/[run]/[file]/route";
import { POST as REVEAL } from "@/app/api/tickets/[id]/qa/[run]/reveal/route";
import { openDb } from "@/lib/db/sqlite";
import { createRepos, type Repos } from "@/lib/repo";

const g = globalThis as unknown as { __mesaRepos?: Repos };
const RUN = "20261214-1009-b61d37c-full";
const GONE = "Esta grabación ya no está en el Mac (se borran a los 7 días).";
const CSP = "default-src 'none'; media-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; sandbox allow-scripts";
const LOCAL = { host: "localhost:8790" };

let r: Repos;
let root: string;
let outside: string;
let ref: string;
let id: string;
let runDir: string;

beforeEach(() => {
  r = createRepos(openDb(":memory:"));
  g.__mesaRepos = r;
  r.sessions.touch({ id: "lead" });
  const t = r.tickets.create({ direction: "andres_asks", title: "QA videos", body: "x", ownerSession: "lead" });
  ref = t.ref;
  id = t.id;
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mesa-qa-route-")));
  outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mesa-qa-route-out-")));
  runDir = path.join(root, ref, RUN);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, "walk.webm"), "0123456789");
  fs.writeFileSync(path.join(runDir, "index.html"), '<html><video src="walk.webm"></video></html>');
  fs.writeFileSync(path.join(runDir, "scenarios.json"), "[]");
  fs.writeFileSync(path.join(runDir, ".last-run.json"), "{}");
  vi.stubEnv("MESA_QA_RECORDINGS", root);
  revealFile.mockReset();
});
afterEach(() => {
  spies.openSync.mockImplementation(spies.realOpenSync);
  spies.createReadStream.mockImplementation(spies.realCreateReadStream);
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

const get = (idOrRef: string, run: string, file: string, headers: Record<string, string> = {}, query = "") =>
  GET(new Request(`http://localhost:8790/api/tickets/${idOrRef}/qa/${run}/${file}${query}`, { headers: { ...LOCAL, ...headers } }), { params: Promise.resolve({ id: idOrRef, run, file }) });
/** A request as the tunnel delivers it: not from this Mac. The proxy (src/lib/access.ts) already checked both keys. */
const TUNNEL = { host: "mesa.example.com", "cf-access-jwt-assertion": "x", "cf-connecting-ip": "203.0.113.9" };
const reveal = (idOrRef: string, run: string, headers: Record<string, string> = LOCAL) =>
  REVEAL(new Request(`http://localhost:8790/api/tickets/${idOrRef}/qa/${run}/reveal`, { method: "POST", headers }), { params: Promise.resolve({ id: idOrRef, run }) });
const text = async (res: Response) => Buffer.from(await res.arrayBuffer()).toString();

describe("GET /api/tickets/:id/qa/:run/:file", () => {
  it("serves the whole video with its type, size and the safe headers", async () => {
    const res = await get(ref, RUN, "walk.webm");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("video/webm");
    expect(res.headers.get("content-length")).toBe("10");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-disposition")).toMatch(/^inline/);
    expect(await text(res)).toBe("0123456789");
  });

  it("finds the ticket by id or by ref, and an unknown ticket is a 404", async () => {
    expect((await get(id, RUN, "walk.webm")).status).toBe(200);
    expect((await get(ref, RUN, "walk.webm")).status).toBe(200);
    expect((await get("t999", RUN, "walk.webm")).status).toBe(404);
  });

  it("index.html is served as html with the CSP that lets its video play and nothing call Mesa (sandboxed: no same-origin access to Mesa)", async () => {
    const res = await get(ref, RUN, "index.html");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toBe(CSP);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await text(res)).toContain('<video src="walk.webm">');
  });

  it("scenarios.json is application/json and the video carries no CSP", async () => {
    const j = await get(ref, RUN, "scenarios.json");
    expect(j.headers.get("content-type")).toBe("application/json");
    expect((await get(ref, RUN, "walk.webm")).headers.get("content-security-policy")).toBeNull();
  });

  it("bytes=a-b answers 206 with content-range and the exact length", async () => {
    const res = await get(ref, RUN, "walk.webm", { range: "bytes=2-5" });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(res.headers.get("content-length")).toBe("4");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(await text(res)).toBe("2345");
  });

  it("bytes=a- and bytes=-n answer 206 to the end of the file", async () => {
    const open = await get(ref, RUN, "walk.webm", { range: "bytes=7-" });
    expect(open.status).toBe(206);
    expect(open.headers.get("content-range")).toBe("bytes 7-9/10");
    expect(open.headers.get("content-length")).toBe("3");
    expect(await text(open)).toBe("789");
    const last = await get(ref, RUN, "walk.webm", { range: "bytes=-3" });
    expect(last.headers.get("content-range")).toBe("bytes 7-9/10");
    expect(await text(last)).toBe("789");
    const clamped = await get(ref, RUN, "walk.webm", { range: "bytes=0-999" });
    expect(clamped.headers.get("content-range")).toBe("bytes 0-9/10");
    expect(clamped.headers.get("content-length")).toBe("10");
  });

  it("a range past the end is 416 with content-range bytes */size", async () => {
    for (const range of ["bytes=10-", "bytes=50-60", "bytes=-0"]) {
      const res = await get(ref, RUN, "walk.webm", { range });
      expect(res.status, range).toBe(416);
      expect(res.headers.get("content-range"), range).toBe("bytes */10");
    }
  });

  it("a malformed or multiple range is ignored: 200 with the whole file", async () => {
    for (const range of ["bytes=0-1,3-4", "items=0-1", "bytes=a-b"]) {
      const res = await get(ref, RUN, "walk.webm", { range });
      expect(res.status, range).toBe(200);
      expect(await text(res), range).toBe("0123456789");
    }
  });

  it("every html response carries the CSP, whatever its name, and a name whose case differs from the file on disk is refused", async () => {
    fs.writeFileSync(path.join(runDir, "other.html"), "<html>other</html>");
    const other = await get(ref, RUN, "other.html");
    expect(other.status).toBe(200);
    expect(other.headers.get("content-security-policy")).toBe(CSP);
    // APFS is case-insensitive: Index.html would open index.html, so only the exact on-disk name is served
    for (const file of ["Index.html", "INDEX.HTML", "Other.html", "Walk.webm"]) {
      const res = await get(ref, RUN, file);
      expect(res.status, file).toBe(404);
      expect(await text(res), file).toBe(GONE);
    }
  });

  it("streams: a range opens the file once and reads only that range from that descriptor with createReadStream, never the whole file into memory", async () => {
    const big = Buffer.alloc(3 * 1024 * 1024, 7);
    big.write("HEAD", 0);
    big.write("MID!", 2_000_000);
    const bigPath = path.join(runDir, "big.webm");
    fs.writeFileSync(bigPath, big);
    spies.createReadStream.mockClear();
    spies.readFileSync.mockClear();
    spies.openSync.mockClear();
    const opensOfBig = () => spies.openSync.mock.results.filter((_, i) => String(spies.openSync.mock.calls[i]![0]) === bigPath);
    const res = await get(ref, RUN, "big.webm", { range: "bytes=2000000-2000003" });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-length")).toBe("4");
    expect(opensOfBig()).toHaveLength(1);
    expect(spies.createReadStream).toHaveBeenCalledTimes(1);
    expect(spies.createReadStream.mock.calls[0]![1]).toEqual({ fd: opensOfBig()[0]!.value, start: 2_000_000, end: 2_000_003 });
    expect(await text(res)).toBe("MID!");
    const full = await get(ref, RUN, "big.webm");
    expect(full.headers.get("content-length")).toBe(String(big.length));
    expect((await full.arrayBuffer()).byteLength).toBe(big.length);
    expect(opensOfBig()).toHaveLength(2);
    expect(spies.createReadStream).toHaveBeenLastCalledWith(expect.anything(), { fd: opensOfBig()[1]!.value, start: 0, end: big.length - 1 });
    // the only whole-file read is of the small json the scan parses, never of the video
    expect(spies.readFileSync.mock.calls.some((c) => String(c[0]).endsWith(".webm"))).toBe(false);
  });

  it("a file or a run that is gone answers 404 text/plain in Spanish", async () => {
    for (const [run, file] of [[RUN, "gone.webm"], ["20261214-1010-b61d37c-gone", "walk.webm"]] as const) {
      const res = await get(ref, run, file);
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
      expect(await text(res)).toBe(GONE);
    }
  });

  it("without MESA_QA_RECORDINGS (or a missing folder) it is the same 404, never an error", async () => {
    vi.stubEnv("MESA_QA_RECORDINGS", "");
    expect((await get(ref, RUN, "walk.webm")).status).toBe(404);
    vi.stubEnv("MESA_QA_RECORDINGS", path.join(root, "nope"));
    expect((await get(ref, RUN, "walk.webm")).status).toBe(404);
  });

  it("refuses names that are not a run or a plain file in it: hidden, a path, a parent, another extension, a folder", async () => {
    fs.mkdirSync(path.join(runDir, "dir.webm"));
    fs.writeFileSync(path.join(runDir, "notes.txt"), "x");
    for (const file of [".last-run.json", "..", "../walk.webm", "%2e%2e%2fwalk.webm", "a/walk.webm", "notes.txt", "dir.webm", "walk.webm%00.html"]) {
      const res = await get(ref, RUN, file);
      expect(res.status, file).toBe(404);
      expect(await text(res), file).toBe(GONE);
    }
    for (const run of ["..", "latest", `${RUN}/..`]) expect((await get(ref, run, "walk.webm")).status, run).toBe(404);
  });

  it("a symlink that leaves the run folder is not served", async () => {
    fs.writeFileSync(path.join(outside, "secret.webm"), "secret");
    fs.symlinkSync(path.join(outside, "secret.webm"), path.join(runDir, "leak.webm"));
    expect((await get(ref, RUN, "leak.webm")).status).toBe(404);
    fs.symlinkSync(outside, path.join(root, ref, "20261214-1200-2222222"));
    fs.writeFileSync(path.join(outside, "walk.webm"), "secret");
    expect((await get(ref, "20261214-1200-2222222", "walk.webm")).status).toBe(404);
  });

  it("a recording of another ticket is not reachable through this one", async () => {
    const other = r.tickets.create({ direction: "andres_asks", title: "Other", body: "x", ownerSession: "lead" });
    const res = await get(other.ref, RUN, "walk.webm");
    expect(res.status).toBe(404);
    expect(await text(res)).toBe(GONE);
  });

  it("refuses anything that does not come from this Mac: no Host, a tunnel's headers, a forwarded address", async () => {
    const forged: Record<string, string>[] = [{ host: "mesa.example.com" }, { "cf-connecting-ip": "203.0.113.9" }, { "x-forwarded-for": "203.0.113.9" }, { "cf-access-jwt-assertion": "x" }];
    for (const headers of forged) {
      const res = await get(ref, RUN, "index.html", headers);
      expect(res.status, JSON.stringify(headers)).toBe(403);
    }
    const noHost = await GET(new Request("http://x/api/tickets/a/qa/b/c"), { params: Promise.resolve({ id: ref, run: RUN, file: "index.html" }) });
    expect(noHost.status).toBe(403);
  });
});

describe("GET /api/tickets/:id/qa/:run/:file for the mp4 and the download (t124)", () => {
  beforeEach(() => {
    fs.writeFileSync(path.join(runDir, "walk.mp4"), "abcdefghij");
  });

  it("serves the .mp4 as video/mp4 with the same safe headers and no CSP", async () => {
    const res = await get(ref, RUN, "walk.mp4");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(res.headers.get("content-length")).toBe("10");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-disposition")).toMatch(/^inline/);
    expect(res.headers.get("content-security-policy")).toBeNull();
    expect(await text(res)).toBe("abcdefghij");
  });

  it("streams the .mp4 by Range: 206 with content-range, and 416 past the end", async () => {
    const part = await get(ref, RUN, "walk.mp4", { range: "bytes=2-5" });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(part.headers.get("content-type")).toBe("video/mp4");
    expect(await text(part)).toBe("cdef");
    const past = await get(ref, RUN, "walk.mp4", { range: "bytes=10-" });
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe("bytes */10");
  });

  it("?download=1 on a video sets content-disposition attachment named <ref>-<run>.<ext>", async () => {
    const mp4 = await get(ref, RUN, "walk.mp4", {}, "?download=1");
    expect(mp4.status).toBe(200);
    expect(mp4.headers.get("content-disposition")).toBe(`attachment; filename="${ref}-${RUN}.mp4"`);
    expect(mp4.headers.get("content-type")).toBe("video/mp4");
    expect(mp4.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await text(mp4)).toBe("abcdefghij");
    const webm = await get(ref, RUN, "walk.webm", {}, "?download=1");
    expect(webm.headers.get("content-disposition")).toBe(`attachment; filename="${ref}-${RUN}.webm"`);
    // a download keeps Range, so a resumed download works
    const part = await get(ref, RUN, "walk.mp4", { range: "bytes=0-3" }, "?download=1");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-disposition")).toMatch(/^attachment/);
  });

  it("?download=1 is honoured for videos only: html and json stay inline, and any other value stays inline", async () => {
    for (const file of ["index.html", "scenarios.json"]) {
      const res = await get(ref, RUN, file, {}, "?download=1");
      expect(res.headers.get("content-disposition"), file).toBe(`inline; filename="${file}"`);
    }
    expect((await get(ref, RUN, "index.html", {}, "?download=1")).headers.get("content-security-policy")).toBe(CSP);
    for (const query of ["", "?download=0", "?download=true", "?download=", "?download=1x"]) {
      const res = await get(ref, RUN, "walk.mp4", {}, query);
      expect(res.headers.get("content-disposition"), query).toBe('inline; filename="walk.mp4"');
    }
  });

  it("the mp4 follows the same exact-name rule: a .part, an upper case name, a symlink out and a gone file are the same 404", async () => {
    fs.writeFileSync(path.join(runDir, "walk.mp4.part"), "half");
    fs.writeFileSync(path.join(outside, "secret.mp4"), "secret");
    fs.symlinkSync(path.join(outside, "secret.mp4"), path.join(runDir, "leak.mp4"));
    expect((await get(ref, RUN, "walk.mp4")).status).toBe(200);
    for (const file of ["walk.mp4.part", "Walk.mp4", "WALK.MP4", "leak.mp4", "gone.mp4"]) {
      const res = await get(ref, RUN, file);
      expect(res.status, file).toBe(404);
      expect(await text(res), file).toBe(GONE);
    }
  });

  it("a symlink inside the run folder is a 404 on the Mac and through the tunnel, never index.html served as video/mp4", async () => {
    fs.symlinkSync("index.html", path.join(runDir, "alias.mp4"));
    fs.symlinkSync("index.html", path.join(runDir, "alias.webm"));
    fs.symlinkSync("walk.mp4", path.join(runDir, "copy.mp4"));
    fs.symlinkSync("walk.webm", path.join(runDir, "copy.webm"));
    for (const headers of [{}, TUNNEL]) {
      for (const file of ["alias.mp4", "alias.webm", "copy.mp4", "copy.webm"]) {
        const res = await get(ref, RUN, file, headers);
        expect(res.status, file).toBe(404);
        expect(await text(res), file).toBe(GONE);
      }
    }
    expect((await get(ref, RUN, "walk.mp4", TUNNEL)).status).toBe(200);
  });

  it("the file route answers GET only: nothing else is exported, so a write or a delete is a 405", async () => {
    const mod = (await import("@/app/api/tickets/[id]/qa/[run]/[file]/route")) as Record<string, unknown>;
    expect(Object.keys(mod).filter((k) => /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(k))).toEqual(["GET"]);
  });

  it("through the tunnel the route serves a .mp4 and a .webm (the proxy already checked both keys)", async () => {
    for (const file of ["walk.mp4", "walk.webm"]) {
      const res = await get(ref, RUN, file, TUNNEL);
      expect(res.status, file).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
    const part = await get(ref, RUN, "walk.mp4", TUNNEL, "?download=1");
    expect(part.headers.get("content-disposition")).toBe(`attachment; filename="${ref}-${RUN}.mp4"`);
    const range = await get(ref, RUN, "walk.mp4", { ...TUNNEL, range: "bytes=2-5" });
    expect(range.status).toBe(206);
  });

  it("through the tunnel anything else is 403 local_only, decided on the decoded name, before the file is looked up", async () => {
    fs.writeFileSync(path.join(runDir, "other.html"), "<html>other</html>");
    // the decoded name is what the route gets as the [file] param: "index%2Ehtml" arrives here as "index.html"
    for (const file of ["index.html", "Index.html", "other.html", "scenarios.json", ".last-run.json", "walk.mp4.part", "walk.MP4", "notes.txt", "gone.html", "..", "a/walk.mp4"]) {
      const res = await get(ref, RUN, file, TUNNEL);
      expect(res.status, file).toBe(403);
      expect(((await res.json()) as { error: { code: string } }).error.code, file).toBe("local_only");
    }
    // a video that is gone is a 404 like on the Mac, not a 403 (it is a video name)
    expect((await get(ref, RUN, "gone.mp4", TUNNEL)).status).toBe(404);
  });
});

// t126: the file is opened once (O_NOFOLLOW | O_NONBLOCK), checked on the descriptor, and streamed from it. A hook runs just before or
// just after that open (or, in the old path-based route, just before createReadStream) to play the race of a local writer.
describe("GET /api/tickets/:id/qa/:run/:file opens once and checks the descriptor (t126)", () => {
  const SECRET = "secret-bytes";
  /** The descriptors the route opened under the run folder, with the inode each one pointed at. */
  let opened: Map<number, { dev: number; ino: number }>;
  const once = (fn?: () => void) => {
    let done = false;
    return () => {
      if (fn && !done) {
        done = true;
        fn();
      }
    };
  };
  const install = ({ before, after }: { before?: () => void; after?: () => void } = {}) => {
    const b = once(before);
    const a = once(after);
    spies.openSync.mockImplementation(((p: fs.PathLike, ...rest: unknown[]) => {
      const mine = String(p).startsWith(runDir);
      if (mine) b();
      const fd = (spies.realOpenSync as unknown as (...x: unknown[]) => number)(p, ...rest);
      if (mine) {
        const st = fs.fstatSync(fd);
        opened.set(fd, { dev: st.dev, ino: st.ino });
        a();
      }
      return fd;
    }) as never);
    // the old route never opens: it hands the path to createReadStream, so the same swap is played there
    spies.createReadStream.mockImplementation(((...args: unknown[]) => {
      b();
      return (spies.realCreateReadStream as unknown as (...x: unknown[]) => unknown)(...args);
    }) as never);
  };
  const isOpen = (fd: number) => {
    try {
      const st = fs.fstatSync(fd);
      return st.dev === opened.get(fd)!.dev && st.ino === opened.get(fd)!.ino;
    } catch {
      return false;
    }
  };
  /** Every descriptor the route opened is closed (a stream closes its own when it ends or is cancelled, so this waits a moment). */
  const allClosed = () => vi.waitFor(() => expect([...opened.keys()].filter(isOpen)).toEqual([]));
  const unblock = (p: string) => {
    // a reader that opened a FIFO without O_NONBLOCK waits for a writer: give it one so the test run can finish
    try {
      fs.closeSync((spies.realOpenSync as unknown as (...x: unknown[]) => number)(p, fs.constants.O_RDWR | fs.constants.O_NONBLOCK));
    } catch {}
  };
  const swapToSymlink = (name: string, target: string) => () => {
    fs.rmSync(path.join(runDir, name));
    fs.symlinkSync(target, path.join(runDir, name));
  };

  beforeEach(() => {
    opened = new Map();
    fs.writeFileSync(path.join(runDir, "walk.mp4"), "abcdefghij");
    fs.writeFileSync(path.join(outside, "secret.mp4"), SECRET);
    install();
  });

  it("a FIFO named like a video is a 404 on the Mac and through the tunnel, promptly: the open never waits for a writer", async () => {
    execFileSync("mkfifo", [path.join(runDir, "pipe.mp4")]);
    for (const headers of [{}, TUNNEL]) {
      const res = await get(ref, RUN, "pipe.mp4", headers);
      expect(res.status).toBe(404);
      expect(await text(res)).toBe(GONE);
    }
    await allClosed();
  });

  it("a hard link to a file of the run or to one outside it is a 404 on the Mac and through the tunnel, and both names of a pair are refused", async () => {
    fs.linkSync(path.join(runDir, "index.html"), path.join(runDir, "hard.mp4"));
    fs.linkSync(path.join(outside, "secret.mp4"), path.join(runDir, "leak.mp4"));
    for (const headers of [{}, TUNNEL]) {
      for (const file of ["hard.mp4", "leak.mp4"]) {
        const res = await get(ref, RUN, file, headers);
        expect(res.status, file).toBe(404);
        expect(await text(res), file).toBe(GONE);
      }
    }
    const both = await get(ref, RUN, "index.html");
    expect(both.status).toBe(404);
    expect(await text(both)).toBe(GONE);
    // the file was opened to be checked, and every refusal closed its descriptor
    expect(opened.size).toBeGreaterThan(0);
    await allClosed();
  });

  it("a symlink swapped in after the name check is not followed: 404, never the target's bytes", async () => {
    let i = 0;
    for (const target of [path.join(runDir, "index.html"), path.join(outside, "secret.mp4")]) {
      const name = `swap${i++}.mp4`;
      fs.writeFileSync(path.join(runDir, name), "abcdefghij");
      install({ before: swapToSymlink(name, target) });
      const res = await get(ref, RUN, name);
      expect(res.status, target).toBe(404);
      const body = await text(res);
      expect(body, target).toBe(GONE);
      expect(body).not.toContain(SECRET);
    }
    await allClosed();
  });

  it("a FIFO swapped in after the name check answers 404 promptly instead of hanging the request", async () => {
    const fifo = path.join(runDir, "swapfifo.mp4");
    fs.writeFileSync(fifo, "abcdefghij");
    install({
      before: () => {
        fs.rmSync(fifo);
        execFileSync("mkfifo", [fifo]);
      },
    });
    try {
      const res = await get(ref, RUN, "swapfifo.mp4");
      expect(res.status).toBe(404);
      expect(await text(res)).toBe(GONE);
    } finally {
      unblock(fifo);
    }
    await allClosed();
  });

  it("a name that points at another inode after the open (dev/ino mismatch) is a 404 and the descriptor is closed", async () => {
    install({
      after: () => {
        fs.rmSync(path.join(runDir, "walk.mp4"));
        fs.writeFileSync(path.join(runDir, "walk.mp4"), "other-bytes");
      },
    });
    const res = await get(ref, RUN, "walk.mp4");
    expect(res.status).toBe(404);
    expect(await text(res)).toBe(GONE);
    expect(opened.size).toBe(1);
    await allClosed();
  });

  it("a hard link made after the open (nlink 2 on the descriptor) is a 404 and the descriptor is closed", async () => {
    install({ after: () => fs.linkSync(path.join(runDir, "walk.mp4"), path.join(runDir, "late.mp4")) });
    const res = await get(ref, RUN, "walk.mp4");
    expect(res.status).toBe(404);
    expect(opened.size).toBe(1);
    await allClosed();
  });

  it("a run folder swapped for a symlink after the open is a 404 and the descriptor is closed", async () => {
    const elsewhere = path.join(outside, "moved");
    fs.mkdirSync(elsewhere);
    fs.writeFileSync(path.join(elsewhere, "walk.mp4"), SECRET);
    install({
      after: () => {
        fs.renameSync(runDir, `${runDir}-old`);
        fs.symlinkSync(elsewhere, runDir);
      },
    });
    const res = await get(ref, RUN, "walk.mp4");
    expect(res.status).toBe(404);
    expect(await text(res)).toBe(GONE);
    expect(opened.size).toBe(1);
    await allClosed();
  });

  it("a 416 closes the descriptor it opened", async () => {
    const res = await get(ref, RUN, "walk.mp4", { range: "bytes=10-" });
    expect(res.status).toBe(416);
    expect(opened.size).toBe(1);
    await allClosed();
  });

  it("a zero-byte file is a 200 with no body and its descriptor is closed", async () => {
    fs.writeFileSync(path.join(runDir, "empty.mp4"), "");
    const res = await get(ref, RUN, "empty.mp4");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe("0");
    expect(res.body).toBeNull();
    expect(opened.size).toBe(1);
    await allClosed();
  });

  it("the descriptor is closed when the stream ends", async () => {
    const res = await get(ref, RUN, "walk.mp4");
    expect(await text(res)).toBe("abcdefghij");
    expect(opened.size).toBe(1);
    await allClosed();
  });

  it("a HEAD request answers the headers with no body and closes its descriptor, with or without a Range, on the Mac and through the tunnel", async () => {
    // Next answers HEAD by calling GET and throwing the body away without cancelling it: the route must not open a stream for it
    fs.writeFileSync(path.join(runDir, "big.mp4"), Buffer.alloc(128 * 1024, 7));
    spies.openSync.mockClear();
    const head = (headers: Record<string, string>) =>
      GET(new Request(`http://localhost:8790/api/tickets/${ref}/qa/${RUN}/big.mp4`, { method: "HEAD", headers: { ...LOCAL, ...headers } }), { params: Promise.resolve({ id: ref, run: RUN, file: "big.mp4" }) });
    for (const extra of [{}, TUNNEL]) {
      const whole = await head(extra);
      expect(whole.status).toBe(200);
      expect(whole.headers.get("content-length")).toBe(String(128 * 1024));
      expect(whole.headers.get("content-type")).toBe("video/mp4");
      expect(whole.headers.get("accept-ranges")).toBe("bytes");
      expect(whole.headers.get("cache-control")).toBe("private, no-store");
      expect(whole.headers.get("x-content-type-options")).toBe("nosniff");
      expect(whole.body).toBeNull();
      const part = await head({ ...extra, range: "bytes=10-19" });
      expect(part.status).toBe(206);
      expect(part.headers.get("content-length")).toBe("10");
      expect(part.headers.get("content-range")).toBe(`bytes 10-19/${128 * 1024}`);
      expect(part.body).toBeNull();
    }
    // each request opened the file once (a closed descriptor's number is reused, so count the opens, not the numbers)
    expect(spies.openSync.mock.calls.filter((c) => String(c[0]).startsWith(runDir))).toHaveLength(4);
    await allClosed();
  });

  it("the descriptor is closed when the response body is cancelled mid-stream", async () => {
    fs.writeFileSync(path.join(runDir, "big.mp4"), Buffer.alloc(3 * 1024 * 1024, 7));
    const res = await get(ref, RUN, "big.mp4");
    const reader = res.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    reader.releaseLock();
    await res.body!.cancel();
    expect(opened.size).toBe(1);
    await allClosed();
  });
});

describe("POST /api/tickets/:id/qa/:run/reveal", () => {
  it("selects the run's video in Finder", async () => {
    const res = await reveal(ref, RUN);
    expect(res.status).toBe(200);
    expect(revealFile).toHaveBeenCalledOnce();
    expect(revealFile).toHaveBeenCalledWith(path.join(runDir, "walk.webm"));
  });

  it("opens the run folder when the run has no video", async () => {
    const old = "20261214-1003-c8d1483-full";
    fs.mkdirSync(path.join(root, ref, old, "trace"), { recursive: true });
    expect((await reveal(id, old)).status).toBe(200);
    expect(revealFile).toHaveBeenCalledWith(path.join(root, ref, old));
  });

  it("refuses anything that does not come from this Mac, and launches nothing", async () => {
    for (const headers of [{} as Record<string, string>, { host: "mesa.example.com" }, { ...LOCAL, "cf-connecting-ip": "203.0.113.9" }, { ...LOCAL, "x-forwarded-for": "203.0.113.9" }, { ...LOCAL, "cf-access-jwt-assertion": "x" }]) {
      const res = await reveal(ref, RUN, headers);
      expect(res.status, JSON.stringify(headers)).toBe(403);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("local_only");
    }
    expect(revealFile).not.toHaveBeenCalled();
  });

  it("takes no path from the request: a run that is gone or is not a run name is a 404, an unknown ticket too", async () => {
    for (const run of ["20261214-1010-b61d37c-gone", "..", "../..", "latest", `${RUN}/..`]) expect((await reveal(ref, run)).status, run).toBe(404);
    expect((await reveal("t999", RUN)).status).toBe(404);
    expect(revealFile).not.toHaveBeenCalled();
  });

  it("a run folder that is a symlink out of the ticket folder is not revealed", async () => {
    fs.symlinkSync(outside, path.join(root, ref, "20261214-1200-3333333"));
    expect((await reveal(ref, "20261214-1200-3333333")).status).toBe(404);
    expect(revealFile).not.toHaveBeenCalled();
  });

  it("without MESA_QA_RECORDINGS it is a 404", async () => {
    vi.stubEnv("MESA_QA_RECORDINGS", "");
    expect((await reveal(ref, RUN)).status).toBe(404);
    expect(revealFile).not.toHaveBeenCalled();
  });
});
