// t120: nobody closes a ticket any more, so a finished review ticket waits in "Te espera" (waiting_andres) instead of
// closing. A new head from the PR's author must wake it like it woke a closed one: waiting_claude, the same
// ticket.reopened { ref, repo, pr, oldHead, newHead } wake, from the GitHub poll, from `review open` and from the
// sandbox push. A review that is `approving` (its salida is in flight) is left alone; closed tickets behave as before.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../db/sqlite";
import { TransitionError } from "../db/util";
import { transitionTicket } from "../domain/ticket-machine";
import { ingestTick, initialIngestState, type IngestState } from "../integrations/github-ingest";
import { fakeGh, http, path, type Handler } from "../integrations/test/fake-gh";
import { createRepos, type Repos } from "./index";

const T0 = new Date("2026-11-03T10:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);
const DAY = 86_400_000;
const PR = { repo: "acme/scout", pr: 60 };

let r: Repos;
let ref: string;
let reviewId: string;

const wakes = () =>
  (r.db.prepare("SELECT session_id, payload FROM wake_events WHERE kind = 'ticket.reopened' ORDER BY id").all() as { session_id: string; payload: string }[]).map((w) => ({
    session: w.session_id,
    ...(JSON.parse(w.payload) as Record<string, unknown>),
  }));
/** The reviewer finished its pass: the one-line "Terminado:" note with --ask leaves the ticket in Te espera. */
const finish = (ms: number) => r.tickets.addMessage(ref, { author: "claude", body: "Terminado: aprobada", ask: true }, at(ms));

beforeEach(() => {
  r = createRepos(openDb(":memory:"));
  r.sessions.touch({ id: "lead" }, T0);
  ref = r.tickets.create({ direction: "andres_asks", title: "Revisa el PR 60", ownerSession: "lead", project: "scout" }, T0).ref;
  r.tickets.transition(ref, { type: "claim" }, "lead", at(1));
  reviewId = r.reviews.open(ref, { ...PR, sha: "aaa111" }, at(2)).id;
  r.reviews.upsertFinding(ref, { ...PR, label: "nit", summary: "Naming", sha: "aaa111" }, at(3));
});

describe("ticket machine: review_push", () => {
  it("hands a closed ticket or one in Te espera to Claude with the ticket.reopened wake", () => {
    for (const from of ["closed", "waiting_andres"] as const) {
      expect(transitionTicket(from, { type: "review_push" })).toEqual({ ok: true, status: "waiting_claude", wake: "ticket.reopened" });
    }
  });

  it("refuses every other status", () => {
    for (const from of ["waiting_claude", "working", "paused", "ongoing"] as const) {
      expect(transitionTicket(from, { type: "review_push" }).ok).toBe(false);
    }
  });

  it("a plain reopen still only applies to a closed ticket", () => {
    expect(transitionTicket("waiting_andres", { type: "reopen" }).ok).toBe(false);
  });
});

describe("noteHead on a ticket left in Te espera", () => {
  it("wakes it: waiting_claude, the same ticket.reopened wake, the findings and the reviewed head untouched", () => {
    finish(1000);
    expect(r.tickets.get(ref).status).toBe("waiting_andres");
    const res = r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(2000));
    expect(res).toEqual({ reopened: true, oldHead: "aaa111", newHead: "bbb222" });
    expect(r.tickets.get(ref)).toMatchObject({ status: "waiting_claude", closedAt: null });
    expect(wakes()).toEqual([{ session: "lead", ref, repo: "acme/scout", pr: 60, oldHead: "aaa111", newHead: "bbb222" }]);
    const rev = r.reviews.get(reviewId);
    expect(rev).toMatchObject({ headSha: "aaa111", seenHead: "bbb222" });
    expect(rev.findings).toMatchObject([{ n: 1, state: "open" }]);
  });

  it("the card follows the ticket: Esperando -> En curso", () => {
    finish(1000);
    const card = r.tasks.create({ title: "acme/scout#60", source: "github", station: "waiting" }, at(1000));
    r.db.prepare("UPDATE tickets SET task_id = ? WHERE ref = ?").run(card.id, ref);
    r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(2000));
    expect(r.tasks.get(card.id).station).toBe("doing");
  });

  it("wakes once per head: the same head again is a no-op, a newer head wakes again", () => {
    finish(1000);
    expect(r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(2000)).reopened).toBe(true);
    finish(3000);
    expect(r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(4000)).reopened).toBe(false);
    expect(r.tickets.get(ref).status).toBe("waiting_andres");
    expect(r.reviews.noteHead(PR.repo, PR.pr, "ccc333", {}, at(5000)).reopened).toBe(true);
    expect(wakes()).toHaveLength(2);
  });

  it("the reviewed head is not a new head", () => {
    finish(1000);
    expect(r.reviews.noteHead(PR.repo, PR.pr, "aaa111", {}, at(2000)).reopened).toBe(false);
    expect(r.tickets.get(ref).status).toBe("waiting_andres");
    expect(wakes()).toEqual([]);
  });

  it("a push by Andrés or a bot (ignore) is recorded and never wakes it", () => {
    finish(1000);
    expect(r.reviews.noteHead(PR.repo, PR.pr, "bbb222", { ignore: true }, at(2000)).reopened).toBe(false);
    expect(r.reviews.get(reviewId).seenHead).toBe("bbb222");
    expect(r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(3000)).reopened).toBe(false);
    expect(r.tickets.get(ref).status).toBe("waiting_andres");
    expect(wakes()).toEqual([]);
  });

  it("is not an Andrés interaction", () => {
    finish(1000);
    r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(2000));
    expect(r.lastInteractionAt()).toBeNull();
  });

  it("leaves working, waiting_claude and paused tickets alone and does not record the head", () => {
    for (const to of ["waiting_claude", "working", "paused", "ongoing"] as const) {
      r.db.prepare("UPDATE tickets SET status = ? WHERE ref = ?").run(to, ref);
      expect(r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(1000)).reopened).toBe(false);
      expect(r.tickets.get(ref).status).toBe(to);
    }
    expect(r.reviews.get(reviewId).seenHead).toBe("");
  });

  it("leaves a review that is approving alone (its salida is in flight)", () => {
    const rev = r.reviews.get(reviewId);
    r.reviews.action(rev.id, { action: "approve_anyway" }, at(500));
    expect(r.reviews.get(reviewId).state).toBe("approving");
    r.db.prepare("UPDATE tickets SET status = 'waiting_andres' WHERE ref = ?").run(ref);
    expect(r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(1000)).reopened).toBe(false);
    expect(r.tickets.get(ref).status).toBe("waiting_andres");
    expect(r.reviews.get(reviewId).seenHead).toBe("");
    expect(wakes()).toEqual([]);
  });

  it("a closed ticket behaves as before", () => {
    r.tickets.transition(ref, { type: "close", by: "andres" }, undefined, at(1000));
    expect(r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(2000))).toEqual({ reopened: true, oldHead: "aaa111", newHead: "bbb222" });
    expect(r.tickets.get(ref).status).toBe("waiting_claude");
    expect(wakes()).toHaveLength(1);
  });

  it("still needs a sha", () => {
    finish(1000);
    expect(() => r.reviews.noteHead(PR.repo, PR.pr, " ", {}, T0)).toThrow(TransitionError);
  });
});

describe("review open at a new head", () => {
  it("wakes a ticket left in Te espera; the same head does not", () => {
    finish(1000);
    r.reviews.open(ref, { ...PR, sha: "aaa111" }, at(2000));
    expect(r.tickets.get(ref).status).toBe("waiting_andres");
    const rev = r.reviews.open(ref, { ...PR, sha: "bbb222" }, at(3000));
    expect(rev).toMatchObject({ headSha: "bbb222", seenHead: "bbb222" });
    expect(r.tickets.get(ref).status).toBe("waiting_claude");
    expect(wakes()).toEqual([{ session: "lead", ref, repo: "acme/scout", pr: 60, oldHead: "aaa111", newHead: "bbb222" }]);
    // the poll then sees the head the reviewer already took: nothing
    finish(4000);
    expect(r.reviews.noteHead(PR.repo, PR.pr, "bbb222", {}, at(5000)).reopened).toBe(false);
  });

  it("does not wake a ticket in Te espera while the review is approving", () => {
    r.reviews.action(reviewId, { action: "approve_anyway" }, at(500));
    r.db.prepare("UPDATE tickets SET status = 'waiting_andres' WHERE ref = ?").run(ref);
    r.reviews.open(ref, { ...PR, sha: "bbb222" }, at(1000));
    expect(r.tickets.get(ref).status).toBe("waiting_andres");
    expect(wakes()).toEqual([]);
  });
});

describe("sandbox push", () => {
  it("simulatePush wakes a ticket left in Te espera exactly like a real push", () => {
    finish(1000);
    const res = r.reviews.simulatePush(ref, "ddd444", at(2000));
    expect(res).toMatchObject({ ticket: ref, ...PR, reopened: true, oldHead: "aaa111", newHead: "ddd444" });
    expect(r.tickets.get(ref).status).toBe("waiting_claude");
    expect(wakes()).toHaveLength(1);
  });
});

describe("watched (the poll's query)", () => {
  it("lists closed tickets and tickets left in Te espera with a reviewed head, never working ones or approving reviews", () => {
    expect(r.reviews.watched(at(1000))).toEqual([]); // the ticket is working: nothing to watch yet
    finish(1000);
    expect(r.reviews.watched(at(2000))).toEqual([{ repo: "acme/scout", pr: 60, headSha: "aaa111", seenHead: "" }]);
    r.db.prepare("UPDATE tickets SET status = 'working' WHERE ref = ?").run(ref);
    expect(r.reviews.watched(at(3000))).toEqual([]);
    r.tickets.transition(ref, { type: "close", by: "andres" }, undefined, at(4000));
    expect(r.reviews.watched(at(5000))).toEqual([{ repo: "acme/scout", pr: 60, headSha: "aaa111", seenHead: "" }]);
    // closed ones keep today's window; watchedClosed itself is unchanged
    expect(r.reviews.watchedClosed(at(5000))).toHaveLength(1);
    expect(r.reviews.watched(at(31 * DAY))).toEqual([]);
  });

  it("skips an approving review and a ticket left in Te espera for over 30 days", () => {
    finish(1000);
    expect(r.reviews.watched(at(31 * DAY))).toEqual([]);
    r.reviews.action(reviewId, { action: "approve_anyway" }, at(1500));
    r.db.prepare("UPDATE tickets SET status = 'waiting_andres', updated_at = ? WHERE ref = ?").run(at(2000).toISOString(), ref);
    expect(r.reviews.watched(at(3000))).toEqual([]);
  });
});

describe("the GitHub poll (syncReviewHeads) wakes a ticket left in Te espera", () => {
  let st: IngestState;
  let head: string;
  let pusher: { login?: string; type?: string } | null;
  const pulls: Handler = (a) => {
    const p = path(a) ?? "";
    if (p === "repos/acme/scout/pulls/60") return http(200, {}, { state: "open", head: { sha: head }, user: { login: "dev1" } });
    if (p.startsWith("repos/acme/scout/commits/")) return http(200, {}, { author: pusher, committer: { login: "web-flow" } });
    return undefined;
  };
  const notif: Handler = (a) => (path(a)?.startsWith("/notifications") ? http(200, { "Last-Modified": "Tue, 03 Nov 2026 15:00:30 GMT" }, []) : undefined);
  const noSearch: Handler = (a) => (path(a)?.startsWith("search/issues") ? http(200, {}, { total_count: 0, incomplete_results: false, items: [] }) : undefined);
  const tick = (gh: ReturnType<typeof fakeGh>, ms: number) => ingestTick(r, gh.run, st, { now: at(ms), force: true, login: "acorrea-designli" });

  beforeEach(() => {
    st = initialIngestState(r.sources.get("github"));
    head = "new2";
    pusher = { login: "dev1", type: "User" };
    finish(1000);
  });

  it("hands the ticket to Claude when the author pushes, once per head across polls", async () => {
    const gh = fakeGh(notif, noSearch, pulls);
    expect((await tick(gh, 60_000)).heads).toEqual({ checked: 1, reopened: 1, ignored: 0 });
    expect(r.tickets.get(ref).status).toBe("waiting_claude");
    expect(wakes()).toEqual([{ session: "lead", ref, repo: "acme/scout", pr: 60, oldHead: "aaa111", newHead: "new2" }]);
    // woken ticket: not watched any more
    expect((await tick(gh, 120_000)).heads).toEqual({ checked: 0, reopened: 0, ignored: 0 });
    // finished again at the same head: no second wake and the commit is not fetched again
    finish(130_000);
    expect((await tick(gh, 180_000)).heads).toEqual({ checked: 1, reopened: 0, ignored: 0 });
    expect(wakes()).toHaveLength(1);
    expect(gh.calls.filter((c) => path(c.args)?.includes("/commits/"))).toHaveLength(1);
  });

  it("ignores a push by Andrés himself or by a bot, and leaves the ticket in Te espera", async () => {
    const gh = fakeGh(notif, noSearch, pulls);
    pusher = { login: "acorrea-designli", type: "User" };
    expect((await tick(gh, 60_000)).heads).toEqual({ checked: 1, reopened: 0, ignored: 1 });
    head = "new3";
    pusher = { login: "dependabot[bot]", type: "Bot" };
    expect((await tick(gh, 120_000)).heads).toEqual({ checked: 1, reopened: 0, ignored: 1 });
    expect(r.tickets.get(ref).status).toBe("waiting_andres");
    expect(wakes()).toEqual([]);
  });
});
