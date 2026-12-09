import { cookies } from "next/headers";
import { KIOSK_COOKIE, SESSION_COOKIE, verifyKiosk, verifySession, type Session } from "./auth";

/** Server-side helpers for route handlers and pages. */
export async function getSession(): Promise<Session | null> {
  const jar = await cookies();
  return verifySession(jar.get(SESSION_COOKIE)?.value);
}
/** Full admin: hours report, punch fixes, face enrollment. */
export async function isAdmin(): Promise<Session | null> {
  const s = await getSession();
  return s && s.role === "admin" ? s : null;
}
/** Admin or schedule admin: shifts, staff, rooms, time off, badges, kiosk. Never the hours report. */
export async function canManage(): Promise<Session | null> {
  const s = await getSession();
  return s && (s.role === "admin" || s.role === "scheduler") ? s : null;
}
export const isManager = (role: string | undefined | null) => role === "admin" || role === "scheduler";
export async function kioskUnlocked(): Promise<boolean> {
  const jar = await cookies();
  if (verifyKiosk(jar.get(KIOSK_COOKIE)?.value)) return true;
  return !!(await canManage());
}
export function cookieOptions(maxAge: number, secure: boolean) {
  return { httpOnly: true, sameSite: "lax" as const, secure, path: "/", maxAge };
}
