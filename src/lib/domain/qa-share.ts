// The phone's Compartir and Descargar for a QA video (t124). No Node imports: the client component uses it.
//
// Sharing is one tap when the video loads within the tap's user activation, else a visible ready state and a second tap (t127;
// t124's always-two-taps is superseded). The tap fetches the file into memory (with progress) and, if the activation is still
// valid when the fetch ends, calls navigator.share({ files }) right away. The activation is judged by THIS tap's own clock:
// `navigator.userActivation.isActive` is window-global (any later tap anywhere refreshes it), so it can only veto, never extend;
// auto-share needs (isActive ?? true) and under 4 s since the tap (WebKit keeps the activation about 5 s and a fetch does not
// extend it). Otherwise nothing is shared: the button reads "Listo · toca para compartir", a toast says so, and the next tap calls
// share() as its first await with the cached File. A card that goes away (dispose) aborts its download and never shares, toasts or
// sets state afterwards; a share() that never settles (WebKit) is given up after 10 s so the button is usable again. The fetch runs
// inside the page (not in a new tab) because an installed iOS PWA has a cookie jar of its own: the Access and mesa_token cookies
// are the page's. Nothing is fetched before a tap.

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
 * `signal` aborts the download (a card that unmounted).
 */
export async function fetchVideoFile(url: string, name: string, type: string, onProgress: (pct: number | null) => void, fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<File> {
  const res = await fetchImpl(url, { credentials: "same-origin", signal });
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

/** What a tap on the button does in each state: idle prepares (and shares when the activation holds), ready shares, one while preparing or sharing is ignored. */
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
      return { step: "sharing" };
    case "done":
      return { step: "ready" };
    case "failed":
      return { step: "idle" };
  }
}

/** The button's text: "Compartir", "Preparando… 45 %" while the file is read, "Compartiendo…" while the sheet is pending, then "Listo · toca para compartir". */
export function shareLabel(state: ShareState): string {
  switch (state.step) {
    case "idle":
      return "Compartir";
    case "preparing":
      return state.pct === null ? "Preparando…" : `Preparando… ${state.pct} %`;
    case "sharing":
      return "Compartiendo…";
    case "ready":
      return "Listo · toca para compartir";
  }
}

/** How long after its own tap a fetch may still open the share sheet by itself (WebKit keeps the activation about 5 s); `isActive` can only veto. */
export const ACTIVATION_WINDOW_MS = 4000;

export type ShareOutcome =
  | { kind: "shared"; file: File }
  | { kind: "cancelled"; file: File }
  | { kind: "ready"; file: File }
  | { kind: "failed"; stage: "download"; message: string }
  | { kind: "failed"; stage: "share"; file: File; message: string };

export type ShareDeps = {
  nav: ShareNav;
  /** Reads the video; `signal` aborts the download when the button goes away. */
  fetchFile: (onProgress: (pct: number | null) => void, signal: AbortSignal) => Promise<File>;
  title: string;
  now: () => number;
  /** `navigator.userActivation?.isActive`: window-global, so it can veto an auto-share but never allow one; undefined when the browser has no such API. */
  activation: () => boolean | undefined;
  onState: (state: ShareState) => void;
  /** Runs `fn` after `ms`; returns the function that cancels it (setTimeout in the page, a manual one in tests). */
  timeout: (fn: () => void, ms: number) => () => void;
};

/** How long a share() call may stay pending (WebKit sometimes never settles it) before the button is usable again. */
export const SHARE_TIMEOUT_MS = 10_000;

export type ShareController = { tap: () => Promise<ShareOutcome | null>; state: () => ShareState; dispose: () => void };

const errorName = (e: unknown): unknown => (e as { name?: unknown } | null)?.name;
const errorMessage = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

/**
 * One Compartir button's whole behaviour, with every effect injected (nav, fetch, clock, activation probe, timer). The controller is
 * the source of truth for the tap guard: its state changes synchronously inside `tap()`, so two taps in the same frame (before React
 * renders) cannot start two fetches or two share() calls. `tap()` resolves to the outcome, or null for a tap that was ignored or a
 * controller that was disposed. A fetched File is kept for the life of the controller; each button has its own. `dispose()` (the
 * card unmounted) aborts the download and silences everything: no share, no state, no outcome.
 */
export function createShareController(deps: ShareDeps): ShareController {
  let state: ShareState = { step: "idle" };
  let file: File | null = null;
  let disposed = false;
  const abort = new AbortController();
  let endShare: ((outcome: ShareOutcome | null) => void) | null = null;
  const set = (event: ShareEvent) => {
    if (disposed) return;
    state = shareReducer(state, event);
    deps.onState(state);
  };
  /**
   * Calls the share sheet with the cached File; the state ends at ready whatever happened. A call that is still pending after
   * SHARE_TIMEOUT_MS is given up as "cancelled" (no toast, ready again); when it settles late it is ignored, so it never toasts
   * or moves a newer state backwards.
   */
  const share = (f: File, onNotAllowed: "ready" | "failed"): Promise<ShareOutcome | null> =>
    new Promise((resolve) => {
      let settled = false;
      let cancelTimer = () => {};
      const finish = (outcome: ShareOutcome | null) => {
        if (settled) return;
        settled = true;
        cancelTimer();
        if (endShare === finish) endShare = null;
        if (outcome) set({ type: "done" });
        resolve(outcome);
      };
      endShare = finish;
      set({ type: "sharing" });
      cancelTimer = deps.timeout(() => finish({ kind: "cancelled", file: f }), SHARE_TIMEOUT_MS);
      shareVideoFile(deps.nav, f, deps.title).then(
        (result) => finish({ kind: result, file: f }),
        (e) =>
          // After the fetch, a refused activation is the cue for the ready state; a tap that is refused is worth saying.
          finish(onNotAllowed === "ready" && errorName(e) === "NotAllowedError" ? { kind: "ready", file: f } : { kind: "failed", stage: "share", file: f, message: errorMessage(e) }),
      );
    });
  const prepare = async (): Promise<ShareOutcome | null> => {
    const started = deps.now();
    set({ type: "start" });
    let fetched: File;
    try {
      fetched = await deps.fetchFile((pct) => set({ type: "progress", pct }), abort.signal);
    } catch (e) {
      if (disposed) return null;
      set({ type: "failed" });
      return { kind: "failed", stage: "download", message: errorMessage(e) };
    }
    if (disposed) return null;
    file = fetched;
    // The probe is window-global (a later tap anywhere refreshes it), so the tap's own clock always applies.
    if (!((deps.activation() ?? true) && deps.now() - started < ACTIVATION_WINDOW_MS)) {
      set({ type: "done" });
      return { kind: "ready", file: fetched };
    }
    return share(fetched, "ready");
  };
  return {
    state: () => state,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      abort.abort();
      endShare?.(null);
    },
    tap: async () => {
      if (disposed) return null;
      const action = shareTapAction(state);
      if (action === "prepare") return prepare();
      // No await before this call: share() has to be the first thing a tap on the ready button does.
      if (action === "share" && file) return share(file, "failed");
      return null;
    },
  };
}

/** The toast for an outcome, or null when there is nothing to say (a shared or a cancelled sheet). */
export function shareToast(outcome: ShareOutcome): string | null {
  switch (outcome.kind) {
    case "ready":
      return "Vídeo listo · toca para compartir";
    case "failed":
      return outcome.stage === "download" ? `No se pudo descargar: ${outcome.message}` : `No se pudo compartir: ${outcome.message}`;
    default:
      return null;
  }
}
