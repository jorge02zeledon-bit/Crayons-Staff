import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { ClockPanel } from "@/components/ClockPanel";

export const metadata: Metadata = { title: "My hours" };
export const dynamic = "force-dynamic";

/** The teacher's own time, read-only: today's badge scans and the hours so far this week. */
export default async function ClockPage() {
  const session = await getSession();
  if (!session) redirect("/schedule?next=/clock");
  return (
    <main className="page">
      <header className="topbar">
        <a className="btn btn-sm btn-ghost" href="/schedule">‹ My schedule</a>
        <h1 className="title" style={{ fontSize: 20 }}>My hours</h1>
      </header>
      <ClockPanel />
    </main>
  );
}
