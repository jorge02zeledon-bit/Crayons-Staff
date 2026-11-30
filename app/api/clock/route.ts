import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { allowedActions, localDate, summarizeDays } from "@/lib/clock";
import { recentPunchesFor, SCHOOL_TZ, statusOf } from "@/lib/clock-store";
import { weekStart } from "@/lib/hours";
import { findTeacher, loadState, scheduledShift, scheduleLookup } from "@/lib/schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/clock: the signed-in person's current state and today's punches. */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const s = await loadState();
  const t = findTeacher(s, session.teacherId);
  const status = await statusOf(session.teacherId);
  // Hours worked so far this week (Monday to today), for the dashboard tile.
  const now = new Date();
  const ws = weekStart(localDate(now.toISOString(), SCHOOL_TZ));
  const recent = (await recentPunchesFor(session.teacherId, now)).filter((p) => localDate(p.at, SCHOOL_TZ) >= ws);
  const weekDays = summarizeDays(recent, SCHOOL_TZ, scheduleLookup(s));
  const weekWorkedMin = weekDays.reduce((n, d) => n + d.paidMin, 0); // paid time: breaks and anything outside the scheduled shift taken off
  const weekUnpaidMin = weekDays.reduce((n, d) => n + d.unpaidMin, 0);
  // Today's published shift, so the page can state when paid time ends.
  const shift = scheduledShift(s, session.teacherId, localDate(now.toISOString(), SCHOOL_TZ));
  const notice = shift ? `Your shift is scheduled ${shift.label}. Paid time stops at ${shift.endLabel}.` : null;
  return NextResponse.json({ teacher: t ? { id: t.id, name: t.name } : null, tz: SCHOOL_TZ, ...status, allowed: allowedActions(status.state), weekWorkedMin, weekUnpaidMin, shift, notice });
}

/** POST /api/clock: not offered. Time is recorded only by scanning a badge at the office kiosk. */
export async function POST() {
  return NextResponse.json({ error: "Clocking in and out is done by scanning your badge at the front office kiosk." }, { status: 405, headers: { Allow: "GET" } });
}
