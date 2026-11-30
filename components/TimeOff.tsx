"use client";
import { useCallback, useEffect, useMemo, useState } from "react";

type Kind = "vacation" | "sick" | "personal" | "other";
type Status = "pending" | "approved" | "denied" | "cancelled";
type Req = { id: string; teacherId: string; from: string; to: string; kind: Kind; note: string; leaveAt?: string; returnAt?: string; signature?: string; status: Status; createdAt: string; decidedAt?: string; reply?: string };

const KINDS: [Kind, string][] = [["vacation", "Vacation"], ["sick", "Sick"], ["personal", "Personal"], ["other", "Other"]];
const STATUS: Record<Status, string> = { pending: "Pending", approved: "Approved", denied: "Denied", cancelled: "Cancelled" };
export const POLICY = "Please request time off at least two weeks in advance. If something urgent comes up and two weeks' notice is not possible, let the office know as soon as you can and we will work with you.";

function fmtDate(d: string) { return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }); }
export function fmtTime(hhmm?: string) { if (!hhmm) return ""; const [h, m] = hhmm.split(":").map(Number); const ap = h >= 12 ? "PM" : "AM"; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${ap}`; }
export function fmtRange(from: string, to: string) { return from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`; }
/** "Leaving at 1:00 PM, back 3:30 PM" or "All day" style detail for a request. */
export function fmtWhen(r: { from: string; to: string; leaveAt?: string; returnAt?: string }) {
  const parts: string[] = [];
  if (r.leaveAt) parts.push(`leaving at ${fmtTime(r.leaveAt)}`);
  if (r.returnAt) parts.push(`returning at ${fmtTime(r.returnAt)}`);
  return parts.length ? parts.join(", ") : r.from === r.to ? "all day" : "all days";
}
/** Red / yellow / green for a request. Yellow while the office is reviewing, green approved, red denied. */
export function TrafficLight({ status, size = "sm" }: { status: Status; size?: "sm" | "lg" }) {
  const lit = status === "pending" ? "yellow" : status === "approved" ? "green" : status === "denied" ? "red" : "none";
  return (
    <span className={`tlight tlight-${size}`} aria-hidden="true">
      <span className={`lamp red${lit === "red" ? " on" : ""}`} />
      <span className={`lamp yellow${lit === "yellow" ? " on" : ""}`} />
      <span className={`lamp green${lit === "green" ? " on" : ""}`} />
    </span>
  );
}
const STAGE: Record<Status, { title: string; detail: string }> = {
  pending: { title: "Being reviewed", detail: "Your request reached the office and is waiting for a decision. You will get a notification when it is decided." },
  approved: { title: "Approved", detail: "You are cleared for these dates. If a shift still shows on your schedule for them, ask the office." },
  denied: { title: "Not approved", detail: "The office could not approve this one. See the reply below, or talk to the office." },
  cancelled: { title: "Cancelled", detail: "You withdrew this request." },
};
/** Sent → Reviewed → Decided, with the current step marked. */
function Steps({ status }: { status: Status }) {
  const step = status === "pending" ? 1 : 2;
  const items = ["Sent", "Office reviewing", status === "approved" ? "Approved" : status === "denied" ? "Denied" : status === "cancelled" ? "Cancelled" : "Decision"];
  return (
    <ol className="steps" aria-label="Request progress">
      {items.map((label, i) => <li key={label} className={i < step ? "done" : i === step ? `now is-${status}` : ""}>{label}</li>)}
    </ol>
  );
}
function days(from: string, to: string) { return Math.round((Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / 86400000) + 1; }
function todayISO() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function daysUntil(iso: string) { return days(todayISO(), iso) - 1; }

/** The teacher's side: ask for time off and see what was decided. */
export function TimeOff({ name }: { name: string }) {
  const [list, setList] = useState<Req[] | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/timeoff", { credentials: "same-origin" });
    if (r.status === 401) { location.href = "/schedule?next=/timeoff"; return; }
    const got: Req[] = (await r.json()).requests || [];
    setList(got);
    setShowForm((s) => s || got.length === 0);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    if (!fd.get("agree")) { setMsg({ kind: "warn", text: "Please tick the box to confirm your electronic signature." }); return; }
    setBusy(true); setMsg(null);
    const body = { from: fd.get("from"), to: fd.get("to"), kind: fd.get("kind"), note: fd.get("note"), leaveAt: fd.get("leaveAt") || undefined, returnAt: fd.get("returnAt") || undefined, signature: fd.get("signature") };
    const r = await fetch("/api/timeoff", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) { setMsg({ kind: "warn", text: j.error || "Could not send that." }); return; }
    form.reset();
    setFrom(todayISO()); setTo(todayISO());
    setMsg({ kind: "ok", text: "Sent. The light stays yellow while the office reviews it, then turns green or red." });
    load();
  }
  async function cancel(r: Req) {
    if (!window.confirm(`Cancel your request for ${fmtRange(r.from, r.to)}?`)) return;
    const res = await fetch("/api/timeoff", { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: r.id, cancel: true }) });
    if (res.ok) load(); else setMsg({ kind: "warn", text: "Could not cancel that." });
  }

  // The request to headline: the first pending one, else the most recent decision.
  const headline = useMemo(() => {
    const l = list || [];
    return l.find((r) => r.status === "pending") || l.filter((r) => r.status !== "cancelled").sort((a, b) => (b.decidedAt || b.createdAt).localeCompare(a.decidedAt || a.createdAt))[0] || null;
  }, [list]);
  const shown = (list || []).filter((r) => r.status !== "cancelled");
  const shortNotice = from && to >= from && daysUntil(from) < 14;

  return (
    <div className="stack" style={{ marginTop: 12 }}>
      <p className="muted">{name}</p>

      {/* Where the latest request stands: a traffic light and the step it is on. */}
      {list === null ? <p className="muted">Loading…</p> : headline ? (
        <section className={`card status-card is-${headline.status}`} aria-live="polite">
          <TrafficLight status={headline.status} size="lg" />
          <div className="status-text">
            <p className="kicker">Your latest request</p>
            <h2>{STAGE[headline.status].title}</h2>
            <p className="status-when"><strong>{fmtRange(headline.from, headline.to)}</strong> <span className="muted">· {fmtWhen(headline)}</span></p>
            <Steps status={headline.status} />
            <p className="muted">{STAGE[headline.status].detail}</p>
            {headline.reply ? <blockquote className="note"><span className="note-label">From the office</span>{headline.reply}</blockquote> : null}
          </div>
        </section>
      ) : null}

      {!showForm ? <button className="btn btn-primary btn-block" type="button" onClick={() => setShowForm(true)}>Ask for time off</button> : null}
      {showForm ? (
        <form className="card section stack" onSubmit={submit} style={{ padding: 18 }}>
          <h2 style={{ fontSize: 18 }}>Ask for time off</h2>
          <p className="notice">{POLICY}</p>
          <div className="field-row">
            <div className="field"><label htmlFor="to-from">Date</label><input className="input" type="date" id="to-from" name="from" required value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></div>
            <div className="field"><label htmlFor="to-to">Last day (if more than one)</label><input className="input" type="date" id="to-to" name="to" required value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
          </div>
          <div className="field-row">
            <div className="field"><label htmlFor="to-leave">Leaving at</label><input className="input" type="time" id="to-leave" name="leaveAt" step="300" /><p className="hint">Leave blank if you are out from the start of the day.</p></div>
            <div className="field"><label htmlFor="to-return">Returning at</label><input className="input" type="time" id="to-return" name="returnAt" step="300" /><p className="hint">Leave blank if you are out the whole day.</p></div>
          </div>
          {from && to && to >= from ? <p className="hint">{days(from, to)} day{days(from, to) === 1 ? "" : "s"}: {fmtRange(from, to)}</p> : null}
          {shortNotice ? <p className="notice warn">This date is less than two weeks away. Please also tell the office directly so they can plan coverage.</p> : null}
          <div className="field"><label htmlFor="to-kind">Type</label><select className="select" id="to-kind" name="kind" defaultValue="vacation">{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div className="field"><label htmlFor="to-note">Reason for the request</label><textarea className="input" id="to-note" name="note" required minLength={3} placeholder="Doctor's appointment, family event, travel…" /></div>
          <div className="field sig-field">
            <label htmlFor="to-sig">Employee e-signature</label>
            <input className="input sig-input" id="to-sig" name="signature" required autoComplete="off" placeholder={name} />
            <p className="hint">Type your full name exactly as it appears here: <strong>{name}</strong>.</p>
            <label className="check"><input type="checkbox" name="agree" /> I confirm this is my electronic signature and that the information above is accurate.</label>
          </div>
          <button className="btn btn-primary btn-block" type="submit" disabled={busy}>Send request</button>
          {list && list.length ? <button className="btn btn-ghost btn-block" type="button" onClick={() => setShowForm(false)}>Close</button> : null}
          {msg ? <div className={`notice ${msg.kind}`} role="status">{msg.text}</div> : null}
        </form>
      ) : msg ? <div className={`notice ${msg.kind}`} role="status">{msg.text}</div> : null}

      <section>
        <p className="kicker">My requests</p>
        {list === null ? <p className="muted">Loading…</p> : shown.length ? (
          <ul className="punch-list timeoff-list">
            {shown.map((r) => (
              <li key={r.id} className={`is-${r.status}`}>
                <TrafficLight status={r.status} />
                <span><strong>{fmtRange(r.from, r.to)}</strong> <span className="muted">· {fmtWhen(r)}</span><br />
                  <span className="muted">{KINDS.find((k) => k[0] === r.kind)?.[1]} · {r.note}</span>
                  {r.reply ? <><br /><span className="muted">Office: {r.reply}</span></> : null}</span>
                <span className="t"><span className={`badge ${r.status === "approved" ? "badge-ok" : r.status === "denied" ? "badge-warn" : r.status === "pending" ? "badge-draft" : ""}`}>{STATUS[r.status]}</span>
                  {r.status === "pending" || (r.status === "approved" && r.from >= todayISO()) ? <> <button className="btn btn-sm btn-ghost" onClick={() => cancel(r)}>Cancel</button></> : null}</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted">No requests yet.</p>}
      </section>
      <p className="hint">Approved time off is visible to the office when they build the schedule. If a shift is still on your schedule for those days, ask the office.</p>
      <footer className="logout-foot">
        <button className="btn btn-outline btn-block" onClick={async () => { await fetch("/api/logout", { method: "POST", credentials: "same-origin" }); location.href = "/schedule"; }}>Log out</button>
      </footer>
    </div>
  );
}
