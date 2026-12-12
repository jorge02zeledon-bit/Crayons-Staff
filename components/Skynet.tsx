"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Person = { id: string; name: string };
type Profile = { teacherId: string; name: string; samples: number[][]; updatedAt: string };
type Hit = { box: { x: number; y: number; w: number; h: number }; label: string; distance: number; known: boolean; closest: string | null };
// The library is loaded only on this page, after the first render, since it is several megabytes.
type FaceApi = typeof import("@vladmandic/face-api");

const MATCH = 0.6; // Euclidean distance below this counts as the same person (the library's default).

function dist(a: number[], b: number[]) { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); }
function bestMatch(desc: number[], profiles: Profile[]): { profile: Profile | null; distance: number } {
  let best: Profile | null = null, bd = Infinity;
  for (const p of profiles) for (const s of p.samples) { const d = dist(desc, s); if (d < bd) { bd = d; best = p; } }
  return { profile: best, distance: bd };
}

/** Plain-language reason when the camera cannot start. */
export function cameraProblem(e: unknown): string {
  const name = e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") return "Camera permission was denied. Allow the camera for crayonstaff.com (iPad: Settings → Safari → Camera, or the aA button in the address bar; laptop: the camera icon in the address bar), then reload.";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "No camera was found on this device.";
  if (name === "NotReadableError" || name === "TrackStartError") return "The camera is in use by another app or tab (the kiosk tab, FaceTime, Zoom). Close it and reload.";
  if (name === "OverconstrainedError") return "This camera does not support the requested mode. Try Flip camera.";
  if (name === "SecurityError") return "The browser blocks the camera on this page. Make sure the address starts with https://.";
  return "The camera could not start" + (e instanceof Error && e.message ? ": " + e.message : ".");
}

/** Pick the fastest working TensorFlow backend; some iPads and locked-down laptops have no usable WebGL. */
export async function pickBackend(api: FaceApi): Promise<string> {
  // The bundled typings expose only part of TensorFlow; the runtime object has the backend API.
  const tf = api.tf as unknown as { setBackend(n: string): Promise<boolean>; ready(): Promise<void>; getBackend(): string };
  for (const name of ["webgl", "cpu"]) {
    try { if (await tf.setBackend(name)) { await tf.ready(); return tf.getBackend(); } } catch { /* next */ }
  }
  return tf.getBackend();
}

/** Live camera, identification overlay, and enrollment. All recognition runs on this device. */
export function Skynet({ people }: { people: Person[] }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const apiRef = useRef<FaceApi | null>(null);
  const profilesRef = useRef<Profile[]>([]);
  const lastDescRef = useRef<number[] | null>(null);
  const [status, setStatus] = useState("Loading the recognition model…");
  const [ready, setReady] = useState(false);
  const [camera, setCamera] = useState<"idle" | "on" | "unavailable">("idle");
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [hits, setHits] = useState<Hit[]>([]);
  const [who, setWho] = useState(people[0]?.id || "");
  const [msg, setMsg] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [scan, setScan] = useState<{ step: number; total: number; text: string } | null>(null);
  const [diag, setDiag] = useState<{ backend: string; camera: string; browser: string }>({ backend: "…", camera: "…", browser: "" });
  useEffect(() => { setDiag((d) => ({ ...d, browser: navigator.userAgent.replace(/Mozilla\/5\.0 \(|\).*$/g, "").slice(0, 60) })); }, []);

  const loadProfiles = useCallback(async () => {
    const r = await fetch("/api/admin/faces", { credentials: "same-origin" });
    if (r.status === 401 || r.status === 403) { location.href = "/schedule?next=/admin/skynet"; return; }
    const j = await r.json();
    profilesRef.current = j.profiles || [];
    setProfiles(profilesRef.current);
  }, []);

  // 1. Models, 2. enrolled faces, 3. camera, 4. detection loop.
  useEffect(() => {
    let stop = false, raf = 0, stream: MediaStream | null = null;
    (async () => {
      try {
        const api = await import("@vladmandic/face-api");
        await Promise.all([
          api.nets.tinyFaceDetector.loadFromUri("/models"),
          api.nets.faceLandmark68Net.loadFromUri("/models"),
          api.nets.faceRecognitionNet.loadFromUri("/models"),
        ]);
        apiRef.current = api;
        const backend = await pickBackend(api);
        setDiag((d) => ({ ...d, backend }));
      } catch (e) {
        setStatus("The recognition model could not load: " + (e instanceof Error ? e.message : String(e)) + ". Check the connection and reload.");
        return;
      }
      await loadProfiles();
      setReady(true);
      setStatus("Model ready.");
      const video = videoRef.current;
      if (!video || !navigator.mediaDevices?.getUserMedia) { setCamera("unavailable"); setStatus("This browser does not offer camera access here. Use Safari on the iPad or Chrome, Edge or Safari on a laptop, over https."); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 640 } }, audio: false });
        if (stop) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = stream;
        await video.play();
        setCamera("on");
        setDiag((d) => ({ ...d, camera: stream?.getVideoTracks()[0]?.label || "on" }));
      } catch (e) {
        // A second try without the facing-mode constraint helps laptops with one odd camera.
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          if (stop) { stream.getTracks().forEach((t) => t.stop()); return; }
          video.srcObject = stream; await video.play(); setCamera("on");
          setDiag((d) => ({ ...d, camera: stream?.getVideoTracks()[0]?.label || "on" }));
        } catch (e2) {
          setCamera("unavailable"); setStatus(cameraProblem(e2 || e)); setDiag((d) => ({ ...d, camera: "unavailable" }));
          return;
        }
      }
      const api = apiRef.current!;
      const opts = new api.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });
      let last = 0;
      const loop = async (ts: number) => {
        if (stop) return;
        if (ts - last > 350 && video.readyState >= 2 && video.videoWidth) {
          last = ts;
          try {
            const results = await api.detectAllFaces(video, opts).withFaceLandmarks().withFaceDescriptors();
            const sx = 1, sy = 1;
            const out: Hit[] = results.map((r) => {
              const d = Array.from(r.descriptor);
              const m = bestMatch(d, profilesRef.current);
              const known = !!m.profile && m.distance < MATCH;
              return { box: { x: r.detection.box.x * sx, y: r.detection.box.y * sy, w: r.detection.box.width * sx, h: r.detection.box.height * sy }, label: known ? m.profile!.name : "Unknown", distance: m.distance, known, closest: m.profile ? m.profile.name : null };
            });
            // Keep the biggest face's descriptor for enrollment from the camera.
            const biggest = results.slice().sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
            lastDescRef.current = biggest ? Array.from(biggest.descriptor) : null;
            setHits(out);
            draw(video, out);
          } catch { /* keep going */ }
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    })();
    return () => { stop = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); };
  }, [loadProfiles, facing]);

  function draw(video: HTMLVideoElement, out: Hit[]) {
    const c = canvasRef.current; if (!c) return;
    c.width = video.videoWidth; c.height = video.videoHeight;
    const ctx = c.getContext("2d"); if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.lineWidth = 3; ctx.font = "bold 20px Inter, system-ui, sans-serif";
    for (const h of out) {
      ctx.strokeStyle = h.known ? "#22c55e" : "#ef4444";
      ctx.strokeRect(h.box.x, h.box.y, h.box.w, h.box.h);
      const label = h.known ? `${h.label}  ${Math.max(0, Math.round((1 - h.distance / MATCH) * 100))}%` : "UNKNOWN";
      const tw = ctx.measureText(label).width + 16;
      ctx.fillStyle = h.known ? "rgba(34,197,94,0.9)" : "rgba(239,68,68,0.9)";
      ctx.fillRect(h.box.x, Math.max(0, h.box.y - 30), tw, 30);
      ctx.fillStyle = "#fff"; ctx.fillText(label, h.box.x + 8, Math.max(22, h.box.y - 8));
    }
  }

  async function enroll(descriptor: number[]) {
    if (!who) { setMsg({ kind: "warn", text: "Pick who this is first." }); return; }
    setBusy(true); setMsg(null);
    const r = await fetch("/api/admin/faces", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teacherId: who, descriptor }) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) { setMsg({ kind: "warn", text: j.error || "Could not save that." }); return; }
    setMsg({ kind: "ok", text: `Saved. ${people.find((p) => p.id === who)?.name || "This person"} now has ${j.samples} sample${j.samples === 1 ? "" : "s"}.` });
    await loadProfiles();
  }
  /** Guided scan: three samples a second apart while the person looks at the camera, then one small turn. */
  async function scanFromCamera() {
    if (!who) { setMsg({ kind: "warn", text: "Pick who this is first." }); return; }
    if (!lastDescRef.current) { setMsg({ kind: "warn", text: "No face in view yet. Have them face the camera, then tap Scan." }); return; }
    const prompts = ["Look straight at the camera…", "Now a small smile…", "Turn your head slightly…"];
    const total = prompts.length;
    setBusy(true); setMsg(null);
    let saved = 0;
    for (let i = 0; i < total; i++) {
      setScan({ step: i + 1, total, text: prompts[i] });
      // Give them a moment to follow the prompt, then take the freshest descriptor.
      await new Promise((r) => setTimeout(r, 1400));
      const d = lastDescRef.current;
      if (!d) continue;
      const r = await fetch("/api/admin/faces", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teacherId: who, descriptor: d }) });
      if (r.ok) saved++;
    }
    setScan(null); setBusy(false);
    const name = people.find((p) => p.id === who)?.name || "This person";
    if (!saved) { setMsg({ kind: "warn", text: "Could not get a clear face during the scan. Better light and a closer, straight-on view help." }); return; }
    setMsg({ kind: "ok", text: `Scanned. ${saved} sample${saved === 1 ? "" : "s"} saved for ${name}. The camera will now recognize them.` });
    await loadProfiles();
  }
  async function enrollFromFile(file: File) {
    const api = apiRef.current; if (!api) return;
    setBusy(true); setMsg(null);
    try {
      const img = await api.bufferToImage(file);
      const res = await api.detectAllFaces(img, new api.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 })).withFaceLandmarks().withFaceDescriptors();
      if (!res.length) { setMsg({ kind: "warn", text: "No face found in that photo. Try a clearer, front-facing one." }); setBusy(false); return; }
      const biggest = res.slice().sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
      if (res.length > 1) setMsg({ kind: "ok", text: `${res.length} faces found; using the largest one.` });
      await enroll(Array.from(biggest.descriptor));
    } catch (e) {
      setMsg({ kind: "warn", text: "Could not read that photo: " + (e instanceof Error ? e.message : String(e)) });
    }
    setBusy(false);
  }
  async function forget(p: Profile) {
    if (!window.confirm(`Forget ${p.name}'s face? Their ${p.samples.length} sample${p.samples.length === 1 ? "" : "s"} will be deleted.`)) return;
    await fetch("/api/admin/faces", { method: "DELETE", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teacherId: p.teacherId }) });
    await loadProfiles();
  }

  const top = hits.slice().sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)[0];
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      <p className="notice">Office trial. Recognition runs on this device; the site stores only a numeric face signature per person, no photos. Enroll people only with their OK, and use <strong>Forget</strong> to delete someone at any time.</p>

      <div className="skynet-view">
        <video ref={videoRef} muted playsInline />
        <canvas ref={canvasRef} />
        <div className="hud" aria-hidden="true"><span className="hud-corner tl" /><span className="hud-corner tr" /><span className="hud-corner bl" /><span className="hud-corner br" /></div>
        {camera !== "on" ? <div className="skynet-overlay">{status}</div> : null}
        {scan ? <div className="skynet-prompt"><strong>{scan.step} / {scan.total}</strong> {scan.text}</div> : null}
      </div>
      <div className={`skynet-readout ${top ? (top.known ? "is-known" : "is-unknown") : ""}`} aria-live="polite">
        {!ready ? status : camera !== "on" ? "Waiting for the camera…" : !top ? "SCANNING… no face in view" : top.known ? `IDENTIFIED: ${top.label}` : "UNKNOWN SUBJECT"}
        {top && top.known ? <span className="muted"> · match {Math.max(0, Math.round((1 - top.distance / MATCH) * 100))}%</span> : null}
        {top && !top.known ? <span className="muted"> · {top.closest ? `closest: ${top.closest} (${top.distance.toFixed(2)}, needs under ${MATCH})` : profiles.length ? "no one close" : "nobody enrolled yet"}</span> : null}
      </div>
      <div className="row-actions">
        <button className="btn btn-sm btn-outline" type="button" onClick={() => setFacing(facing === "user" ? "environment" : "user")}>Flip camera</button>
        <button className="btn btn-sm btn-ghost" type="button" onClick={() => location.reload()}>Reload</button>
      </div>
      <p className="hint">Engine: {diag.backend} · Camera: {diag.camera} · {diag.browser}</p>

      <section className="card section" style={{ padding: 16 }}>
        <h2 style={{ fontSize: 18 }}>Enroll a face</h2>
        <div className="field"><label htmlFor="sk-who">Who is this?</label><select className="select" id="sk-who" value={who} onChange={(e) => setWho(e.target.value)}>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="row-actions" style={{ marginTop: 10 }}>
          <button className="btn btn-primary" type="button" disabled={!ready || busy || camera !== "on"} onClick={scanFromCamera}>{scan ? `Scanning ${scan.step}/${scan.total}…` : "Scan face with the camera"}</button>
          <label className={`btn btn-outline${!ready || busy ? " is-disabled" : ""}`}>Use a photo<input type="file" accept="image/*" style={{ display: "none" }} disabled={!ready || busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) enrollFromFile(f); e.target.value = ""; }} /></label>
        </div>
        <p className="hint">Have the person stand in front of the camera, pick their name, and tap Scan. It takes three quick samples in a row. Good light, no sunglasses. "Use a photo" is the fallback when they are not here.</p>
        {msg ? <div className={`notice ${msg.kind}`} role="status">{msg.text}</div> : null}
      </section>

      <section>
        <p className="kicker">Enrolled ({profiles.length})</p>
        {profiles.length ? (
          <ul className="punch-list">
            {profiles.map((p) => (<li key={p.teacherId}><span>{p.name} <span className="muted">· {p.samples.length} sample{p.samples.length === 1 ? "" : "s"}</span></span><span className="t"><button className="btn btn-sm btn-ghost" onClick={() => forget(p)}>Forget</button></span></li>))}
          </ul>
        ) : <p className="muted">Nobody enrolled yet.</p>}
      </section>
    </div>
  );
}
