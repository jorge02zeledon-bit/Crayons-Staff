import Core from "@/public/s/core.js";
import Seed from "@/public/s/seed.js";
import { getJSON, setJSON } from "./store";
import { newBadgeCode } from "./auth";

/**
 * The schedule document is the same JSON the prototype kept in localStorage:
 * { settings, positions, locations, teachers, assignments, ... }. Teachers see a
 * trimmed copy (no PINs, no drafts); admins see all of it. See public/s/
 * core.js for the logic and the README for the fields.
 */
export type Teacher = {
  id: string; name: string; role: "teacher" | "admin" | "scheduler"; usualArea: "preschool" | "elementary" | "both";
  usualPositionId: string; usualLocationId?: string; pin: string; active?: boolean; badgeCode?: string;
};
export type ScheduleState = {
  version: number; seedVersion?: number; seededWeekStart?: string; userEdited?: boolean;
  settings: Record<string, unknown> & { schoolName: string; adminName: string; adminPhone?: string; adminContact?: string; showDemoPins?: boolean; formerStaff?: Record<string, string> };
  positions: { id: string; label: string; area: string }[];
  classes?: { id: string; label: string; area: string }[];
  locations: { id: string; name: string; area: string; detail?: string }[];
  teachers: Teacher[];
  assignments: Record<string, unknown>[];
};

const KEY = "schedule:state";
export const SCHOOL_NAME = process.env.SCHOOL_NAME || "Crayons";

function freshState(): ScheduleState {
  const weekStart = Core.upcomingSchoolWeekStart(Core.todayISO());
  const s = Seed.buildSeed(weekStart, new Date().toISOString()) as ScheduleState;
  s.settings.schoolName = SCHOOL_NAME;
  s.settings.showDemoPins = process.env.NODE_ENV !== "production";
  return s;
}

/** Every person needs a badge code for the clock; older documents get them on load. */
/** Older documents predate class tags: give them the default list once. */
function ensureClasses(s: ScheduleState): boolean {
  if (Array.isArray(s.classes)) return false;
  s.classes = (Seed.classes as ScheduleState["classes"] || []).map((c) => ({ ...c }));
  return true;
}

function ensureBadges(s: ScheduleState): boolean {
  let changed = false;
  for (const t of s.teachers) {
    if (!t.badgeCode) { t.badgeCode = newBadgeCode(); changed = true; }
  }
  return changed;
}

export async function loadState(): Promise<ScheduleState> {
  let s = await getJSON<ScheduleState>(KEY);
  let changed = false;
  if (!s || s.version !== 1 || !Array.isArray(s.teachers)) { s = freshState(); changed = true; }
  if (ensureBadges(s)) changed = true;
  if (ensureClasses(s)) changed = true;
  if (changed) await setJSON(KEY, s);
  return s;
}

export async function saveState(s: ScheduleState): Promise<void> {
  ensureBadges(s);
  ensureClasses(s);
  await setJSON(KEY, s);
}

export function findTeacher(s: ScheduleState, id: string): Teacher | undefined {
  return s.teachers.find((t) => t.id === id);
}
export function findByBadge(s: ScheduleState, code: string): Teacher | undefined {
  const c = code.trim().toUpperCase();
  return s.teachers.find((t) => (t.badgeCode || "").toUpperCase() === c && t.active !== false);
}

/**
 * The published shift(s) this person has on a given day, collapsed to one range.
 * Used by the kiosk for the clock-out notice: paid time ends when the schedule says.
 */
export function scheduledShift(s: ScheduleState, teacherId: string, dateIso: string): { start: string; end: string; label: string; endLabel: string } | null {
  const mine = s.assignments
    .map((a) => Core.teacherView(a) as { teacherId?: string; date?: string; start?: string; end?: string } | null)
    .filter((v): v is { teacherId: string; date: string; start: string; end: string } => !!v && v.teacherId === teacherId && v.date === dateIso && !!v.start && !!v.end);
  if (!mine.length) return null;
  const start = mine.map((v) => v.start).sort()[0];
  const end = mine.map((v) => v.end).sort().slice(-1)[0];
  return { start, end, label: Core.formatRange(start, end), endLabel: Core.formatTime(end) };
}

/** A (teacherId, date) -> shift lookup for the hours math, built once per request. */
export function scheduleLookup(s: ScheduleState): (teacherId: string, dateIso: string) => { start: string; end: string } | null {
  const cache = new Map<string, { start: string; end: string } | null>();
  return (teacherId, dateIso) => {
    const k = `${teacherId}|${dateIso}`;
    if (!cache.has(k)) { const sh = scheduledShift(s, teacherId, dateIso); cache.set(k, sh ? { start: sh.start, end: sh.end } : null); }
    return cache.get(k)!;
  };
}

/** What the login screen may show before anyone signs in. */
export function publicStaff(s: ScheduleState) {
  const pos = new Map(s.positions.map((p) => [p.id, p.label]));
  return s.teachers.filter((t) => t.active !== false).map((t) => ({
    id: t.id, name: t.name, role: t.role, usualArea: t.usualArea, usualPosition: pos.get(t.usualPositionId) || "",
    ...(s.settings.showDemoPins ? { pin: t.pin } : {}),
  }));
}

/** A teacher's copy: published snapshots only, no PINs or badge codes. */
export function teacherView(s: ScheduleState, teacherId: string) {
  return {
    version: s.version,
    settings: { ...s.settings, demoToday: null, showDemoPins: false },
    positions: s.positions,
    classes: s.classes || [],
    locations: s.locations,
    teachers: s.teachers.map((t) => ({ id: t.id, name: t.name, role: t.role, usualArea: t.usualArea, usualPositionId: t.usualPositionId, usualLocationId: t.usualLocationId, active: t.active })),
    assignments: s.assignments.filter((a) => a.published).map((a) => ({ id: a.id, published: a.published })),
    me: teacherId,
  };
}

/** Minimal validation of a document an admin sends back. */
export function validateIncoming(doc: unknown): doc is ScheduleState {
  if (!doc || typeof doc !== "object") return false;
  const d = doc as Record<string, unknown>;
  return d.version === 1 && Array.isArray(d.teachers) && Array.isArray(d.assignments) && Array.isArray(d.locations) && Array.isArray(d.positions) && !!d.settings && typeof d.settings === "object";
}
