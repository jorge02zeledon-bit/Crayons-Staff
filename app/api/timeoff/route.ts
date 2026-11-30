import { NextResponse } from "next/server";
import { getSession, isAdmin } from "@/lib/session";
import { loadState, findTeacher } from "@/lib/schedule";
import { allRequests, cancelRequest, createRequest, decideRequest, sortForList, validateNew } from "@/lib/timeoff";
import { sendPush } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fmtRange(from: string, to: string): string {
  const f = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return from === to ? f(from) : `${f(from)} to ${f(to)}`;
}

/** GET /api/timeoff: my requests (teacher) or everyone's (admin). */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const list = sortForList(await allRequests());
  const mine = session.role === "admin" ? list : list.filter((r) => r.teacherId === session.teacherId);
  return NextResponse.json({ requests: mine, role: session.role, me: session.teacherId });
}

/** POST /api/timeoff { from, to, kind, note }: ask for time off. */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json().catch(() => ({}));
  const v = validateNew(b);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  const r = await createRequest(session.teacherId, { from: v.from, to: v.to, kind: v.kind, note: v.note });
  // Tell the admins who have the app.
  const s = await loadState();
  const who = findTeacher(s, session.teacherId)?.name || "Someone";
  const admins = s.teachers.filter((t) => t.role === "admin" && t.active !== false).map((t) => t.id);
  sendPush(admins, { title: "Time-off request", body: `${who} asked for ${fmtRange(r.from, r.to)}.`, data: { url: "/admin/timeoff" } }).catch(() => {});
  return NextResponse.json({ ok: true, request: r });
}

/** PATCH /api/timeoff { id, status: approved|denied, reply } (admin), or { id, cancel: true } (own request). */
export async function PATCH(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const b = await request.json().catch(() => ({}));
  const id = String(b.id || "");
  if (!id) return NextResponse.json({ error: "Which request?" }, { status: 400 });
  if (b.cancel) {
    const r = await cancelRequest(id, session.teacherId);
    if (!r) return NextResponse.json({ error: "That request cannot be cancelled." }, { status: 409 });
    return NextResponse.json({ ok: true, request: r });
  }
  if (!(await isAdmin())) return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const status = b.status === "approved" || b.status === "denied" ? b.status : null;
  if (!status) return NextResponse.json({ error: "Approve or deny." }, { status: 400 });
  const r = await decideRequest(id, status, session.teacherId, String(b.reply ?? ""));
  if (!r) return NextResponse.json({ error: "Request not found." }, { status: 404 });
  sendPush([r.teacherId], {
    title: status === "approved" ? "Time off approved" : "Time off not approved",
    body: `${fmtRange(r.from, r.to)}${r.reply ? ": " + r.reply : ""}`,
    data: { url: "/timeoff" },
  }).catch(() => {});
  return NextResponse.json({ ok: true, request: r });
}
