// Stubs (t124, the test commit): the phone's Descargar / Compartir logic comes in the next commit.
export type ShareState = { step: "idle" } | { step: "preparing"; pct: number | null } | { step: "ready" };
export type ShareEvent = { type: "start" } | { type: "progress"; pct: number | null } | { type: "done" } | { type: "failed" };
export type ShareNav = { canShare?: (data: ShareData) => boolean; share?: (data: ShareData) => Promise<void> };

export function canShareVideo(_nav: ShareNav | undefined, _name: string, _type: string): boolean {
  throw new Error("not implemented");
}
export function fetchVideoFile(_url: string, _name: string, _type: string, _onProgress: (pct: number | null) => void, _fetchImpl?: typeof fetch): Promise<File> {
  throw new Error("not implemented");
}
export function shareVideoFile(_nav: ShareNav, _file: File, _title: string): Promise<"shared" | "cancelled"> {
  throw new Error("not implemented");
}
export function shareTapAction(_state: ShareState): "prepare" | "share" | "ignore" {
  throw new Error("not implemented");
}
export function shareReducer(_state: ShareState, _event: ShareEvent): ShareState {
  throw new Error("not implemented");
}
export function shareLabel(_state: ShareState): string {
  throw new Error("not implemented");
}
