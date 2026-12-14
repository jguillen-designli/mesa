"use client";
// "Grabaciones QA" (t123): the ticket's QA runs, from MESA_QA_RECORDINGS/<ref>/<run>/ on the Mac. The card and its actions are
// QaRunCard.tsx, shared with the Grabaciones page (t125).
import type { QaRun } from "@/lib/domain/qa";
import { QaRunList } from "./QaRunCard";

export function QaRuns({ ticketRef, runs }: { ticketRef: string; runs: QaRun[] }) {
  if (!runs.length) return null;
  return (
    <section className="tk-qa" aria-label="Grabaciones QA">
      <div className="k">Grabaciones QA</div>
      <QaRunList ticketRef={ticketRef} runs={runs} />
    </section>
  );
}
