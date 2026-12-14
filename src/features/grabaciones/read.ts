// Grabaciones (t125): every ticket's QA runs from MESA_QA_RECORDINGS, with the ticket's title when Mesa knows the ticket.
import type { QaRun } from "@/lib/domain/qa";
import type { Repos } from "@/lib/repo";
import { listAllQaRuns, qaRoot } from "@/lib/qa/recordings";

export interface RecordingGroup {
  ref: string;
  /** The Mesa ticket's title; null when no ticket has this ref (a folder left by something else). */
  title: string | null;
  runs: QaRun[];
}

export interface RecordingsData {
  groups: RecordingGroup[];
  /** Set when the root holds more tickets than the page shows: how many it shows (the newest). */
  cutAt?: number;
}

/** The groups the page draws: the listing of the root, each ticket folder with the title of the Mesa ticket that has that ref. */
export function loadRecordings(r: Repos, root: string | null = qaRoot()): RecordingsData {
  const groups = listAllQaRuns(root);
  if (!groups.length) return { groups: [] };
  const titles = new Map(r.tickets.list().map((t) => [t.ref, t.title]));
  return { groups: groups.map((g) => ({ ref: g.ref, title: titles.get(g.ref) ?? null, runs: g.runs })) };
}
