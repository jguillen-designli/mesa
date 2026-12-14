import path from "node:path";
import { error, json, route } from "@/lib/api/http";
import { isLocalRequest } from "@/lib/access";
import { QA_GONE, qaRoot, resolveRunTarget } from "@/lib/qa/recordings";
import { revealFile } from "@/lib/repo/reveal-file";

export const dynamic = "force-dynamic";

/**
 * POST /api/tickets/:id/qa/:run/reveal -> { opened: <name> } (t123, "Ver en Finder"). Shows the run's video selected in
 * Finder (the run folder when it has no video). José only, and only from the Mac Mesa runs on: the proxy refuses a
 * forwarded request (src/lib/access.ts) and this checks again, because it launches a program. The path is never taken from
 * the request: only the run's name, validated, under the ticket's own folder. Hook G10 keeps sessions off it.
 */
export const POST = route<{ id: string; run: string }>(async (req, r, { id, run }) => {
  if (!isLocalRequest(req.headers)) return error(403, "local_only", "only from the Mac Mesa runs on");
  const ref = r.tickets.get(id).ref;
  const target = resolveRunTarget(qaRoot(), ref, run);
  if (!target) return error(404, "not_found", QA_GONE);
  revealFile(target.path);
  return json({ opened: path.basename(target.path) });
});
