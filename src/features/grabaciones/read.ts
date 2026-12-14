// Grabaciones (t125): every ticket's QA runs from MESA_QA_RECORDINGS, with the ticket's title when Mesa knows the ticket.
import type { QaRun } from "@/lib/domain/qa";
import type { Repos } from "@/lib/repo";
import { qaRoot } from "@/lib/qa/recordings";

export interface RecordingGroup {
  ref: string;
  /** The Mesa ticket's title; null when no ticket has this ref (a folder left by something else). */
  title: string | null;
  runs: QaRun[];
}

export interface RecordingsData {
  groups: RecordingGroup[];
}

export function loadRecordings(r: Repos, root: string | null = qaRoot()): RecordingsData {
  void r;
  void root;
  throw new Error("not implemented");
}
