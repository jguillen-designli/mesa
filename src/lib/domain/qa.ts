// "Grabaciones QA" (t123, phone video t124): the shape of a QA run and the pure helpers the ticket view uses. No Node imports, so the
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
  /** The first top-level .mp4 by name (t124: the copy qa makes with scripts/qa-mp4.mjs), or null. */
  mp4: { name: string; size: number } | null;
  /** The first top-level .webm by name, or null. */
  webm: { name: string; size: number } | null;
  /** What Mesa plays, opens and shares: the mp4 when there is one, else the webm. */
  video: { name: string; size: number } | null;
  hasIndex: boolean;
  scenarios: QaScenario[];
  verdict: QaVerdict;
}

/** Seconds as mm:ss (minutes past 59 stay minutes); a bad offset reads 00:00. */
export function mmss(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** "2026-12-14T10:09" as "14 dic · 10:09". */
export function runDateLabel(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(date);
  if (!m) return date;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} · ${m[4]}:${m[5]}`;
}

export const verdictLabel = (v: QaVerdict): string => (v === "pass" ? "Pasó" : v === "fail" ? "Falló" : "Sin veredicto");

/** The ticket's own file route; `startSeconds` adds the media fragment that seeks the video. */
export function qaFileUrl(ref: string, run: string, file: string, startSeconds?: number): string {
  const base = `/api/tickets/${encodeURIComponent(ref)}/qa/${encodeURIComponent(run)}/${encodeURIComponent(file)}`;
  return startSeconds === undefined ? base : `${base}#t=${Math.max(0, Math.floor(startSeconds))}`;
}

/** A browser on the Mac Mesa runs on (loopback), the only place Abrir and Ver en Finder work. Same test as "Abrir carpeta" on a salida. */
export const isMacHostname = (hostname: string): boolean => /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(hostname);

/**
 * A file the tunnel may carry (t124): a run's video, lowercase .mp4 or .webm, a plain name. The same rule is in the file route
 * (decoded name) and in src/lib/access.ts (the raw path); everything else in a run (index.html, scenarios.json, reveal) is Mac only.
 */
export const QA_VIDEO_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(mp4|webm)$/;
export const isQaVideoFile = (name: string): boolean => QA_VIDEO_FILE_RE.test(name);

/** The content type of a run's video file, by its extension; null for anything else. */
export function qaVideoType(name: string): "video/mp4" | "video/webm" | null {
  if (!isQaVideoFile(name)) return null;
  return name.endsWith(".mp4") ? "video/mp4" : "video/webm";
}

/** The video's route with ?download=1: the response is an attachment named <ref>-<run>.<ext> (Descargar). */
export const qaDownloadUrl = (ref: string, run: string, file: string): string => `${qaFileUrl(ref, run, file)}?download=1`;

/** The name a saved or shared video gets: <ref>-<run>.<ext>, the same as the route's content-disposition. */
export function qaDownloadName(ref: string, run: string, file: string): string {
  return `${ref}-${run}${file.endsWith(".mp4") ? ".mp4" : ".webm"}`;
}

/** The title the share sheet gets: "t119 · QA 14 dic · 10:09". */
export const qaShareTitle = (ref: string, date: string): string => `${ref} · QA ${runDateLabel(date)}`;
