import { getJSON, setJSON } from "./store";

/**
 * Time-off requests. One list for the whole school, small enough to keep as one document.
 * A teacher asks for a date range; an admin approves or denies it, with an optional note.
 */
export type TimeOffStatus = "pending" | "approved" | "denied" | "cancelled";
export type TimeOffKind = "vacation" | "sick" | "personal" | "other";
export type TimeOffRequest = {
  id: string;
  teacherId: string;
  from: string;            // local date, YYYY-MM-DD
  to: string;              // local date, inclusive
  kind: TimeOffKind;
  note: string;            // from the teacher
  status: TimeOffStatus;
  createdAt: string;       // ISO
  decidedAt?: string;      // ISO
  decidedBy?: string;      // admin teacherId
  reply?: string;          // from the admin
};

const KEY = "timeoff:requests";
export const KINDS: Record<TimeOffKind, string> = { vacation: "Vacation", sick: "Sick", personal: "Personal", other: "Other" };
export const STATUS_LABEL: Record<TimeOffStatus, string> = { pending: "Waiting for approval", approved: "Approved", denied: "Not approved", cancelled: "Cancelled" };

export const isISODate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + "T12:00:00Z").getTime());

export async function allRequests(): Promise<TimeOffRequest[]> {
  const list = await getJSON<TimeOffRequest[]>(KEY);
  return Array.isArray(list) ? list : [];
}
async function saveAll(list: TimeOffRequest[]): Promise<void> { await setJSON(KEY, list); }

export function newRequestId(): string { return "to_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8); }

/** Days in the range, inclusive. */
export function daysInRange(from: string, to: string): number {
  return Math.round((Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / 86400000) + 1;
}

export function validateNew(b: Record<string, unknown>): { ok: true; from: string; to: string; kind: TimeOffKind; note: string } | { ok: false; error: string } {
  const from = b.from, to = b.to ?? b.from;
  if (!isISODate(from) || !isISODate(to)) return { ok: false, error: "Pick a start and end date." };
  if (to < from) return { ok: false, error: "The end date is before the start date." };
  if (daysInRange(from, to) > 60) return { ok: false, error: "A request can cover up to 60 days. Split longer time off into more than one request." };
  const kind = (typeof b.kind === "string" && b.kind in KINDS ? b.kind : "other") as TimeOffKind;
  const note = String(b.note ?? "").trim().slice(0, 500);
  return { ok: true, from, to, kind, note };
}

export async function createRequest(teacherId: string, input: { from: string; to: string; kind: TimeOffKind; note: string }): Promise<TimeOffRequest> {
  const list = await allRequests();
  const r: TimeOffRequest = { id: newRequestId(), teacherId, ...input, status: "pending", createdAt: new Date().toISOString() };
  list.push(r);
  await saveAll(list);
  return r;
}

export async function decideRequest(id: string, status: "approved" | "denied", adminId: string, reply: string): Promise<TimeOffRequest | null> {
  const list = await allRequests();
  const r = list.find((x) => x.id === id);
  if (!r) return null;
  r.status = status; r.decidedAt = new Date().toISOString(); r.decidedBy = adminId; r.reply = reply.trim().slice(0, 500);
  await saveAll(list);
  return r;
}

/** A teacher may withdraw their own request while it is still pending (or an approved future one). */
export async function cancelRequest(id: string, teacherId: string): Promise<TimeOffRequest | null> {
  const list = await allRequests();
  const r = list.find((x) => x.id === id && x.teacherId === teacherId);
  if (!r || r.status === "cancelled" || r.status === "denied") return null;
  r.status = "cancelled"; r.decidedAt = new Date().toISOString();
  await saveAll(list);
  return r;
}

/** Approved ranges, for the schedule builder to warn about. */
export function approvedRanges(list: TimeOffRequest[]): { teacherId: string; from: string; to: string; kind: TimeOffKind }[] {
  return list.filter((r) => r.status === "approved").map((r) => ({ teacherId: r.teacherId, from: r.from, to: r.to, kind: r.kind }));
}

/** Rows ordered for a list: pending first (oldest first), then the rest newest first. */
export function sortForList(list: TimeOffRequest[]): TimeOffRequest[] {
  const rank = (r: TimeOffRequest) => (r.status === "pending" ? 0 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)));
}
