import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { findTeacher, loadState } from "@/lib/schedule";
import { TimeOff } from "@/components/TimeOff";

export const metadata: Metadata = { title: "Time off" };
export const dynamic = "force-dynamic";

/** Ask for time off and see whether it was approved. */
export default async function TimeOffPage() {
  const session = await getSession();
  if (!session) redirect("/schedule?next=/timeoff");
  const state = await loadState();
  const t = findTeacher(state, session.teacherId);
  return (
    <main className="page">
      <header className="topbar">
        <a className="btn btn-sm btn-ghost" href="/schedule">‹ My schedule</a>
        <h1 className="title" style={{ fontSize: 20 }}>Time off</h1>
        {session.role === "admin" || session.role === "scheduler" ? <a className="btn btn-sm btn-outline" href="/admin/timeoff">Review requests</a> : null}
      </header>
      <TimeOff name={t?.name || ""} />
    </main>
  );
}
