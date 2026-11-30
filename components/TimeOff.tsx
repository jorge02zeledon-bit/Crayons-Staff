"use client";
import { useCallback, useEffect, useState } from "react";

type Kind = "vacation" | "sick" | "personal" | "other";
type Status = "pending" | "approved" | "denied" | "cancelled";
type Req = { id: string; teacherId: string; from: string; to: string; kind: Kind; note: string; status: Status; createdAt: string; decidedAt?: string; reply?: string };

const KINDS: [Kind, string][] = [["vacation", "Vacation"], ["sick", "Sick"], ["personal", "Personal"], ["other", "Other"]];
const STATUS: Record<Status, string> = { pending: "Waiting for approval", approved: "Approved", denied: "Not approved", cancelled: "Cancelled" };

function fmtDate(d: string) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }); }
export function fmtRange(from: string, to: string) { return from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`; }
function days(from: string, to: string) { return Math.round((Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / 86400000) + 1; }
function todayISO() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }

/** The teacher's side: ask for time off and see what was decided. */
export function TimeOff({ name }: { name: string }) {
  const [list, setList] = useState<Req[] | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());

  const load = useCallback(async () => {
    const r = await fetch("/api/timeoff", { credentials: "same-origin" });
    if (r.status === 401) { location.href = "/schedule?next=/timeoff"; return; }
    setList((await r.json()).requests || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setBusy(true); setMsg(null);
    const r = await fetch("/api/timeoff", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ from: fd.get("from"), to: fd.get("to"), kind: fd.get("kind"), note: fd.get("note") }) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) { setMsg({ kind: "warn", text: j.error || "Could not send that." }); return; }
    (e.target as HTMLFormElement).reset();
    setFrom(todayISO()); setTo(todayISO());
    setMsg({ kind: "ok", text: "Sent. The office will see it and you will get an answer here." });
    load();
  }
  async function cancel(r: Req) {
    if (!window.confirm(`Cancel your request for ${fmtRange(r.from, r.to)}?`)) return;
    const res = await fetch("/api/timeoff", { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: r.id, cancel: true }) });
    if (res.ok) load(); else setMsg({ kind: "warn", text: "Could not cancel that." });
  }

  const pending = (list || []).filter((r) => r.status === "pending");
  const decided = (list || []).filter((r) => r.status !== "pending");
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      <p className="muted">{name}</p>
      <form className="card section stack" onSubmit={submit} style={{ padding: 18 }}>
        <h2 style={{ fontSize: 18 }}>Ask for time off</h2>
        <div className="field-row">
          <div className="field"><label htmlFor="to-from">First day</label><input className="input" type="date" id="to-from" name="from" required value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></div>
          <div className="field"><label htmlFor="to-to">Last day</label><input className="input" type="date" id="to-to" name="to" required value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        {from && to && to >= from ? <p className="hint">{days(from, to)} day{days(from, to) === 1 ? "" : "s"}: {fmtRange(from, to)}</p> : null}
        <div className="field"><label htmlFor="to-kind">Type</label><select className="select" id="to-kind" name="kind" defaultValue="vacation">{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="field"><label htmlFor="to-note">Anything the office should know (optional)</label><textarea className="input" id="to-note" name="note" placeholder="Doctor's appointment in the morning, back by noon." /></div>
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>Send request</button>
        {msg ? <div className={`notice ${msg.kind}`} role="status">{msg.text}</div> : null}
      </form>

      <section>
        <p className="kicker">Waiting for an answer</p>
        {list === null ? <p className="muted">Loading…</p> : pending.length ? (
          <ul className="punch-list timeoff-list">
            {pending.map((r) => (
              <li key={r.id}>
                <span><strong>{fmtRange(r.from, r.to)}</strong><br /><span className="muted">{KINDS.find((k) => k[0] === r.kind)?.[1]}{r.note ? ` · ${r.note}` : ""}</span></span>
                <span className="t"><span className="badge badge-draft">Pending</span> <button className="btn btn-sm btn-ghost" onClick={() => cancel(r)}>Cancel</button></span>
              </li>
            ))}
          </ul>
        ) : <p className="muted">Nothing waiting.</p>}
      </section>

      <section>
        <p className="kicker">Answered</p>
        {list === null ? null : decided.length ? (
          <ul className="punch-list timeoff-list">
            {decided.map((r) => (
              <li key={r.id} className={`is-${r.status}`}>
                <span><strong>{fmtRange(r.from, r.to)}</strong><br /><span className="muted">{KINDS.find((k) => k[0] === r.kind)?.[1]}{r.reply ? ` · Office: ${r.reply}` : ""}</span></span>
                <span className="t"><span className={`badge ${r.status === "approved" ? "badge-ok" : r.status === "denied" ? "badge-warn" : ""}`}>{STATUS[r.status]}</span>
                  {r.status === "approved" && r.from >= todayISO() ? <> <button className="btn btn-sm btn-ghost" onClick={() => cancel(r)}>Cancel</button></> : null}</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted">No answered requests yet.</p>}
      </section>
      <p className="hint">Approved time off is visible to the office when they build the schedule. If a shift is still on your schedule for those days, ask the office.</p>
      <footer className="logout-foot">
        <button className="btn btn-outline btn-block" onClick={async () => { await fetch("/api/logout", { method: "POST", credentials: "same-origin" }); location.href = "/schedule"; }}>Log out</button>
      </footer>
    </div>
  );
}
