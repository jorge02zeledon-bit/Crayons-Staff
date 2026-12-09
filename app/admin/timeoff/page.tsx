import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Core from "@/public/s/core.js";
import { canManage } from "@/lib/session";
import { loadState } from "@/lib/schedule";
import { allRequests } from "@/lib/timeoff";
import { TimeOffAdmin } from "@/components/TimeOffAdmin";

export const metadata: Metadata = { title: "Time-off requests" };
export const dynamic = "force-dynamic";

/** Approve or deny time-off requests; shows published shifts that fall on the requested days. */
export default async function TimeOffAdminPage() {
  if (!(await canManage())) redirect("/schedule?next=/admin/timeoff");
  const state = await loadState();
  const names = Object.fromEntries(state.teachers.map((t) => [t.id, t.name]));
  const requests = await allRequests();
  // Published shifts on the requested days, per request.
  const shiftsOn: Record<string, number> = {};
  for (const r of requests) {
    if (r.status !== "pending") continue;
    shiftsOn[r.id] = state.assignments.filter((a) => {
      const v = Core.teacherView(a) as { teacherId?: string; date?: string } | null;
      return !!v && v.teacherId === r.teacherId && !!v.date && v.date >= r.from && v.date <= r.to;
    }).length;
  }
  return (
    <main className="page">
      <header className="topbar">
        <a className="btn btn-sm btn-ghost" href="/schedule#admin-menu">‹ Admin</a>
        <h1 className="title" style={{ fontSize: 20 }}>Time-off requests</h1>
        <a className="btn btn-sm btn-ghost" href="/timeoff">My own</a>
      </header>
      <TimeOffAdmin names={names} shiftsOn={shiftsOn} />
    </main>
  );
}
