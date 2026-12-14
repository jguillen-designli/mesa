// QA recordings on this Mac (t123). Server only. Scans MESA_QA_RECORDINGS/<ticket ref>/<run>/ and resolves the files
// the ticket view may open. Stubs until the feature commit.
import type { QaRun } from "@/lib/domain/qa";

export type ByteRange = { start: number; end: number };

export function qaRoot(_env?: Record<string, string | undefined>): string | null {
  throw new Error("not implemented");
}

export function listQaRuns(_root: string | null | undefined, _ref: string): QaRun[] {
  throw new Error("not implemented");
}

export function resolveRunFile(_root: string | null | undefined, _ref: string, _run: string, _file: string): { path: string; size: number; type: string } | null {
  throw new Error("not implemented");
}

export function resolveRunTarget(_root: string | null | undefined, _ref: string, _run: string): { path: string; kind: "video" | "folder" } | null {
  throw new Error("not implemented");
}

export function parseRange(_header: string | null, _size: number): ByteRange | "unsatisfiable" | null {
  throw new Error("not implemented");
}
