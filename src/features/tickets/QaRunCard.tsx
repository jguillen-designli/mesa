"use client";
// The QA run card and its list (t123, phone video t124), shared by the ticket's "Grabaciones QA" block (QaRuns.tsx) and the
// Grabaciones page (src/features/grabaciones, t125): the same card, the same actions, the same urls. On the Mac, Abrir opens the
// run's page (or its video, the mp4 when there is one) in a new tab, Ver en Finder reveals it, and each scenario opens the video
// at its start. On the phone (t124) only the run's video crosses the tunnel: Ver plays it inline (a new tab could lose the Access
// and mesa_token cookies of an installed iOS app), Descargar saves it, Compartir opens the share sheet, and a scenario seeks the
// inline video. A run without a video keeps "Solo en el Mac".
import { useReducer, useRef, useState, useSyncExternalStore } from "react";
import { useToast } from "@/components/ui/interactive";
import { isMacHostname, mmss, qaDownloadName, qaDownloadUrl, qaFileUrl, qaShareTitle, qaVideoType, runDateLabel, verdictLabel, type QaRun } from "@/lib/domain/qa";
import { canShareVideo, fetchVideoFile, shareLabel, shareReducer, shareTapAction, shareVideoFile } from "@/lib/domain/qa-share";
import { ticketApi } from "./api";

const errorText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

/** A ticket's runs: the latest open, the older ones under "Ejecuciones anteriores (n)". Nothing when there are none. */
export function QaRunList({ ticketRef, runs, readOnly }: { ticketRef: string; runs: QaRun[]; readOnly?: boolean }) {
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
  const card = (r: QaRun) => <QaRunCard key={r.run} ticketRef={ticketRef} run={r} onMac={onMac} onReveal={() => void reveal(r.run)} readOnly={readOnly} />;
  return (
    <>
      {card(latest!)}
      {older.length ? (
        <details className="tk-qa-old">
          <summary>Ejecuciones anteriores ({older.length})</summary>
          {older.map(card)}
        </details>
      ) : null}
    </>
  );
}

export function QaRunCard({ ticketRef, run, onMac, onReveal, readOnly }: { ticketRef: string; run: QaRun; onMac: boolean; onReveal: () => void; readOnly?: boolean }) {
  // readOnly (t125): a folder that is not a Mesa ticket's ref. Every file and Finder route resolves the ticket first, so nothing here
  // could work (or, for a name that is a ticket's id, would serve that ticket's folder): the facts and the scenarios, no action, no url.
  const live = !readOnly;
  const open = !live ? null : run.hasIndex ? "index.html" : (run.video?.name ?? null);
  const none = live && !run.video && !run.hasIndex;
  const [watching, setWatching] = useState(false);
  const videoEl = useRef<HTMLVideoElement>(null);
  const pendingSeek = useRef<number | null>(null);
  const video = live ? run.video : null;
  // A scenario row seeks the inline video; when it is not open yet (or has not loaded) the seek waits for its metadata.
  const seek = (start: number) => {
    const v = videoEl.current;
    if (v && v.readyState >= 1) v.currentTime = start;
    else {
      pendingSeek.current = start;
      setWatching(true);
    }
    v?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  };
  const onMetadata = () => {
    const v = videoEl.current;
    if (v && pendingSeek.current !== null) {
      v.currentTime = pendingSeek.current;
      pendingSeek.current = null;
      v.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  };
  return (
    <article className="tk-qa-run">
      <div className="tk-qa-head">
        <time dateTime={run.date}>{runDateLabel(run.date)}</time>
        <code title="Commit probado">{run.sha}</code>
        {run.tag ? <span className="chip plain">{run.tag}</span> : null}
        <span className={`tk-qa-v ${run.verdict ?? "none"}`}>{verdictLabel(run.verdict)}</span>
        {none ? <span className="tk-qa-none">Sin vídeo</span> : null}
        {live && !onMac && !video && !none ? <span className="tk-qa-none">Solo en el Mac</span> : null}
        {!live ? null : onMac ? (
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
        ) : video ? (
          <span className="tk-qa-acts">
            <button type="button" className="btn sm" aria-pressed={watching} onClick={() => setWatching((w) => !w)}>
              {watching ? "Ocultar" : "Ver"}
            </button>
            <a className="btn sm" href={qaDownloadUrl(ticketRef, run.run, video.name)} download={qaDownloadName(ticketRef, run.run, video.name)}>
              Descargar
            </a>
            <ShareButton key={video.name} ticketRef={ticketRef} run={run} file={video.name} />
          </span>
        ) : null}
      </div>
      {!onMac && video && watching ? (
        <video ref={videoEl} className="tk-qa-video" controls playsInline preload="metadata" src={qaFileUrl(ticketRef, run.run, video.name)} onLoadedMetadata={onMetadata} />
      ) : null}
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
                {onMac && video ? (
                  <a href={qaFileUrl(ticketRef, run.run, video.name, s.start)} target="_blank" rel="noopener">
                    {row}
                  </a>
                ) : video ? (
                  <button type="button" onClick={() => seek(s.start)}>
                    {row}
                  </button>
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

/**
 * Compartir, in two taps (t124): the first reads the video into memory with progress ("Preparando… 45 %"), the next one calls
 * navigator.share({ files }) as the first thing it does, because iOS drops the tap's user activation when a fetch of several MB
 * sits between the tap and share(). Shown only when this browser can share a file of the video's type. The fetch runs in the page,
 * not in a new tab: an installed iOS app has a cookie jar of its own.
 */
function ShareButton({ ticketRef, run, file }: { ticketRef: string; run: QaRun; file: string }) {
  const toast = useToast();
  const type = qaVideoType(file) ?? "video/mp4";
  const name = qaDownloadName(ticketRef, run.run, file);
  const canShare = useSyncExternalStore(
    () => () => {},
    () => canShareVideo(navigator, name, type),
    () => false,
  );
  const [state, dispatch] = useReducer(shareReducer, { step: "idle" });
  const blob = useRef<File | null>(null);
  if (!canShare) return null;
  const tap = async () => {
    const action = shareTapAction(state);
    if (action === "share" && blob.current) {
      try {
        await shareVideoFile(navigator, blob.current, qaShareTitle(ticketRef, run.date));
      } catch (e) {
        toast({ text: `No se pudo compartir: ${errorText(e)}` });
      }
    } else if (action === "prepare") {
      dispatch({ type: "start" });
      try {
        blob.current = await fetchVideoFile(qaFileUrl(ticketRef, run.run, file), name, type, (pct) => dispatch({ type: "progress", pct }));
        dispatch({ type: "done" });
      } catch (e) {
        dispatch({ type: "failed" });
        toast({ text: `No se pudo descargar: ${errorText(e)}` });
      }
    }
  };
  return (
    <button type="button" className="btn sm" aria-busy={state.step === "preparing"} onClick={() => void tap()}>
      {shareLabel(state)}
    </button>
  );
}
