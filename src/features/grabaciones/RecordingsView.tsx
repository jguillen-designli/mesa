// Grabaciones (t125): every ticket's QA runs on this Mac, one group per ticket, the ticket with the newest run first. A server
// component: it draws the headings and hands each ticket's runs to the card the ticket view uses (QaRunCard.tsx), so the actions and
// the access rules are the same ones (Abrir and Ver en Finder on the Mac; Ver, Descargar and Compartir on the phone).
import Link from "next/link";
import { QaRunList } from "@/features/tickets/QaRunCard";
import type { RecordingsData } from "./read";

export function RecordingsView({ data }: { data: RecordingsData }) {
  return (
    <div className="rec">
      <header className="rec-head">
        <h1>
          Grabaciones<span>Las ejecuciones QA de cada ticket, la más reciente primero</span>
        </h1>
      </header>
      {data.groups.length ? (
        data.groups.map((g) => (
          <section key={g.ref} className="tk-qa rec-group" aria-label={`Grabaciones de ${g.ref}`}>
            <h2 className="rec-h">
              {g.title === null ? g.ref : <Link href={`/tickets?t=${encodeURIComponent(g.ref)}`}>{`${g.ref} · ${g.title}`}</Link>}
            </h2>
            <QaRunList ticketRef={g.ref} runs={g.runs} />
          </section>
        ))
      ) : (
        <div className="rec-empty">
          <p>No hay grabaciones QA en este Mac.</p>
          <p>Las ejecuciones se borran a los 7 días.</p>
        </div>
      )}
    </div>
  );
}
