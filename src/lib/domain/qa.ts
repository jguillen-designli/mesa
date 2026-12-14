// "Grabaciones QA" (t123): the shape of a QA run and the pure helpers the ticket view uses. No Node imports, so the
// client component can use it; the server scan is src/lib/qa/recordings.ts.

export type QaVerdict = "pass" | "fail" | null;

export interface QaScenario {
  title: string;
  /** Seconds from the start of the video. */
  start: number;
  verdict: "pass" | "fail";
}

export interface QaRun {
  /** The run folder's name, e.g. 20261214-1009-b61d37c-full. */
  run: string;
  /** Local date and time taken from the folder name, "2026-12-14T10:09". */
  date: string;
  sha: string;
  tag: string | null;
  /** The first top-level .webm by name. */
  video: { name: string; size: number } | null;
  hasIndex: boolean;
  scenarios: QaScenario[];
  verdict: QaVerdict;
}

export function mmss(_seconds: number): string {
  throw new Error("not implemented");
}

export function runDateLabel(_date: string): string {
  throw new Error("not implemented");
}

export function verdictLabel(_v: QaVerdict): string {
  throw new Error("not implemented");
}

export function qaFileUrl(_ref: string, _run: string, _file: string, _startSeconds?: number): string {
  throw new Error("not implemented");
}

export function isMacHostname(_hostname: string): boolean {
  throw new Error("not implemented");
}
