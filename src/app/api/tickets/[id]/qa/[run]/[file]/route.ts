import { closeSync, createReadStream, type ReadStream } from "node:fs";
import { Readable } from "node:stream";
import { error, route } from "@/lib/api/http";
import { isLocalRequest } from "@/lib/access";
import { isQaVideoFile, qaDownloadName } from "@/lib/domain/qa";
import { QA_GONE, openRunFile, parseRange, qaRoot } from "@/lib/qa/recordings";

export const dynamic = "force-dynamic";

/**
 * An html page comes from the product under test: its own video plays from this route and its inline script runs, nothing
 * can call Mesa. `sandbox allow-scripts` (no allow-same-origin) gives the page an opaque origin, so it cannot open a Mesa
 * window and use it, and `connect-src 'none'` stops its own fetches.
 */
const PAGE_CSP =
  "default-src 'none'; media-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; sandbox allow-scripts";

/**
 * GET /api/tickets/:id/qa/:run/:file (t123, "Grabaciones QA"): a recording of the ticket's own run, streamed from
 * MESA_QA_RECORDINGS/<ticket ref>/<run>/ with Range support so the video seeks. Through the tunnel (t124) only the run's
 * videos, a lowercase .mp4 or .webm, are served, behind both keys the proxy checks (src/lib/access.ts); index.html,
 * scenarios.json, .last-run.json and anything else stay on this Mac, and this repeats the rule on the decoded name: the
 * proxy sees the raw path ("index%2Ehtml"), this sees what Next decoded. `?download=1` on a video answers as an attachment
 * named <ref>-<run>.<ext>. The ticket's ref names the folder (never the URL's text), the run and the file must be plain
 * names, and the real path must stay inside the run folder. The file is opened ONCE (O_NOFOLLOW | O_NONBLOCK) and judged on that
 * descriptor (regular file, nlink 1 so a hard link is a 404 under either name, same dev/ino as the name in the run folder; a FIFO is a
 * 404 too, never a hang); the size, the range and the bytes all come from it and it is closed on every path that does not stream, when
 * the stream ends and when the body is cancelled; HEAD never opens a stream (src/lib/qa/recordings.ts, openRunFile).
 */
export const GET = route<{ id: string; run: string; file: string }>(async (req, r, { id, run, file }) => {
  if (!isLocalRequest(req.headers) && !isQaVideoFile(file)) return error(403, "local_only", "only from the Mac Mesa runs on");
  const ref = r.tickets.get(id).ref;
  const f = openRunFile(qaRoot(), ref, run, file);
  const base = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
  if (!f) return new Response(QA_GONE, { status: 404, headers: { ...base, "content-type": "text/plain; charset=utf-8" } });

  // From here the descriptor is ours: it goes to the stream (which closes it when it ends or is cancelled) or is closed below.
  let stream: ReadStream | undefined;
  try {
    const range = parseRange(req.headers.get("range"), f.size);
    if (range === "unsatisfiable") return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${f.size}` } });

    const download = f.type.startsWith("video/") && new URL(req.url).searchParams.get("download") === "1";
    const headers: Record<string, string> = {
      ...base,
      "content-type": f.type,
      "accept-ranges": "bytes",
      "content-disposition": download ? `attachment; filename="${qaDownloadName(ref, run, file)}"` : `inline; filename="${file}"`,
      ...(f.type.startsWith("text/html") ? { "content-security-policy": PAGE_CSP } : {}),
    };
    const { start, end } = range ?? { start: 0, end: f.size - 1 };
    headers["content-length"] = String(f.size === 0 ? 0 : end - start + 1);
    if (range) headers["content-range"] = `bytes ${start}-${end}/${f.size}`;
    // No body for a zero-byte file, nor for HEAD: Next answers HEAD by calling this handler and drops the body without cancelling
    // it, which would keep the descriptor open for good. The headers are the ones GET sends.
    if (req.method === "HEAD" || f.size === 0) return new Response(null, { status: f.size === 0 ? 200 : range ? 206 : 200, headers });
    // The path is ignored when fd is given: the stream reads the descriptor that was checked, it never opens the name again.
    stream = createReadStream(f.path, { fd: f.fd, start, end });
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { status: range ? 206 : 200, headers });
  } catch (e) {
    stream?.destroy();
    throw e;
  } finally {
    if (!stream) {
      try {
        closeSync(f.fd);
      } catch {
        // already closed: nothing left to release
      }
    }
  }
});
