// The phone's Compartir and Descargar for a QA video (t124). No Node imports: the client component uses it.
//
// Sharing is two taps. The first fetches the file into memory (with progress), the second calls navigator.share({ files }).
// iOS drops the tap's user activation when a fetch of several MB sits between the tap and share(), so the share call has to
// be the first thing the second tap does. The fetch runs inside the page (not in a new tab) because an installed iOS PWA has
// a cookie jar of its own: the Access and mesa_token cookies are the page's.

export type ShareState = { step: "idle" } | { step: "preparing"; pct: number | null } | { step: "ready" } | { step: "sharing" };
export type ShareEvent = { type: "start" } | { type: "progress"; pct: number | null } | { type: "sharing" } | { type: "done" } | { type: "failed" };
/** The part of `navigator` this uses; both members are missing in browsers that cannot share files. */
export type ShareNav = { canShare?: (data: ShareData) => boolean; share?: (data: ShareData) => Promise<void> };

/** True when this browser accepts a file of that type in a share sheet: navigator.canShare on a probe file (an empty one). */
export function canShareVideo(nav: ShareNav | undefined, name: string, type: string): boolean {
  try {
    return nav?.canShare?.({ files: [new File([], name, { type })] }) === true;
  } catch {
    return false;
  }
}

/** The server's own words for a failed response: the 404 text of the route, or the error message of a JSON error. */
async function failureText(res: Response): Promise<string> {
  let text = "";
  try {
    text = (await res.text()).trim();
    if ((res.headers.get("content-type") ?? "").includes("json")) {
      const message = (JSON.parse(text) as { error?: { message?: unknown } }).error?.message;
      if (typeof message === "string" && message) text = message;
    }
  } catch {
    // keep what was read
  }
  return text.slice(0, 200) || `HTTP ${res.status}`;
}

/**
 * Fetches the video into a File named `name`. `onProgress` gets the percent read (0-100) after each chunk, or null when
 * the response has no content-length. A response that is not a 2xx rejects with the server's text (the same 404 as the route).
 */
export async function fetchVideoFile(url: string, name: string, type: string, onProgress: (pct: number | null) => void, fetchImpl: typeof fetch = fetch): Promise<File> {
  const res = await fetchImpl(url, { credentials: "same-origin" });
  if (!res.ok) throw new Error(await failureText(res));
  // A sign-in page that came back as 200 must never be saved as a video.
  if ((res.headers.get("content-type") ?? "").includes("text/html")) throw new Error("respuesta inesperada, vuelve a entrar");
  const total = Number(res.headers.get("content-length"));
  const known = Number.isFinite(total) && total > 0;
  if (!res.body) {
    const blob = await res.blob();
    onProgress(known ? 100 : null);
    return new File([blob], name, { type });
  }
  const reader = res.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value as Uint8Array<ArrayBuffer>);
    loaded += value.byteLength;
    onProgress(known ? Math.min(100, Math.round((loaded * 100) / total)) : null);
  }
  return new File(parts, name, { type });
}

/**
 * The share sheet. "cancelled" when the person dismissed it (AbortError, not an error to show); any other failure throws
 * so the caller can say "No se pudo compartir: …".
 */
export async function shareVideoFile(nav: ShareNav, file: File, title: string): Promise<"shared" | "cancelled"> {
  if (!nav.share) throw new Error("este navegador no comparte archivos");
  try {
    await nav.share({ files: [file], title });
    return "shared";
  } catch (e) {
    if ((e as { name?: unknown } | null)?.name === "AbortError") return "cancelled";
    throw e;
  }
}

/** What a tap on the button does in each state: the first prepares, the one after shares, one during the fetch is ignored. */
export function shareTapAction(state: ShareState): "prepare" | "share" | "ignore" {
  return state.step === "idle" ? "prepare" : state.step === "ready" ? "share" : "ignore";
}

export function shareReducer(state: ShareState, event: ShareEvent): ShareState {
  switch (event.type) {
    case "start":
      return { step: "preparing", pct: null };
    case "progress":
      return state.step === "preparing" ? { step: "preparing", pct: event.pct } : state;
    case "sharing":
      throw new Error("not implemented");
    case "done":
      return { step: "ready" };
    case "failed":
      return { step: "idle" };
  }
}

/** The button's text: "Compartir", then "Preparando… 45 %" while the file is read, then "Compartir" again. */
export function shareLabel(state: ShareState): string {
  if (state.step !== "preparing") return "Compartir";
  return state.pct === null ? "Preparando…" : `Preparando… ${state.pct} %`;
}

/** How long a tap's user activation is assumed to last when the browser has no `navigator.userActivation` (iOS keeps about 5 s). */
export const ACTIVATION_WINDOW_MS = 4000;

export type ShareOutcome =
  | { kind: "shared"; file: File }
  | { kind: "cancelled"; file: File }
  | { kind: "ready"; file: File }
  | { kind: "failed"; stage: "download"; message: string }
  | { kind: "failed"; stage: "share"; file: File; message: string };

export type ShareDeps = {
  nav: ShareNav;
  fetchFile: (onProgress: (pct: number | null) => void) => Promise<File>;
  title: string;
  now: () => number;
  /** `navigator.userActivation?.isActive`: undefined when the browser has no such API. */
  activation: () => boolean | undefined;
  onState: (state: ShareState) => void;
};

export type ShareController = { tap: () => Promise<ShareOutcome | null>; state: () => ShareState };

export function createShareController(_deps: ShareDeps): ShareController {
  throw new Error("not implemented");
}

export function shareToast(_outcome: ShareOutcome): string | null {
  throw new Error("not implemented");
}
