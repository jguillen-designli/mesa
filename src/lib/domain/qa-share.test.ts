// t124: the phone's Descargar and Compartir logic: can this browser share the file, fetch it with progress, share it, and
// the two-tap state (first tap prepares, second tap shares) that keeps iOS's user activation for share().
import { describe, expect, it, vi } from "vitest";
import {
  canShareVideo,
  createShareController,
  fetchVideoFile,
  shareLabel,
  shareReducer,
  shareTapAction,
  shareToast,
  shareVideoFile,
  SHARE_TIMEOUT_MS,
  type ShareDeps,
  type ShareState,
} from "./qa-share";

const URL_ = "/api/tickets/t119/qa/20261214-1009-b61d37c-full/walk.mp4";

describe("canShareVideo", () => {
  it("is true only when navigator.canShare accepts a probe file of that type", () => {
    const canShare = vi.fn((data: ShareData) => data.files !== undefined);
    expect(canShareVideo({ canShare }, "t119-run.mp4", "video/mp4")).toBe(true);
    const files = canShare.mock.calls[0]![0].files!;
    expect(files).toHaveLength(1);
    expect(files[0]!.type).toBe("video/mp4");
    expect(files[0]!.size).toBe(0);
  });
  it("is false without navigator, without canShare, when it says no and when it throws", () => {
    expect(canShareVideo(undefined, "a.mp4", "video/mp4")).toBe(false);
    expect(canShareVideo({}, "a.mp4", "video/mp4")).toBe(false);
    expect(canShareVideo({ canShare: () => false }, "a.mp4", "video/mp4")).toBe(false);
    expect(
      canShareVideo(
        {
          canShare: () => {
            throw new TypeError("x");
          },
        },
        "a.mp4",
        "video/mp4",
      ),
    ).toBe(false);
  });
});

const streamOf = (chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(ch);
      c.close();
    },
  });

describe("fetchVideoFile", () => {
  it("reads the body in chunks, reports the percent as it goes and returns a File with the name and type", async () => {
    const chunks = [new Uint8Array(40).fill(1), new Uint8Array(40).fill(2), new Uint8Array(20).fill(3)];
    const fetchImpl = vi.fn(async (_url: string) => new Response(streamOf(chunks), { status: 200, headers: { "content-length": "100", "content-type": "video/mp4" } }));
    const seen: (number | null)[] = [];
    const file = await fetchVideoFile(URL_, "t119-run.mp4", "video/mp4", (p) => seen.push(p), fetchImpl as unknown as typeof fetch);
    expect(fetchImpl.mock.calls[0]![0]).toBe(URL_);
    expect(file.name).toBe("t119-run.mp4");
    expect(file.type).toBe("video/mp4");
    expect(file.size).toBe(100);
    expect(seen).toEqual([40, 80, 100]);
    const bytes = new Uint8Array(await file.arrayBuffer());
    expect([bytes[0], bytes[40], bytes[99]]).toEqual([1, 2, 3]);
  });
  it("without a content-length the progress is null and the file is still whole", async () => {
    const fetchImpl = async () => new Response(streamOf([new Uint8Array(5), new Uint8Array(7)]), { status: 200 });
    const seen: (number | null)[] = [];
    const file = await fetchVideoFile(URL_, "a.mp4", "video/mp4", (p) => seen.push(p), fetchImpl as unknown as typeof fetch);
    expect(file.size).toBe(12);
    expect(seen.every((p) => p === null)).toBe(true);
  });
  it("a gone file rejects with the server's own text (the same 404 as the route)", async () => {
    const gone = "Esta grabación ya no está en el Mac (se borran a los 7 días).";
    const fetchImpl = async () => new Response(gone, { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    await expect(fetchVideoFile(URL_, "a.mp4", "video/mp4", () => {}, fetchImpl as unknown as typeof fetch)).rejects.toThrow(gone);
  });
  it("a refusal or a network error rejects too", async () => {
    const refused = async () => new Response("forbidden", { status: 403 });
    await expect(fetchVideoFile(URL_, "a.mp4", "video/mp4", () => {}, refused as unknown as typeof fetch)).rejects.toThrow();
    const offline = async () => {
      throw new TypeError("Load failed");
    };
    await expect(fetchVideoFile(URL_, "a.mp4", "video/mp4", () => {}, offline as unknown as typeof fetch)).rejects.toThrow("Load failed");
  });
});

describe("shareVideoFile", () => {
  const file = new File(["x"], "t119-run.mp4", { type: "video/mp4" });
  it("calls navigator.share with the file and the title, once", async () => {
    const share = vi.fn(async () => {});
    expect(await shareVideoFile({ share }, file, "t119 · QA 14 dic · 10:09")).toBe("shared");
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ files: [file], title: "t119 · QA 14 dic · 10:09" });
  });
  it("a cancelled sheet (AbortError) is silent", async () => {
    const share = async () => {
      throw new DOMException("cancelled", "AbortError");
    };
    expect(await shareVideoFile({ share }, file, "t")).toBe("cancelled");
  });
  it("any other error is thrown for the toast", async () => {
    const share = async () => {
      throw new DOMException("not allowed", "NotAllowedError");
    };
    await expect(shareVideoFile({ share }, file, "t")).rejects.toThrow("not allowed");
    await expect(shareVideoFile({}, file, "t")).rejects.toThrow();
  });
});

describe("the two-tap state", () => {
  const idle: ShareState = { step: "idle" };
  it("the first tap prepares, a tap while preparing does nothing, the tap after that shares", () => {
    expect(shareTapAction(idle)).toBe("prepare");
    expect(shareTapAction({ step: "preparing", pct: 45 })).toBe("ignore");
    expect(shareTapAction({ step: "ready" })).toBe("share");
  });
  it("start, progress and done go idle, preparing, ready; a failure goes back to idle", () => {
    const a = shareReducer(idle, { type: "start" });
    expect(a).toEqual({ step: "preparing", pct: null });
    const b = shareReducer(a, { type: "progress", pct: 45 });
    expect(b).toEqual({ step: "preparing", pct: 45 });
    expect(shareReducer(b, { type: "done" })).toEqual({ step: "ready" });
    expect(shareReducer(b, { type: "failed" })).toEqual({ step: "idle" });
  });
  it('the button reads "Compartir", "Preparando… 45 %" while fetching, then "Listo · toca para compartir"', () => {
    expect(shareLabel(idle)).toBe("Compartir");
    expect(shareLabel({ step: "preparing", pct: 45 })).toBe("Preparando… 45 %");
    expect(shareLabel({ step: "preparing", pct: null })).toBe("Preparando…");
    expect(shareLabel({ step: "ready" })).toBe("Listo · toca para compartir");
    expect(shareLabel({ step: "ready" })).not.toBe(shareLabel(idle));
    expect(shareLabel({ step: "sharing" })).toBe("Compartiendo…");
  });
  it("a tap while a share() call is pending does nothing", () => {
    expect(shareTapAction({ step: "sharing" })).toBe("ignore");
    expect(shareReducer({ step: "preparing", pct: 100 }, { type: "sharing" })).toEqual({ step: "sharing" });
  });
});

// t127: one tap when the video loads within the tap's activation, else a visible ready state and a second tap.
const mp4 = new File(["video"], "t119-run.mp4", { type: "video/mp4" });
const TITLE = "t119 · QA 14 dic · 10:09";
const domError = (name: string, message = name) => new DOMException(message, name);

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Rig = {
  share: ReturnType<typeof vi.fn>;
  fetchFile: ReturnType<typeof vi.fn>;
  states: ShareState[];
  clock: { t: number };
  /** The activation the probe reports; a test can change it while a fetch is running. */
  active: { value: boolean | undefined };
  /** Fires every pending timer, as if its time had come. */
  fire: () => void;
  timers: Set<() => void>;
  deps: ShareDeps;
};
/** A controller's injected world: a share() that resolves, a fetch that returns the file, a clock, an activation probe. */
function rig(o: { share?: (data: ShareData) => Promise<void>; fetchFile?: (p: (pct: number | null) => void, signal: AbortSignal) => Promise<File>; activation?: () => boolean | undefined; fetchMs?: number } = {}): Rig {
  const clock = { t: 1000 };
  const share = vi.fn(o.share ?? (async () => {}));
  const fetchFile = vi.fn(
    o.fetchFile ??
      (async () => {
        clock.t += o.fetchMs ?? 300;
        return mp4;
      }),
  );
  const states: ShareState[] = [];
  const active: { value: boolean | undefined } = { value: true };
  const timers = new Set<() => void>();
  const deps: ShareDeps = {
    nav: { share },
    fetchFile,
    title: TITLE,
    now: () => clock.t,
    activation: o.activation ?? (() => active.value),
    onState: (s) => states.push(s),
    timeout: (fn) => {
      timers.add(fn);
      return () => timers.delete(fn);
    },
  };
  return { share, fetchFile, states, clock, active, timers, fire: () => [...timers].forEach((fn) => (timers.delete(fn), fn())), deps };
}

describe("one tap when the video loads within the activation (criteria 1, 2)", () => {
  it("shares the File with the title right after the fetch, once, with no second tap", async () => {
    const r = rig();
    const c = createShareController(r.deps);
    const outcome = await c.tap();
    expect(outcome).toEqual({ kind: "shared", file: mp4 });
    expect(r.fetchFile).toHaveBeenCalledTimes(1);
    expect(r.share).toHaveBeenCalledTimes(1);
    expect(r.share).toHaveBeenCalledWith({ files: [mp4], title: TITLE });
    expect(c.state()).toEqual({ step: "ready" });
  });
  it("the label changes at once to Preparando… and follows the percent", async () => {
    const gate = deferred<File>();
    const r = rig({
      fetchFile: (onProgress) => {
        onProgress(45);
        return gate.promise;
      },
    });
    const c = createShareController(r.deps);
    const p = c.tap();
    expect(c.state()).toEqual({ step: "preparing", pct: 45 });
    expect(shareLabel(c.state())).toBe("Preparando… 45 %");
    expect(r.states[0]).toEqual({ step: "preparing", pct: null });
    gate.resolve(mp4);
    await p;
  });
  it("without navigator.userActivation, a fetch under 4 s still shares; the share state shows while the sheet is pending", async () => {
    const sheet = deferred<void>();
    const r = rig({ activation: () => undefined, fetchMs: 3999, share: () => sheet.promise });
    const c = createShareController(r.deps);
    const p = c.tap();
    await vi.waitFor(() => expect(r.share).toHaveBeenCalledTimes(1));
    expect(c.state()).toEqual({ step: "sharing" });
    sheet.resolve();
    expect((await p)?.kind).toBe("shared");
  });
});

describe("a fetch that outlives the activation (criterion 3)", () => {
  it("isActive false: share() is not called, the outcome is ready and the toast says so", async () => {
    const r = rig({ activation: () => false });
    const c = createShareController(r.deps);
    const outcome = await c.tap();
    expect(outcome).toEqual({ kind: "ready", file: mp4 });
    expect(r.share).not.toHaveBeenCalled();
    expect(c.state()).toEqual({ step: "ready" });
    expect(shareLabel(c.state())).toBe("Listo · toca para compartir");
    expect(shareToast(outcome!)).toMatch(/listo/i);
  });
  it("without the API, a fetch of 4 s or more is the same fallback", async () => {
    const r = rig({ activation: () => undefined, fetchMs: 4000 });
    const outcome = await createShareController(r.deps).tap();
    expect(outcome?.kind).toBe("ready");
    expect(r.share).not.toHaveBeenCalled();
  });
  it("the next tap calls share() as its first await with the cached File, and does not fetch again", async () => {
    const r = rig({ activation: () => false });
    const c = createShareController(r.deps);
    await c.tap();
    const second = c.tap();
    expect(r.share).toHaveBeenCalledTimes(1);
    expect(r.share).toHaveBeenCalledWith({ files: [mp4], title: TITLE });
    expect((await second)?.kind).toBe("shared");
    expect(r.fetchFile).toHaveBeenCalledTimes(1);
  });
});

describe("share errors (criteria 4-6)", () => {
  it("NotAllowedError on the automatic share: no error toast, ready with the same toast, the next tap shares", async () => {
    let n = 0;
    const r = rig({
      share: async () => {
        if (n++ === 0) throw domError("NotAllowedError");
      },
    });
    const c = createShareController(r.deps);
    const outcome = await c.tap();
    expect(outcome).toEqual({ kind: "ready", file: mp4 });
    expect(shareToast(outcome!)).toMatch(/listo/i);
    expect(shareToast(outcome!)).not.toMatch(/No se pudo/);
    expect(c.state()).toEqual({ step: "ready" });
    expect((await c.tap())?.kind).toBe("shared");
    expect(r.share).toHaveBeenCalledTimes(2);
    expect(r.fetchFile).toHaveBeenCalledTimes(1);
  });
  it("AbortError from the automatic share: no toast, ready, File kept, the next tap reopens the sheet without a fetch", async () => {
    let n = 0;
    const r = rig({
      share: async () => {
        if (n++ === 0) throw domError("AbortError");
      },
    });
    const c = createShareController(r.deps);
    const outcome = await c.tap();
    expect(outcome).toEqual({ kind: "cancelled", file: mp4 });
    expect(shareToast(outcome!)).toBeNull();
    expect(c.state()).toEqual({ step: "ready" });
    expect((await c.tap())?.kind).toBe("shared");
    expect(r.share).toHaveBeenCalledTimes(2);
    expect(r.fetchFile).toHaveBeenCalledTimes(1);
  });
  it("AbortError from a tap on the ready button: no toast, still ready", async () => {
    let n = 0;
    const r = rig({
      activation: () => false,
      share: async () => {
        if (n++ === 0) throw domError("AbortError");
      },
    });
    const c = createShareController(r.deps);
    await c.tap();
    const outcome = await c.tap();
    expect(outcome).toEqual({ kind: "cancelled", file: mp4 });
    expect(shareToast(outcome!)).toBeNull();
    expect(c.state()).toEqual({ step: "ready" });
    expect((await c.tap())?.kind).toBe("shared");
    expect(r.fetchFile).toHaveBeenCalledTimes(1);
  });
  it("another error on the automatic share (TypeError): toast with its message, ready, File kept", async () => {
    const r = rig({
      share: async () => {
        throw new TypeError("Invalid share data");
      },
    });
    const c = createShareController(r.deps);
    const outcome = await c.tap();
    expect(outcome).toEqual({ kind: "failed", stage: "share", file: mp4, message: "Invalid share data" });
    expect(shareToast(outcome!)).toBe("No se pudo compartir: Invalid share data");
    expect(c.state()).toEqual({ step: "ready" });
    await c.tap();
    expect(r.fetchFile).toHaveBeenCalledTimes(1);
    expect(r.share.mock.calls[1]![0]).toEqual({ files: [mp4], title: TITLE });
  });
  it("another error on a tap (DataError): the same toast, still ready", async () => {
    const r = rig({
      activation: () => false,
      share: async () => {
        throw domError("DataError", "bad data");
      },
    });
    const c = createShareController(r.deps);
    await c.tap();
    const outcome = await c.tap();
    expect(shareToast(outcome!)).toBe("No se pudo compartir: bad data");
    expect(c.state()).toEqual({ step: "ready" });
  });
});

describe("a failed fetch (criterion 7)", () => {
  it("share() is never called, the button is back to Compartir, the toast has the server's text and the next tap fetches again", async () => {
    const gone = "Esta grabación ya no está en el Mac (se borran a los 7 días).";
    let n = 0;
    const r = rig({
      fetchFile: async () => {
        if (n++ === 0) throw new Error(gone);
        return mp4;
      },
    });
    const c = createShareController(r.deps);
    const outcome = await c.tap();
    expect(outcome).toEqual({ kind: "failed", stage: "download", message: gone });
    expect(shareToast(outcome!)).toBe(`No se pudo descargar: ${gone}`);
    expect(r.share).not.toHaveBeenCalled();
    expect(c.state()).toEqual({ step: "idle" });
    expect(shareLabel(c.state())).toBe("Compartir");
    await c.tap();
    expect(r.fetchFile).toHaveBeenCalledTimes(2);
    expect(r.share).toHaveBeenCalledTimes(1);
  });
});

describe("taps that overlap (criterion 8)", () => {
  it("two taps at idle in the same frame start one fetch; a tap while preparing does nothing", async () => {
    const gate = deferred<File>();
    const r = rig({ fetchFile: () => gate.promise });
    const c = createShareController(r.deps);
    const first = c.tap();
    const second = c.tap();
    expect(await second).toBeNull();
    expect(r.fetchFile).toHaveBeenCalledTimes(1);
    expect(await c.tap()).toBeNull();
    gate.resolve(mp4);
    expect((await first)?.kind).toBe("shared");
    expect(r.share).toHaveBeenCalledTimes(1);
  });
  it("a tap while a share() call is pending does nothing, so share() never runs twice at once", async () => {
    const sheet = deferred<void>();
    const r = rig({ share: () => sheet.promise });
    const c = createShareController(r.deps);
    const first = c.tap();
    await vi.waitFor(() => expect(c.state()).toEqual({ step: "sharing" }));
    expect(await c.tap()).toBeNull();
    expect(r.share).toHaveBeenCalledTimes(1);
    sheet.resolve();
    await first;
    expect(c.state()).toEqual({ step: "ready" });
  });
});

describe("two videos on one page (criterion 9)", () => {
  it("each controller has its own state and File: preparing or ready on A leaves B alone, and B shares B's file", async () => {
    const fileB = new File(["b"], "t119-b.mp4", { type: "video/mp4" });
    const gateA = deferred<File>();
    const a = rig({ fetchFile: () => gateA.promise, activation: () => false });
    const b = rig({ fetchFile: async () => fileB });
    const ca = createShareController(a.deps);
    const cb = createShareController(b.deps);
    const pa = ca.tap();
    expect(ca.state().step).toBe("preparing");
    expect(cb.state()).toEqual({ step: "idle" });
    gateA.resolve(mp4);
    await pa;
    expect(ca.state()).toEqual({ step: "ready" });
    expect(cb.state()).toEqual({ step: "idle" });
    await cb.tap();
    expect(b.share).toHaveBeenCalledWith({ files: [fileB], title: TITLE });
    expect(a.share).not.toHaveBeenCalled();
    expect(ca.state()).toEqual({ step: "ready" });
  });
});

describe("after a completed share (criterion 10)", () => {
  it("the button stays ready with the File kept, and a later tap opens the sheet at once", async () => {
    const r = rig();
    const c = createShareController(r.deps);
    expect((await c.tap())?.kind).toBe("shared");
    expect(c.state()).toEqual({ step: "ready" });
    expect(shareLabel(c.state())).toBe("Listo · toca para compartir");
    const again = c.tap();
    expect(r.share).toHaveBeenCalledTimes(2);
    expect((await again)?.kind).toBe("shared");
    expect(r.fetchFile).toHaveBeenCalledTimes(1);
  });
});

describe("no prefetch (criterion 12)", () => {
  it("building the controller fetches nothing; the fetch starts with the tap", async () => {
    const r = rig();
    const c = createShareController(r.deps);
    expect(r.fetchFile).not.toHaveBeenCalled();
    expect(c.state()).toEqual({ step: "idle" });
    void c.tap();
    expect(r.fetchFile).toHaveBeenCalledTimes(1);
  });
});

// t127 review round 1: the activation is the window's, not the tap's; a card that goes away stops its download; a share() that
// never settles does not lock the button.
describe("the activation belongs to the window, the tap's own clock bounds it", () => {
  it.fails("activation still true but the fetch took 6 s: nothing is shared, the button is ready", async () => {
    const r = rig({ fetchMs: 6000 });
    const outcome = await createShareController(r.deps).tap();
    expect(outcome?.kind).toBe("ready");
    expect(r.share).not.toHaveBeenCalled();
  });
  it.fails("two slow taps on two videos: neither opens a sheet for a tap that is not its own", async () => {
    const a = rig({ fetchMs: 6000 });
    const b = rig({ fetchMs: 6000 });
    const [oa, ob] = await Promise.all([createShareController(a.deps).tap(), createShareController(b.deps).tap()]);
    expect([oa?.kind, ob?.kind]).toEqual(["ready", "ready"]);
    expect(a.share).not.toHaveBeenCalled();
    expect(b.share).not.toHaveBeenCalled();
  });
  it.fails("another tap re-arms the window's activation during a slow fetch: still ready, the clock decides", async () => {
    const gate = deferred<File>();
    const r = rig({ fetchFile: () => gate.promise });
    r.active.value = false;
    const p = createShareController(r.deps).tap();
    r.clock.t += 6000;
    r.active.value = true;
    gate.resolve(mp4);
    expect((await p)?.kind).toBe("ready");
    expect(r.share).not.toHaveBeenCalled();
  });
});

describe("leaving the page (dispose)", () => {
  it.fails("aborts the download, and nothing is shared, announced or changed afterwards", async () => {
    let signal!: AbortSignal;
    const r = rig({
      fetchFile: (_p, s) => {
        signal = s;
        return new Promise<File>((_res, rej) => s.addEventListener("abort", () => rej(domError("AbortError"))));
      },
    });
    const c = createShareController(r.deps);
    const p = c.tap();
    const seen = r.states.length;
    c.dispose();
    expect(signal.aborted).toBe(true);
    expect(await p).toBeNull();
    expect(r.share).not.toHaveBeenCalled();
    expect(r.states).toHaveLength(seen);
  });
  it.fails("a file that arrives after dispose is not shared and gives no ready toast", async () => {
    const gate = deferred<File>();
    const r = rig({ fetchFile: () => gate.promise });
    const c = createShareController(r.deps);
    const p = c.tap();
    c.dispose();
    gate.resolve(mp4);
    expect(await p).toBeNull();
    expect(r.share).not.toHaveBeenCalled();
  });
  it.fails("a share() pending at dispose resolves to nothing and leaves its timer cancelled", async () => {
    const r = rig({ share: () => new Promise<void>(() => {}) });
    const c = createShareController(r.deps);
    const p = c.tap();
    await vi.waitFor(() => expect(c.state()).toEqual({ step: "sharing" }));
    c.dispose();
    expect(await p).toBeNull();
    expect(r.timers.size).toBe(0);
  });
});

describe("a share() that never settles (WebKit)", () => {
  it.fails("after the timeout the button is ready again, with no toast, and the next tap shares", async () => {
    let n = 0;
    const r = rig({ share: () => (n++ === 0 ? new Promise<void>(() => {}) : Promise.resolve()) });
    const c = createShareController(r.deps);
    const first = c.tap();
    await vi.waitFor(() => expect(c.state()).toEqual({ step: "sharing" }));
    expect(SHARE_TIMEOUT_MS).toBe(10_000);
    r.fire();
    const outcome = await first;
    expect(outcome?.kind).toBe("cancelled");
    expect(shareToast(outcome!)).toBeNull();
    expect(c.state()).toEqual({ step: "ready" });
    expect((await c.tap())?.kind).toBe("shared");
    expect(r.share).toHaveBeenCalledTimes(2);
  });
  it.fails("a share() that settles in time cancels the timer; one that settles after the timeout changes nothing", async () => {
    const sheet = deferred<void>();
    const r = rig({ share: () => sheet.promise });
    const c = createShareController(r.deps);
    const p = c.tap();
    await vi.waitFor(() => expect(r.timers.size).toBe(1));
    r.fire();
    await p;
    const seen = r.states.length;
    sheet.resolve();
    await Promise.resolve();
    expect(r.states).toHaveLength(seen);
    const ok = rig();
    await createShareController(ok.deps).tap();
    expect(ok.timers.size).toBe(0);
  });
});

describe("after the timeout (criteria 8 vs 20)", () => {
  it.fails("a new tap may call share() again, and the old call settling late never moves the newer state back", async () => {
    const old = deferred<void>();
    const newer = deferred<void>();
    let n = 0;
    const r = rig({ share: () => (n++ === 0 ? old.promise : newer.promise) });
    const c = createShareController(r.deps);
    const first = c.tap();
    await vi.waitFor(() => expect(c.state()).toEqual({ step: "sharing" }));
    r.fire();
    await first;
    const second = c.tap();
    expect(r.share).toHaveBeenCalledTimes(2);
    expect(c.state()).toEqual({ step: "sharing" });
    old.reject(domError("AbortError"));
    await Promise.resolve();
    expect(c.state()).toEqual({ step: "sharing" });
    newer.resolve();
    expect((await second)?.kind).toBe("shared");
    expect(c.state()).toEqual({ step: "ready" });
  });
  it.fails("a late rejection of the old call gives no toast and the browser's refusal of the new one shows the share toast", async () => {
    let n = 0;
    const old = deferred<void>();
    const r = rig({
      share: () => {
        if (n++ === 0) return old.promise;
        return Promise.reject(domError("InvalidStateError", "earlier share has not yet completed"));
      },
    });
    const c = createShareController(r.deps);
    const first = c.tap();
    await vi.waitFor(() => expect(c.state()).toEqual({ step: "sharing" }));
    r.fire();
    await first;
    const outcome = await c.tap();
    expect(shareToast(outcome!)).toBe("No se pudo compartir: earlier share has not yet completed");
    expect(c.state()).toEqual({ step: "ready" });
  });
});

describe("the toasts", () => {
  it.fails("the ready toast matches the ready label and spells vídeo like the card", () => {
    expect(shareToast({ kind: "ready", file: mp4 })).toBe("Vídeo listo · toca para compartir");
  });
});
