// Grabaciones (t125): every ticket's QA runs from MESA_QA_RECORDINGS, with the ticket's title when Mesa knows the ticket.
import type { QaRun } from "@/lib/domain/qa";
import type { Repos } from "@/lib/repo";
import { listAllQaRuns, MAX_GROUPS, qaRoot } from "@/lib/qa/recordings";

export interface RecordingGroup {
  ref: string;
  /** The Mesa ticket's title; null when no ticket has exactly this ref (a folder left by something else, or named like a ticket's id): read-only. */
  title: string | null;
  runs: QaRun[];
}

export interface RecordingsData {
  groups: RecordingGroup[];
  /** Set when the root holds more tickets than the page shows: how many it shows (the newest). */
  cutAt?: number;
}

/** The groups the page draws: the listing of the root (at most MAX_GROUPS tickets), each folder with the title of the Mesa ticket whose ref it is EXACTLY. */
export function loadRecordings(r: Repos, root: string | null = qaRoot()): RecordingsData {
  // One more than the page shows, to know whether the list was cut.
  const all = listAllQaRuns(root, MAX_GROUPS + 1);
  if (!all.length) return { groups: [] };
  // By ref only: never by id (tickets.get would also match an id) and never a case variant of a ref. A folder that is no ticket's ref
  // has no title, and the page draws it read-only, because the file and Finder routes would answer 404 (or serve another ticket's folder).
  const titles = new Map(r.tickets.list().map((t) => [t.ref, t.title]));
  const groups = all.slice(0, MAX_GROUPS).map((g) => ({ ref: g.ref, title: titles.get(g.ref) ?? null, runs: g.runs }));
  return all.length > MAX_GROUPS ? { groups, cutAt: MAX_GROUPS } : { groups };
}
