// t120: only Andrés closes a ticket. POST /api/tickets/:id/transition refuses `close` when it comes from Claude (the CLI,
// `x-mesa-client: cli`, or an explicit `by: "claude"`) with a 403 that names the call to use instead; the board's close
// (`by: "andres"`, or no `by` and no CLI header) still works. Other CLI events are untouched.
import { beforeEach, describe, expect, it } from "vitest";
import { POST as TRANSITION } from "@/app/api/tickets/[id]/transition/route";
import { openDb } from "../db/sqlite";
import { createRepos, type Repos } from "../repo";

const g = globalThis as unknown as { __mesaRepos?: Repos };
let r: Repos;
beforeEach(() => {
  r = createRepos(openDb(":memory:"));
  g.__mesaRepos = r;
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (ref: string, body: object, cli = false) =>
  TRANSITION(
    new Request(`http://local/api/tickets/${ref}/transition`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(cli ? { "x-mesa-client": "cli" } : {}) },
      body: JSON.stringify(body),
    }),
    ctx(ref),
  );
const open = () => {
  const t = r.tickets.create({ direction: "andres_asks", title: "Pide algo", ownerSession: "lead" });
  r.tickets.transition(t.ref, { type: "claim" });
  return t.ref;
};

describe("ticket close by Claude is refused", () => {
  it("the CLI's close (by: claude) gets a 403 that names the --ask call, and the ticket stays open", async () => {
    const ref = open();
    const res = await post(ref, { event: "close", by: "claude" }, true);
    expect(res.status).toBe(403);
    const err = ((await res.json()) as { error: { code: string; message: string } }).error;
    expect(err.code).toBe("forbidden");
    expect(err.message).toContain("mesa ticket reply <ref> --body - --ask");
    expect(err.message).toContain("Terminado:");
    expect(r.tickets.get(ref).status).not.toBe("closed");
  });

  it("a close with the CLI header and no `by` counts as Claude's and is refused too", async () => {
    const ref = open();
    expect((await post(ref, { event: "close" }, true)).status).toBe(403);
    expect(r.tickets.get(ref).status).not.toBe("closed");
  });

  it("an explicit `by: claude` without the header is refused", async () => {
    const ref = open();
    expect((await post(ref, { event: "close", by: "claude" })).status).toBe(403);
    expect(r.tickets.get(ref).status).not.toBe("closed");
  });

  it("the board's close (by: andres, or no `by` and no CLI header) closes the ticket and its card goes to Hecho", async () => {
    const a = open();
    expect((await post(a, { event: "close", by: "andres" })).status).toBe(200);
    expect(r.tickets.get(a).status).toBe("closed");
    const b = open();
    expect((await post(b, { event: "close" })).status).toBe(200);
    expect(r.tickets.get(b).status).toBe("closed");
  });

  it("other events from the CLI are unchanged: claim and reopen still work", async () => {
    const t = r.tickets.create({ direction: "andres_asks", title: "Otro", ownerSession: "lead" });
    expect((await post(t.ref, { event: "claim", session: "lead" }, true)).status).toBe(200);
    r.tickets.transition(t.ref, { type: "close", by: "andres" });
    expect((await post(t.ref, { event: "reopen", by: "claude" }, true)).status).toBe(200);
    expect(r.tickets.get(t.ref).status).toBe("waiting_claude");
  });

  it("repo-internal closes are unchanged (fold closes the folded ticket)", () => {
    const primary = r.tickets.create({ direction: "andres_asks", title: "Principal", ownerSession: "lead" });
    const other = r.tickets.create({ direction: "andres_asks", title: "Otro", ownerSession: "lead" });
    r.tickets.fold(primary.ref, { from: [other.ref], why: "mismo tema" });
    expect(r.tickets.get(other.ref).status).toBe("closed");
  });
});
