// Grabaciones (t125): every ticket's QA recordings on this Mac in one page. Scanned on the server from MESA_QA_RECORDINGS on each load
// (nothing is registered, a run the daily job deleted disappears). The actions are the ticket view's: the file route and Finder route
// of /api/tickets/<ref>/qa/<run>, with their own access rules.
import type { Metadata } from "next";
import { RecordingsView } from "@/features/grabaciones/RecordingsView";
import { loadRecordings } from "@/features/grabaciones/read";
import { repos } from "@/lib/repo";
import "@/features/tickets/tickets.css";
import "@/features/grabaciones/grabaciones.css";

export const metadata: Metadata = { title: "Grabaciones" };
export const dynamic = "force-dynamic";

export default function GrabacionesPage() {
  return <RecordingsView data={loadRecordings(repos())} />;
}
