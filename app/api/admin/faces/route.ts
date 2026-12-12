import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/session";
import { findTeacher, loadState } from "@/lib/schedule";
import { addSample, allProfiles, isDescriptor, removeProfile } from "@/lib/faces";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET: every enrolled person's descriptors (admins only). */
export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const s = await loadState();
  const names = Object.fromEntries(s.teachers.map((t) => [t.id, t.name]));
  const profiles = (await allProfiles()).map((p) => ({ ...p, name: names[p.teacherId] || `${(s.settings.formerStaff || {})[p.teacherId] || "Someone"} (no longer on staff)`, orphan: !names[p.teacherId] }));
  return NextResponse.json({ profiles });
}

/** POST { teacherId, descriptor: number[128] }: enroll one sample. */
export async function POST(request: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const b = await request.json().catch(() => ({}));
  const s = await loadState();
  const t = findTeacher(s, String(b.teacherId || ""));
  if (!t) return NextResponse.json({ error: "Pick a person from the staff list." }, { status: 400 });
  if (!isDescriptor(b.descriptor)) return NextResponse.json({ error: "No face descriptor was sent." }, { status: 400 });
  const p = await addSample(t.id, b.descriptor);
  return NextResponse.json({ ok: true, teacherId: p.teacherId, samples: p.samples.length });
}

/** DELETE { teacherId }: forget a person's face. */
export async function DELETE(request: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const b = await request.json().catch(() => ({}));
  const ok = await removeProfile(String(b.teacherId || ""));
  return NextResponse.json({ ok });
}
