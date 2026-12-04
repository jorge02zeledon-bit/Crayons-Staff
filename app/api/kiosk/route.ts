import { NextResponse } from "next/server";
import { kioskUnlocked } from "@/lib/session";
import { allowedActions, localDate, localTime, newPunchId, zonedTimeMs, type Punch, type PunchType } from "@/lib/clock";
import { addPunch, SCHOOL_TZ, statusOf } from "@/lib/clock-store";
import { findByBadge, loadState, scheduledShift } from "@/lib/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: PunchType[] = ["in", "break_start", "break_end", "out"];
const SOURCES: Punch["source"][] = ["kiosk-qr", "kiosk-card", "kiosk-tap", "kiosk-face"];

/**
 * POST /api/kiosk { badgeCode }               -> who this is and what they can do
 * POST /api/kiosk { badgeCode, type, source } -> record a punch
 * The tablet must be unlocked (kiosk cookie) or an admin must be signed in on it.
 */
export async function POST(request: Request) {
  if (!(await kioskUnlocked())) return NextResponse.json({ error: "This tablet is locked. Unlock it with the kiosk password." }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  const code = String(body.badgeCode || "").replace(/^CS:/i, "").trim();
  if (!code) return NextResponse.json({ error: "No badge code." }, { status: 400 });
  const s = await loadState();
  const t = findByBadge(s, code);
  if (!t) return NextResponse.json({ error: "That badge is not recognized." }, { status: 404 });
  const status = await statusOf(t.id);
  if (!body.type) {
    return NextResponse.json({ teacher: { id: t.id, name: t.name }, tz: SCHOOL_TZ, ...status, allowed: allowedActions(status.state) });
  }
  const type = body.type as PunchType;
  if (!TYPES.includes(type)) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  if (!allowedActions(status.state).includes(type)) return NextResponse.json({ error: "That does not fit their current state. Scan again.", state: status.state }, { status: 409 });
  const source = SOURCES.includes(body.source) ? (body.source as Punch["source"]) : "kiosk-tap";
  const now = new Date().toISOString();
  await addPunch({ id: newPunchId(), teacherId: t.id, type, at: now, source });
  const after = await statusOf(t.id);
  // A factual line about the schedule: always on clock-out, and on clock-in only when it is after the scheduled start.
  let notice: string | null = null;
  if (type === "out" || type === "in") {
    const shift = scheduledShift(s, t.id, localDate(now, SCHOOL_TZ));
    if (shift && type === "out") notice = `Your shift is scheduled ${shift.label}. Paid time stops at ${shift.endLabel}.`;
    if (shift && type === "in" && new Date(now).getTime() >= zonedTimeMs(localDate(now, SCHOOL_TZ), shift.start, SCHOOL_TZ) + 60000) {
      notice = `Your shift is scheduled ${shift.label}. Clocked in at ${localTime(now, SCHOOL_TZ)}.`;
    }
  }
  return NextResponse.json({ ok: true, teacher: { id: t.id, name: t.name }, tz: SCHOOL_TZ, ...after, allowed: allowedActions(after.state), notice });
}
