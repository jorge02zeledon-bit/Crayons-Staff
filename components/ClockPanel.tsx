"use client";
import { useCallback, useEffect, useState } from "react";

type Punch = { id: string; type: "in" | "break_start" | "break_end" | "out"; at: string; source: string };
type Status = {
  teacher: { id: string; name: string } | null; tz: string; state: "off" | "working" | "break";
  since: string | null; stale: boolean; today: Punch[]; weekWorkedMin: number; weekUnpaidMin?: number; notice?: string | null; error?: string;
};
const PAST: Record<Punch["type"], string> = { in: "Clocked in", break_start: "Break started", break_end: "Back from break", out: "Clocked out" };
const STATE_TEXT = { off: "Not clocked in", working: "Working", break: "On break" };

function fmt(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}
function elapsed(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr ${m % 60} min`;
}
function hours(min: number) {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} hr ${m} min` : `${m} min`;
}

/** Read-only view of the signed-in person's time. Punches come only from the badge kiosk. */
export function ClockPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    const r = await fetch("/api/clock", { credentials: "same-origin" });
    if (r.status === 401) { location.href = "/schedule?next=/clock"; return; }
    setStatus(await r.json());
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { tick((n) => n + 1); load(); }, 30000);
    const onShow = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onShow); };
  }, [load]);

  if (!status) return <p className="muted" style={{ marginTop: 16 }}>Loading…</p>;
  const stateCls = status.state === "working" ? "is-working" : status.state === "break" ? "is-break" : "";
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      <p className="muted">{status.teacher?.name}</p>
      <section className={`card status-big ${stateCls}`} aria-live="polite">
        <div className="state">{STATE_TEXT[status.state]}</div>
        {status.since && status.state !== "off" ? <div className="since">since {fmt(status.since, status.tz)} · {elapsed(status.since)}</div> : null}
        {status.stale ? <div className="notice warn">Your last shift was never clocked out. Tell the office so they can fix it.</div> : null}
      </section>
      {status.notice ? <div className="notice warn shift-notice" role="note">{status.notice}</div> : null}
      <div className="notice">To clock in, start or end a break, or clock out, <strong>scan your badge at the front office kiosk</strong>. This page only shows what has been recorded.</div>
      <section>
        <p className="kicker">Today</p>
        {status.today.length ? (
          <ul className="punch-list">
            {status.today.map((p) => (<li key={p.id}><span>{PAST[p.type]}</span><span className="t">{fmt(p.at, status.tz)}</span></li>))}
          </ul>
        ) : <p className="muted">Nothing recorded yet today.</p>}
      </section>
      <section>
        <p className="kicker">This week</p>
        <p><strong>{hours(status.weekWorkedMin || 0)}</strong> <span className="muted">paid so far. Breaks and time outside the scheduled shift are not counted.</span></p>
        {status.weekUnpaidMin ? <p className="muted">{hours(status.weekUnpaidMin)} clocked outside scheduled shift times this week is not paid time.</p> : null}
      </section>
      <p className="hint">Forgot to scan? The office can add the punch for you.</p>
      <footer className="logout-foot">
        <button className="btn btn-outline btn-block" onClick={async () => { await fetch("/api/logout", { method: "POST", credentials: "same-origin" }); location.href = "/schedule"; }}>Log out</button>
      </footer>
    </div>
  );
}
