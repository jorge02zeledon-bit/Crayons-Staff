import { NextResponse } from "next/server";
import { kioskUnlocked } from "@/lib/session";
import { isDescriptor } from "@/lib/faces";
import { matchDescriptor, PUNCH_DISTANCE } from "@/lib/face-match";
import { findTeacher, loadState } from "@/lib/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/kiosk/face { descriptor }: who is this? The kiosk sends the face signature it computed
 * on the tablet; the server compares it with enrolled staff and answers with the person's badge
 * code so the normal kiosk flow (state, buttons, punch) can take over. Unlocked tablets only.
 */
export async function POST(request: Request) {
  if (!(await kioskUnlocked())) return NextResponse.json({ error: "This tablet is locked. Unlock it with the kiosk password." }, { status: 403 });
  const b = await request.json().catch(() => ({}));
  if (!isDescriptor(b.descriptor)) return NextResponse.json({ error: "No face signature was sent." }, { status: 400 });
  const m = await matchDescriptor(b.descriptor);
  const s = await loadState();
  const closest = m.profile ? findTeacher(s, m.profile.teacherId)?.name || null : null;
  if (!m.profile || m.distance >= PUNCH_DISTANCE) return NextResponse.json({ match: false, distance: m.distance, closest });
  const t = findTeacher(s, m.profile.teacherId);
  if (!t || t.active === false || !t.badgeCode) return NextResponse.json({ match: false, distance: m.distance });
  return NextResponse.json({ match: true, teacher: { id: t.id, name: t.name }, badgeCode: t.badgeCode, distance: m.distance });
}
