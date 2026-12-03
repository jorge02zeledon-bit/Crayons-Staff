import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/session";
import { loadState } from "@/lib/schedule";
import { Skynet } from "@/components/Skynet";

export const metadata: Metadata = { title: "Skynet (beta)" };
export const dynamic = "force-dynamic";

/** Office-only face recognition trial. Reached from the hidden square next to the school name. */
export default async function SkynetPage() {
  if (!(await isAdmin())) redirect("/schedule?next=/admin/skynet");
  const state = await loadState();
  const people = state.teachers.filter((t) => t.active !== false).map((t) => ({ id: t.id, name: t.name }));
  return (
    <main className="page skynet-page">
      <header className="topbar"><a className="btn btn-sm btn-ghost" href="/schedule#admin-menu">‹ Admin</a><h1 className="title" style={{ fontSize: 20 }}>Skynet <span className="badge badge-draft">beta</span></h1></header>
      <Skynet people={people} />
    </main>
  );
}
