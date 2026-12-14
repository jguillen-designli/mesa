// t124: the phone's Descargar and Compartir logic: can this browser share the file, fetch it with progress, share it, and
// the two-tap state (first tap prepares, second tap shares) that keeps iOS's user activation for share().
import { describe, expect, it, vi } from "vitest";
import { canShareVideo, fetchVideoFile, shareLabel, shareReducer, shareTapAction, shareVideoFile, type ShareState } from "./qa-share";

const URL_ = "/api/tickets/t119/qa/20261214-1009-b61d37c-full/walk.mp4";

describe("canShareVideo", () => {
  it.fails("is true only when navigator.canShare accepts a probe file of that type", () => {
    const canShare = vi.fn(() => true);
    expect(canShareVideo({ canShare }, "t119-run.mp4", "video/mp4")).toBe(true);
    const arg = (canShare.mock.calls[0] as unknown as [{ files: File[] }])[0];
    expect(arg.files).toHaveLength(1);
    expect(arg.files[0]!.type).toBe("video/mp4");
    expect(arg.files[0]!.size).toBe(0);
  });
  it.fails("is false without navigator, without canShare, when it says no and when it throws", () => {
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
  it.fails("reads the body in chunks, reports the percent as it goes and returns a File with the name and type", async () => {
    const chunks = [new Uint8Array(40).fill(1), new Uint8Array(40).fill(2), new Uint8Array(20).fill(3)];
    const fetchImpl = vi.fn(async () => new Response(streamOf(chunks), { status: 200, headers: { "content-length": "100", "content-type": "video/mp4" } }));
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
  it.fails("without a content-length the progress is null and the file is still whole", async () => {
    const fetchImpl = async () => new Response(streamOf([new Uint8Array(5), new Uint8Array(7)]), { status: 200 });
    const seen: (number | null)[] = [];
    const file = await fetchVideoFile(URL_, "a.mp4", "video/mp4", (p) => seen.push(p), fetchImpl as unknown as typeof fetch);
    expect(file.size).toBe(12);
    expect(seen.every((p) => p === null)).toBe(true);
  });
  it.fails("a gone file rejects with the server's own text (the same 404 as the route)", async () => {
    const gone = "Esta grabación ya no está en el Mac (se borran a los 7 días).";
    const fetchImpl = async () => new Response(gone, { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    await expect(fetchVideoFile(URL_, "a.mp4", "video/mp4", () => {}, fetchImpl as unknown as typeof fetch)).rejects.toThrow(gone);
  });
  it.fails("a refusal or a network error rejects too", async () => {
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
  it.fails("calls navigator.share with the file and the title, once", async () => {
    const share = vi.fn(async () => {});
    expect(await shareVideoFile({ share }, file, "t119 · QA 14 dic · 10:09")).toBe("shared");
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ files: [file], title: "t119 · QA 14 dic · 10:09" });
  });
  it.fails("a cancelled sheet (AbortError) is silent", async () => {
    const share = async () => {
      throw new DOMException("cancelled", "AbortError");
    };
    expect(await shareVideoFile({ share }, file, "t")).toBe("cancelled");
  });
  it.fails("any other error is thrown for the toast", async () => {
    const share = async () => {
      throw new DOMException("not allowed", "NotAllowedError");
    };
    await expect(shareVideoFile({ share }, file, "t")).rejects.toThrow("not allowed");
    await expect(shareVideoFile({}, file, "t")).rejects.toThrow();
  });
});

describe("the two-tap state", () => {
  const idle: ShareState = { step: "idle" };
  it.fails("the first tap prepares, a tap while preparing does nothing, the tap after that shares", () => {
    expect(shareTapAction(idle)).toBe("prepare");
    expect(shareTapAction({ step: "preparing", pct: 45 })).toBe("ignore");
    expect(shareTapAction({ step: "ready" })).toBe("share");
  });
  it.fails("start, progress and done go idle, preparing, ready; a failure goes back to idle", () => {
    const a = shareReducer(idle, { type: "start" });
    expect(a).toEqual({ step: "preparing", pct: null });
    const b = shareReducer(a, { type: "progress", pct: 45 });
    expect(b).toEqual({ step: "preparing", pct: 45 });
    expect(shareReducer(b, { type: "done" })).toEqual({ step: "ready" });
    expect(shareReducer(b, { type: "failed" })).toEqual({ step: "idle" });
  });
  it.fails('the button reads "Compartir", "Preparando… 45 %" while fetching, then "Compartir" again', () => {
    expect(shareLabel(idle)).toBe("Compartir");
    expect(shareLabel({ step: "preparing", pct: 45 })).toBe("Preparando… 45 %");
    expect(shareLabel({ step: "preparing", pct: null })).toBe("Preparando…");
    expect(shareLabel({ step: "ready" })).toBe("Compartir");
  });
});
