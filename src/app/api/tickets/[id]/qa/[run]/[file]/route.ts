import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { error, route } from "@/lib/api/http";
import { isLocalRequest } from "@/lib/access";
import { QA_GONE, parseRange, qaRoot, resolveRunFile } from "@/lib/qa/recordings";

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
 * MESA_QA_RECORDINGS/<ticket ref>/<run>/ with Range support so the video seeks. Only from this Mac: the proxy refuses a
 * forwarded request (src/lib/access.ts) and this checks again, because nothing under ~/Movies may leave through the tunnel.
 * The ticket's ref names the folder (never the URL's text), the run and the file must be plain names, and the real path
 * must stay inside the run folder (src/lib/qa/recordings.ts).
 */
export const GET = route<{ id: string; run: string; file: string }>(async (req, r, { id, run, file }) => {
  if (!isLocalRequest(req.headers)) return error(403, "local_only", "only from the Mac Mesa runs on");
  const ref = r.tickets.get(id).ref;
  const f = resolveRunFile(qaRoot(), ref, run, file);
  const base = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
  if (!f) return new Response(QA_GONE, { status: 404, headers: { ...base, "content-type": "text/plain; charset=utf-8" } });

  const range = parseRange(req.headers.get("range"), f.size);
  if (range === "unsatisfiable") return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${f.size}` } });

  const headers: Record<string, string> = {
    ...base,
    "content-type": f.type,
    "accept-ranges": "bytes",
    "content-disposition": `inline; filename="${file}"`,
    ...(f.type.startsWith("text/html") ? { "content-security-policy": PAGE_CSP } : {}),
  };
  const { start, end } = range ?? { start: 0, end: f.size - 1 };
  headers["content-length"] = String(f.size === 0 ? 0 : end - start + 1);
  if (range) headers["content-range"] = `bytes ${start}-${end}/${f.size}`;
  if (f.size === 0) return new Response(null, { status: 200, headers });
  const body = Readable.toWeb(createReadStream(f.path, { start, end })) as unknown as ReadableStream;
  return new Response(body, { status: range ? 206 : 200, headers });
});
