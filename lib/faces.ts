import { getJSON, setJSON } from "./store";

/**
 * "Skynet" (beta): face recognition for the office, done entirely in the browser.
 * The server keeps only numeric face descriptors (128 numbers per sample) per person,
 * never a photo. Admins enroll and remove; nothing here is shown to teachers.
 */
export type FaceProfile = { teacherId: string; samples: number[][]; updatedAt: string };
const KEY = "faces:v1";
export const MAX_SAMPLES = 8;

export async function allProfiles(): Promise<FaceProfile[]> {
  const list = await getJSON<FaceProfile[]>(KEY);
  return Array.isArray(list) ? list : [];
}
async function saveAll(list: FaceProfile[]) { await setJSON(KEY, list); }

export function isDescriptor(d: unknown): d is number[] {
  return Array.isArray(d) && d.length === 128 && d.every((n) => typeof n === "number" && isFinite(n));
}

/** Add one sample for a person (keeps the newest MAX_SAMPLES). */
export async function addSample(teacherId: string, descriptor: number[]): Promise<FaceProfile> {
  const list = await allProfiles();
  let p = list.find((x) => x.teacherId === teacherId);
  if (!p) { p = { teacherId, samples: [], updatedAt: "" }; list.push(p); }
  p.samples = [...p.samples, descriptor.map((n) => Math.round(n * 1e5) / 1e5)].slice(-MAX_SAMPLES);
  p.updatedAt = new Date().toISOString();
  await saveAll(list);
  return p;
}

/** Drop profiles for people who are no longer on the staff list (after a removal). */
export async function pruneProfiles(keepIds: Set<string>): Promise<number> {
  const list = await allProfiles();
  const next = list.filter((p) => keepIds.has(p.teacherId));
  if (next.length !== list.length) await saveAll(next);
  return list.length - next.length;
}

export async function removeProfile(teacherId: string): Promise<boolean> {
  const list = await allProfiles();
  const next = list.filter((x) => x.teacherId !== teacherId);
  if (next.length === list.length) return false;
  await saveAll(next);
  return true;
}
