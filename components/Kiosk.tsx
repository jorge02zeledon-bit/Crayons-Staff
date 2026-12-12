"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { pickPhrase } from "@/lib/phrases";
import { cameraProblem, pickBackend } from "@/components/Skynet";

type PunchType = "in" | "break_start" | "break_end" | "out";
type Lookup = { teacher: { id: string; name: string }; tz: string; state: "off" | "working" | "break"; since: string | null; stale: boolean; allowed: PunchType[]; error?: string };
const LABEL: Record<PunchType, string> = { in: "Clock in", break_start: "Start break", break_end: "End break", out: "Clock out" };
const PAST: Record<PunchType, string> = { in: "clocked in", break_start: "started a break", break_end: "is back from break", out: "clocked out" };
const STATE_TEXT = { off: "Not clocked in", working: "Working", break: "On break" };

function fmt(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}
function hourIn(tz: string) {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date())) || 0;
}
const VOICE_KEY = "kiosk.voice";

/** Say a line out loud on this tablet. Resolves when it has finished (or at once where there is no speech). */
function speak(text: string): Promise<void> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; resolve(); } };
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text.replace(/—/g, ","));
      u.lang = "en-US"; u.rate = 0.95;
      const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
      const pick = voices.find((v) => /Samantha|Google US English|Aria|Jenny|Zira/i.test(v.name)) || voices[0];
      if (pick) u.voice = pick;
      u.onend = finish; u.onerror = finish;
      window.speechSynthesis.speak(u);
      // Some browsers never fire onend when audio is blocked; never wait more than 20 s.
      setTimeout(finish, 20000);
    } catch { finish(); }
  });
}

/**
 * Scans badges three ways: the tablet camera (QR), a USB/Bluetooth barcode or card
 * reader (which types the code and presses Enter), or a code typed by hand.
 */
export function Kiosk({ schoolName }: { schoolName: string }) {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [source, setSource] = useState<"kiosk-qr" | "kiosk-card" | "kiosk-tap" | "kiosk-face">("kiosk-tap");
  // Skynet mode: the camera looks for an enrolled face instead of a QR code.
  const [faceMode, setFaceMode] = useState(false);
  const faceModeRef = useRef(false);
  const [faceStatus, setFaceStatus] = useState("");
  const faceApiRef = useRef<typeof import("@vladmandic/face-api") | null>(null);
  const faceStreak = useRef<{ id: string; n: number }>({ id: "", n: 0 });
  const faceBusy = useRef(false);
  const faceCanvasRef = useRef<HTMLCanvasElement>(null);
  const [cameraNote, setCameraNote] = useState("");
  const [done, setDone] = useState<{ name: string; what: string; at: string; say: string; notice: string | null } | null>(null);
  const [voice, setVoice] = useState(true);
  const voiceRef = useRef(true);
  // iPads and some browsers only allow sound after the page has been touched once. We unlock on the
  // first touch or key press anywhere, so the saved "Voice on" works without pressing the button again.
  const [audioReady, setAudioReady] = useState(false);
  const audioReadyRef = useRef(false);
  const [error, setError] = useState("");
  const [cameraState, setCameraState] = useState<"idle" | "on" | "unavailable">("idle");
  const [typed, setTyped] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);
  const lastCodeRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });

  const identify = useCallback(async (code: string, how: "kiosk-qr" | "kiosk-card" | "kiosk-tap" | "kiosk-face") => {
    const clean = code.replace(/^CS:/i, "").trim();
    if (!clean || busyRef.current) return;
    const now = Date.now();
    // The camera sees the same badge many times a second; a card reader or typed code is deliberate.
    if (how === "kiosk-qr" && lastCodeRef.current.code === clean && now - lastCodeRef.current.at < 4000) return;
    lastCodeRef.current = { code: clean, at: now };
    busyRef.current = true;
    setError(""); setDone(null);
    try {
      const r = await fetch("/api/kiosk", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ badgeCode: clean }) });
      const j = await r.json();
      if (!r.ok) { setError(j.error || "Could not read that badge."); setLookup(null); }
      else { setLookup(j); setSource(how); }
    } catch { setError("Could not reach the server."); }
    busyRef.current = false;
  }, []);

  async function punch(type: PunchType) {
    if (!lookup) return;
    const r = await fetch("/api/kiosk", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ badgeCode: lastCodeRef.current.code, type, source }) });
    const j = await r.json();
    if (!r.ok) { setError(j.error || "That did not go through. Scan again."); setLookup(null); return; }
    const say = pickPhrase(type, j.teacher.name, hourIn(j.tz));
    const notice: string | null = typeof j.notice === "string" && j.notice ? j.notice : null;
    const shown = { name: j.teacher.name, what: PAST[type], at: fmt(new Date().toISOString(), j.tz), say, notice };
    setDone(shown);
    setLookup(null);
    lastCodeRef.current = { code: "", at: 0 };
    // Stay on the confirmation while it is being read out (at least a few seconds), then start fresh.
    const minShow = new Promise<void>((r) => setTimeout(r, notice ? 5000 : 3500));
    const said = voiceRef.current && audioReadyRef.current ? speak(notice ? `${say} ${notice}` : say) : new Promise<void>((r) => setTimeout(r, notice ? 9000 : 5500));
    Promise.all([minShow, said]).then(() => { setDone((d) => (d === shown ? null : d)); setError(""); setTyped(""); inputRef.current?.focus(); });
  }

  // Voice on or off is remembered per tablet. Browsers load voices lazily; ask early.
  useEffect(() => {
    try { const v = localStorage.getItem(VOICE_KEY); if (v === "0") { setVoice(false); voiceRef.current = false; } } catch { /* storage off */ }
    if (typeof window !== "undefined" && "speechSynthesis" in window) { window.speechSynthesis.getVoices(); window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices(); }
  }, []);
  function toggleVoice() {
    const on = !voiceRef.current;
    voiceRef.current = on; setVoice(on);
    try { localStorage.setItem(VOICE_KEY, on ? "1" : "0"); } catch { /* storage off */ }
    // Speaking inside the tap also unlocks audio on iPads, so later scans can talk without a touch.
    if (on) { void speak("Voice is on."); audioReadyRef.current = true; setAudioReady(true); } else if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) { setAudioReady(true); audioReadyRef.current = true; return; }
    const unlock = () => {
      if (audioReadyRef.current) return;
      audioReadyRef.current = true; setAudioReady(true);
      // A silent utterance inside the gesture is enough to unlock speech for the rest of the session.
      try { const u = new SpeechSynthesisUtterance(" "); u.volume = 0; window.speechSynthesis.speak(u); } catch { /* ignore */ }
    };
    const opts = { capture: true, passive: true } as AddEventListenerOptions;
    window.addEventListener("pointerdown", unlock, opts);
    window.addEventListener("keydown", unlock, opts);
    window.addEventListener("touchstart", unlock, opts);
    return () => { window.removeEventListener("pointerdown", unlock, opts); window.removeEventListener("keydown", unlock, opts); window.removeEventListener("touchstart", unlock, opts); };
  }, []);

  const FACE_KEY = "kiosk.face";
  useEffect(() => { try { if (localStorage.getItem(FACE_KEY) === "1") { setFaceMode(true); faceModeRef.current = true; } } catch { /* storage off */ } }, []);
  async function toggleFaceMode() {
    const on = !faceModeRef.current;
    faceModeRef.current = on; setFaceMode(on); faceStreak.current = { id: "", n: 0 };
    try { localStorage.setItem(FACE_KEY, on ? "1" : "0"); } catch { /* storage off */ }
    if (on && !faceApiRef.current) {
      setFaceStatus("Loading Skynet…");
      try {
        const api = await import("@vladmandic/face-api");
        await pickBackend(api);
        await Promise.all([api.nets.tinyFaceDetector.loadFromUri("/models"), api.nets.faceLandmark68Net.loadFromUri("/models"), api.nets.faceRecognitionNet.loadFromUri("/models")]);
        faceApiRef.current = api;
        setFaceStatus("Look at the camera.");
      } catch (e) {
        setFaceStatus("Skynet could not load: " + (e instanceof Error ? e.message : String(e)));
        faceModeRef.current = false; setFaceMode(false);
      }
    } else if (on) setFaceStatus("Look at the camera.");
    else { setFaceStatus(""); const c = faceCanvasRef.current; c?.getContext("2d")?.clearRect(0, 0, c.width, c.height); }
  }
  // One frame of face recognition: box the faces, and after two matching frames in a row hand over to the badge flow.
  async function faceFrame(video: HTMLVideoElement) {
    const api = faceApiRef.current; if (!api || faceBusy.current) return;
    faceBusy.current = true;
    try {
      const results = await api.detectAllFaces(video, new api.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 })).withFaceLandmarks().withFaceDescriptors();
      const c = faceCanvasRef.current;
      if (c) { c.width = video.videoWidth; c.height = video.videoHeight; const ctx = c.getContext("2d"); if (ctx) { ctx.clearRect(0, 0, c.width, c.height); ctx.lineWidth = 3; ctx.strokeStyle = "#f5b301"; results.forEach((r) => ctx.strokeRect(r.detection.box.x, r.detection.box.y, r.detection.box.width, r.detection.box.height)); } }
      if (!results.length) { setFaceStatus("Look at the camera."); faceStreak.current = { id: "", n: 0 }; return; }
      const biggest = results.slice().sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
      const r = await fetch("/api/kiosk/face", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ descriptor: Array.from(biggest.descriptor) }) });
      const j = await r.json();
      if (!r.ok) { setFaceStatus(j.error || "Skynet is not available."); return; }
      if (!j.match) { setFaceStatus("Face not recognized. Scan your badge instead, or ask the office to enroll you." + (j.closest ? ` (closest: ${j.closest}, ${Number(j.distance).toFixed(2)})` : "")); faceStreak.current = { id: "", n: 0 }; return; }
      const st = faceStreak.current;
      faceStreak.current = st.id === j.teacher.id ? { id: st.id, n: st.n + 1 } : { id: j.teacher.id, n: 1 };
      setFaceStatus(`Recognizing ${j.teacher.name}…`);
      if (faceStreak.current.n >= 2) { faceStreak.current = { id: "", n: 0 }; setFaceStatus(""); await identify(j.badgeCode, "kiosk-face"); }
    } catch { /* keep going */ }
    finally { faceBusy.current = false; }
  }

  // Keyboard-wedge scanners type the code then Enter. Keep the hidden input focused.
  useEffect(() => {
    const refocus = () => { if (!document.activeElement || document.activeElement === document.body) inputRef.current?.focus(); };
    const t = setInterval(refocus, 1500);
    refocus();
    return () => clearInterval(t);
  }, []);

  // Camera scanning: BarcodeDetector where available, jsQR otherwise.
  useEffect(() => {
    let stop = false;
    let raf = 0;
    async function start() {
      const video = videoRef.current;
      if (!video || !navigator.mediaDevices?.getUserMedia) { setCameraState("unavailable"); return; }
      try {
        let stream: MediaStream;
        // Badge scanning wants the camera on the back; Skynet wants the one facing the person.
        try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: faceModeRef.current ? "user" : "environment" }, audio: false }); }
        catch { stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); }
        if (stop) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        video.srcObject = stream;
        await video.play();
        setCameraState("on");
      } catch (e) {
        setCameraState("unavailable"); setCameraNote(cameraProblem(e));
        return;
      }
      const w = window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement | HTMLCanvasElement): Promise<{ rawValue: string }[]> } };
      const detector = w.BarcodeDetector ? new w.BarcodeDetector({ formats: ["qr_code"] }) : null;
      type JsQR = (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null;
      let jsQR: JsQR | null = null;
      if (!detector) jsQR = (await import("jsqr")).default as unknown as JsQR;
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      let last = 0, lastFace = 0;
      const loop = async (ts: number) => {
        if (stop) return;
        if (ts - last > 250 && video.readyState >= 2) {
          last = ts;
          try {
            if (faceModeRef.current) {
              if (ts - lastFace > 450 && !document.querySelector(".kiosk-person")) { lastFace = ts; faceFrame(video); }
            } else if (detector) {
              const codes = await detector.detect(video);
              if (codes[0]?.rawValue) identify(codes[0].rawValue, "kiosk-qr");
            } else if (jsQR && ctx) {
              const size = 360;
              canvas.width = size; canvas.height = size;
              const vw = video.videoWidth, vh = video.videoHeight, s = Math.min(vw, vh);
              ctx.drawImage(video, (vw - s) / 2, (vh - s) / 2, s, s, 0, 0, size, size);
              const img = ctx.getImageData(0, 0, size, size);
              const code = jsQR(img.data, size, size);
              if (code?.data) identify(code.data, "kiosk-qr");
            }
          } catch { /* keep scanning */ }
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }
    start();
    return () => { stop = true; cancelAnimationFrame(raf); streamRef.current?.getTracks().forEach((t) => t.stop()); };
  }, [identify, faceMode]);

  return (
    <main className="kiosk">
      <header className="topbar"><span className="brand">{schoolName}</span><div className="actions">
        <button type="button" className={`btn btn-sm ${faceMode ? "btn-primary" : "btn-ghost"}`} onClick={toggleFaceMode} aria-pressed={faceMode} title="Clock in with your face (Skynet, beta)">{faceMode ? "👁 Skynet on" : "👁 Skynet"}</button>
        <button type="button" className={`btn btn-sm ${voice ? "btn-outline" : "btn-ghost"}`} onClick={toggleVoice} aria-pressed={voice} title={voice ? "Turn the voice off" : "Turn the voice on"}>{voice ? "🔊 Voice on" : "🔇 Voice off"}</button>
        <a className="btn btn-sm btn-ghost" href="/schedule">Schedule</a></div></header>
      <h1>{faceMode ? "Look at the camera" : "Scan your badge"}</h1>
      <p className="muted">{faceMode ? "Skynet will recognize you, then you pick Clock in, Break or Clock out. Badges and card readers still work." : "Hold your badge up to the camera, or tap it on the card reader."}</p>
      {faceMode && faceStatus ? <p className="kiosk-face-status" role="status">{faceStatus}</p> : null}

      <input
        ref={inputRef} value={typed} onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { identify(typed, "kiosk-card"); setTyped(""); } }}
        className="input" style={{ marginTop: 12 }} placeholder="Badge code (card readers type it here)"
        autoComplete="off" autoCapitalize="characters" aria-label="Badge code"
      />

      {done ? (
        <section className="card kiosk-done kiosk-done-full" role="status">
          <div className="say">{done.say}</div>
          <div className="big">{done.name} {done.what}</div>
          <div className="muted">{done.at}</div>
          {done.notice ? <div className="kiosk-notice">{done.notice}</div> : null}
        </section>
      ) : null}
      {voice && !audioReady ? <p className="notice kiosk-tap-hint">Tap the screen once to turn on sound for this session.</p> : null}
      {lookup ? (
        <section className="card kiosk-person" aria-live="polite">
          <div className="name">{lookup.teacher.name}</div>
          <div className="muted">{STATE_TEXT[lookup.state]}{lookup.since && lookup.state !== "off" ? ` since ${fmt(lookup.since, lookup.tz)}` : ""}</div>
          {lookup.stale ? <p className="notice warn" style={{ marginTop: 10 }}>The last shift was never clocked out. The office can fix it later.</p> : null}
          <div className="kiosk-actions">
            {lookup.allowed.map((t) => (
              <button key={t} className={`btn ${t === "in" || t === "break_end" ? "btn-primary" : "btn-outline"}`} onClick={() => punch(t)}>{LABEL[t]}</button>
            ))}
          </div>
          <button className="btn btn-ghost" style={{ marginTop: 10 }} onClick={() => setLookup(null)}>Not you? Cancel</button>
        </section>
      ) : null}
      {/* The camera stays mounted (hidden while someone is choosing) so it never has to restart. */}
      {(
        <div className="scanner" style={{ marginTop: 16, display: lookup || done ? "none" : undefined }}>
          <video ref={videoRef} muted playsInline />
          <canvas ref={faceCanvasRef} className="face-overlay" />
          <div className="frame" style={{ display: faceMode ? "none" : undefined }} />
          {cameraState !== "on" ? (
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#fff", padding: 20, textAlign: "center" }}>
              {cameraState === "unavailable" ? (cameraNote || "No camera.") + " Use a card reader or type the badge code above." : "Starting camera…"}
            </div>
          ) : null}
        </div>
      )}
      {error ? <p className="notice warn" role="alert" style={{ marginTop: 12 }}>{error}</p> : null}
    </main>
  );
}
