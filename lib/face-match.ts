import { allProfiles, type FaceProfile } from "./faces";

/** Shared matching so the kiosk and the admin page agree on who a face is. */
export const MATCH_DISTANCE = 0.55; // identify
export const PUNCH_DISTANCE = 0.5;  // stricter for recording time

export function distance(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}

export function bestMatch(desc: number[], profiles: FaceProfile[]): { profile: FaceProfile | null; distance: number } {
  let best: FaceProfile | null = null, bd = Infinity;
  for (const p of profiles) for (const s of p.samples) { const d = distance(desc, s); if (d < bd) { bd = d; best = p; } }
  return { profile: best, distance: bd };
}

export async function matchDescriptor(desc: number[]) {
  return bestMatch(desc, await allProfiles());
}
