import { NextResponse } from "next/server";
import { getSession, isManager } from "@/lib/session";
import { loadState, saveState, teacherView, validateIncoming, type ScheduleState } from "@/lib/schedule";
import { storageMode } from "@/lib/store";
import { notifyPublished } from "@/lib/notify";
import { allRequests, approvedRanges } from "@/lib/timeoff";
import { pruneProfiles } from "@/lib/faces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/state: the schedule document. Admins get everything; teachers get their published view. */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const s = await loadState();
  const timeOff = approvedRanges(await allRequests().catch(() => []));
  const pendingCount = isManager(session.role) ? (await allRequests().catch(() => [])).filter((r) => r.status === "pending").length : 0;
  if (isManager(session.role)) return NextResponse.json({ me: session.teacherId, role: session.role, state: s, storage: storageMode(), timeOff, pendingTimeOff: pendingCount });
  return NextResponse.json({ me: session.teacherId, role: "teacher", state: teacherView(s, session.teacherId), storage: storageMode(), timeOff: timeOff.filter((r) => r.teacherId === session.teacherId) });
}

/** PUT /api/state: admins save the whole document (the schedule builder works on it in the browser). */
export async function PUT(request: Request) {
  const session = await getSession();
  if (!session || !isManager(session.role)) return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const incoming = await request.json().catch(() => null);
  if (!validateIncoming(incoming)) return NextResponse.json({ error: "That does not look like a schedule document." }, { status: 400 });
  const current = await loadState();
  // Badge codes: admins may assign one (e.g. a plastic card's number); otherwise keep the server's.
  const badges = new Map(current.teachers.map((t) => [t.id, t.badgeCode]));
  const seen = new Set<string>();
  const teachers = incoming.teachers.map((t) => {
    const wanted = String(t.badgeCode || "").trim().toUpperCase();
    let code = wanted || badges.get(t.id) || "";
    if (!code || seen.has(code)) code = badges.get(t.id) && !seen.has(badges.get(t.id)!) ? badges.get(t.id)! : "";
    if (code) seen.add(code);
    return { ...t, badgeCode: code || undefined };
  });
  const next: ScheduleState = { ...incoming, teachers };
  // The signed-in admin must stay an active admin, and a schedule admin cannot change anyone's role to full admin (or their own).
  const me = next.teachers.find((t) => t.id === session.teacherId);
  if (!me || !isManager(me.role) || me.active === false) return NextResponse.json({ error: "You cannot remove your own admin access." }, { status: 400 });
  if (session.role === "scheduler") {
    const before = new Map(current.teachers.map((t) => [t.id, t.role]));
    const promoted = next.teachers.find((t) => t.role === "admin" && before.get(t.id) !== "admin");
    if (promoted) return NextResponse.json({ error: "Only a full admin can make someone a full admin." }, { status: 403 });
    if (me.role !== before.get(me.id)) return NextResponse.json({ error: "You cannot change your own role." }, { status: 403 });
  }
  await saveState(next);
  // A removed person's face signature goes with them.
  if (next.teachers.length < current.teachers.length) { try { await pruneProfiles(new Set(next.teachers.map((t) => t.id))); } catch { /* best effort */ } }
  // Tell people whose published shifts changed (the mobile app's push notifications).
  let notified: { people: number; devices: number } = { people: 0, devices: 0 };
  try { const r = await notifyPublished(current, next); notified = { people: r.people, devices: r.devices }; } catch { /* never block saving on push */ }
  return NextResponse.json({ ok: true, savedAt: new Date().toISOString(), notified });
}
