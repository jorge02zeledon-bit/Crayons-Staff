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
  note: string;            // the reason, from the teacher (required)
  leaveAt?: string;        // HH:MM local: leaving part-way through the first day (blank = from the start of the day)
  returnAt?: string;       // HH:MM local: back part-way through the last day (blank = the whole day)
  signature?: string;      // the teacher's typed full name
  signedAt?: string;       // ISO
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
const isHHMM = (s: unknown): s is string => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** The notice the form shows and the server enforces only as a flag, never as a block. */
export const POLICY_DAYS = 14;
export const POLICY_TEXT = `Please request time off at least two weeks in advance. If something urgent comes up and two weeks' notice is not possible, let the office know as soon as you can and we will work with you.`;

/** True when the first day is less than two weeks from today (local date given by the caller). */
export function isShortNotice(from: string, todayIso: string): boolean {
  return daysInRange(todayIso, from) - 1 < POLICY_DAYS;
}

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

export type NewRequest = { from: string; to: string; kind: TimeOffKind; note: string; leaveAt?: string; returnAt?: string; signature: string };

/** Checks a request from the form. `fullName` is the signed-in person's name; the signature must match it. */
export function validateNew(b: Record<string, unknown>, fullName: string): { ok: true; value: NewRequest } | { ok: false; error: string } {
  const from = b.from, to = b.to ?? b.from;
  if (!isISODate(from) || !isISODate(to)) return { ok: false, error: "Pick the date (and the last day, if more than one)." };
  if (to < from) return { ok: false, error: "The last day is before the first day." };
  if (daysInRange(from, to) > 60) return { ok: false, error: "A request can cover up to 60 days. Split longer time off into more than one request." };
  const kind = (typeof b.kind === "string" && b.kind in KINDS ? b.kind : "other") as TimeOffKind;
  const note = String(b.note ?? "").trim().slice(0, 500);
  if (note.length < 3) return { ok: false, error: "Please give the reason for the request." };
  const leaveAt = isHHMM(b.leaveAt) ? b.leaveAt : undefined;
  const returnAt = isHHMM(b.returnAt) ? b.returnAt : undefined;
  if (from === to && leaveAt && returnAt && returnAt <= leaveAt) return { ok: false, error: "The returning time must be after the leaving time." };
  const signature = String(b.signature ?? "").trim().replace(/\s+/g, " ");
  if (!signature) return { ok: false, error: "Type your full name as your electronic signature." };
  if (signature.toLowerCase() !== fullName.trim().replace(/\s+/g, " ").toLowerCase()) return { ok: false, error: `The signature must match your name exactly as it appears on the staff list: ${fullName}.` };
  return { ok: true, value: { from, to, kind, note, leaveAt, returnAt, signature } };
}

export async function createRequest(teacherId: string, input: NewRequest): Promise<TimeOffRequest> {
  const list = await allRequests();
  const r: TimeOffRequest = { id: newRequestId(), teacherId, ...input, signedAt: new Date().toISOString(), status: "pending", createdAt: new Date().toISOString() };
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
