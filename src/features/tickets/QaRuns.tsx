"use client";
// "Grabaciones QA" (t123): the ticket's QA runs, from MESA_QA_RECORDINGS/<ref>/<run>/ on the Mac. Abrir opens the run's
// page (or its video) in a new tab; Ver en Finder reveals it on the Mac; each scenario opens the video at its start.
// The files never leave the Mac, so a browser that is not on it gets the list and "Solo en el Mac", with no buttons or links.
import { useSyncExternalStore } from "react";
import { useToast } from "@/components/ui/interactive";
import { isMacHostname, mmss, qaFileUrl, runDateLabel, verdictLabel, type QaRun } from "@/lib/domain/qa";
import { ticketApi } from "./api";

export function QaRuns({ ticketRef, runs }: { ticketRef: string; runs: QaRun[] }) {
  // The buttons need this Mac (the files are on it, Finder opens on it): a browser on loopback only, as "Abrir carpeta" on a salida.
  const onMac = useSyncExternalStore(
    () => () => {},
    () => isMacHostname(window.location.hostname),
    () => false,
  );
  const toast = useToast();
  if (!runs.length) return null;
  const [latest, ...older] = runs;
  const reveal = async (run: string) => {
    try {
      await ticketApi.revealQaRun(ticketRef, run);
      toast({ text: "Abriendo Finder" });
    } catch (e) {
      toast({ text: e instanceof Error ? `No se pudo abrir: ${e.message}` : "No se pudo abrir" });
    }
  };
  const card = (r: QaRun) => <QaRunCard key={r.run} ticketRef={ticketRef} run={r} onMac={onMac} onReveal={() => void reveal(r.run)} />;
  return (
    <section className="tk-qa" aria-label="Grabaciones QA">
      <div className="k">Grabaciones QA</div>
      {card(latest!)}
      {older.length ? (
        <details className="tk-qa-old">
          <summary>Ejecuciones anteriores ({older.length})</summary>
          {older.map(card)}
        </details>
      ) : null}
      {!onMac ? <p className="tk-qa-note">Solo en el Mac</p> : null}
    </section>
  );
}

function QaRunCard({ ticketRef, run, onMac, onReveal }: { ticketRef: string; run: QaRun; onMac: boolean; onReveal: () => void }) {
  const open = run.hasIndex ? "index.html" : (run.video?.name ?? null);
  const none = !run.video && !run.hasIndex;
  return (
    <article className="tk-qa-run">
      <div className="tk-qa-head">
        <time dateTime={run.date}>{runDateLabel(run.date)}</time>
        <code title="Commit probado">{run.sha}</code>
        {run.tag ? <span className="chip plain">{run.tag}</span> : null}
        <span className={`tk-qa-v ${run.verdict ?? "none"}`}>{verdictLabel(run.verdict)}</span>
        {none ? <span className="tk-qa-none">Sin vídeo</span> : null}
        {onMac ? (
          <span className="tk-qa-acts">
            {open ? (
              <a className="btn sm" href={qaFileUrl(ticketRef, run.run, open)} target="_blank" rel="noopener">
                Abrir
              </a>
            ) : null}
            <button type="button" className="btn sm" onClick={onReveal}>
              Ver en Finder
            </button>
          </span>
        ) : null}
      </div>
      {run.scenarios.length ? (
        <ol className="tk-qa-sc">
          {run.scenarios.map((s, i) => {
            const row = (
              <>
                <time>{mmss(s.start)}</time>
                <span className="tk-qa-t">{s.title}</span>
                <b className={s.verdict}>{verdictLabel(s.verdict)}</b>
              </>
            );
            return (
              <li key={i}>
                {onMac && run.video ? (
                  <a href={qaFileUrl(ticketRef, run.run, run.video.name, s.start)} target="_blank" rel="noopener">
                    {row}
                  </a>
                ) : (
                  <div>{row}</div>
                )}
              </li>
            );
          })}
        </ol>
      ) : null}
    </article>
  );
}
