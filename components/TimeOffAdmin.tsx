"use client";
import { useCallback, useEffect, useState } from "react";
import { fmtRange, fmtWhen } from "./TimeOff";

type Kind = "vacation" | "sick" | "personal" | "other";
type Status = "pending" | "approved" | "denied" | "cancelled";
type Req = { id: string; teacherId: string; from: string; to: string; kind: Kind; note: string; leaveAt?: string; returnAt?: string; signature?: string; signedAt?: string; status: Status; createdAt: string; decidedAt?: string; reply?: string };
const KIND: Record<Kind, string> = { vacation: "Vacation", sick: "Sick", personal: "Personal", other: "Other" };
const STATUS: Record<Status, string> = { pending: "Pending", approved: "Approved", denied: "Not approved", cancelled: "Cancelled" };

/** The office side: approve or deny, with an optional reply the teacher sees. */
export function TimeOffAdmin({ names, shiftsOn }: { names: Record<string, string>; shiftsOn: Record<string, number> }) {
  const [list, setList] = useState<Req[] | null>(null);
  const [reply, setReply] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [showOld, setShowOld] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch("/api/timeoff", { credentials: "same-origin" });
    if (r.status === 401 || r.status === 403) { location.href = "/schedule?next=/admin/timeoff"; return; }
    setList((await r.json()).requests || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function decide(r: Req, status: "approved" | "denied") {
    setMsg("");
    const res = await fetch("/api/timeoff", { method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: r.id, status, reply: reply[r.id] || "" }) });
    const j = await res.json();
    if (!res.ok) { setMsg(j.error || "That did not go through."); return; }
    load();
  }

  const pending = (list || []).filter((r) => r.status === "pending");
  const old = (list || []).filter((r) => r.status !== "pending");
  return (
    <div className="stack" style={{ marginTop: 12 }}>
      {msg ? <div className="notice warn" role="alert">{msg}</div> : null}
      <section>
        <p className="kicker">Waiting for a decision ({pending.length})</p>
        {list === null ? <p className="muted">Loading…</p> : pending.length ? pending.map((r) => {
          const n = shiftsOn[r.id] || 0;
          return (
            <div className="card timeoff-card" key={r.id}>
              <div className="to-head"><strong>{names[r.teacherId] || r.teacherId}</strong><span className="badge">{KIND[r.kind]}</span></div>
              <div className="to-range">{fmtRange(r.from, r.to)}</div>
              <div className="muted">{fmtWhen(r)}</div>
              {r.note ? <blockquote className="note"><span className="note-label">Reason</span>{r.note}</blockquote> : null}
              {r.signature ? <p className="hint">Signed <em>{r.signature}</em>{r.signedAt ? ` on ${new Date(r.signedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}</p> : null}
              {n ? <p className="notice warn" style={{ marginTop: 8 }}>{n} published shift{n === 1 ? "" : "s"} on those days. If you approve, remove or reassign them on the Week page.</p> : <p className="hint">No published shifts on those days.</p>}
              <div className="field" style={{ marginTop: 8 }}><label htmlFor={`reply-${r.id}`}>Reply to them (optional)</label><input className="input" id={`reply-${r.id}`} value={reply[r.id] || ""} onChange={(e) => setReply({ ...reply, [r.id]: e.target.value })} placeholder="Enjoy! Please leave sub plans with the office." /></div>
              <div className="row-actions" style={{ marginTop: 10 }}>
                <button className="btn btn-primary" onClick={() => decide(r, "approved")}>Approve</button>
                <button className="btn btn-danger" onClick={() => decide(r, "denied")}>Don&apos;t approve</button>
              </div>
            </div>
          );
        }) : <p className="muted">Nothing waiting. New requests arrive here and as a notification in the app.</p>}
      </section>

      <section>
        <div className="section-head"><p className="kicker">Decided and cancelled ({old.length})</p>{old.length ? <button className="btn btn-sm btn-ghost" onClick={() => setShowOld(!showOld)}>{showOld ? "Hide" : "Show"}</button> : null}</div>
        {showOld && old.length ? (
          <div className="table-wrap"><table className="hours">
            <thead><tr><th>Name</th><th>Dates</th><th>Type</th><th>Status</th><th>Reply</th></tr></thead>
            <tbody>{old.map((r) => (
              <tr key={r.id}><td>{names[r.teacherId] || r.teacherId}</td><td>{fmtRange(r.from, r.to)}<br /><span className="muted">{fmtWhen(r)}</span></td><td>{KIND[r.kind]}<br /><span className="muted">{r.note}</span></td>
                <td><span className={`badge ${r.status === "approved" ? "badge-ok" : r.status === "denied" ? "badge-warn" : ""}`}>{STATUS[r.status]}</span></td><td>{r.reply || ""}</td></tr>
            ))}</tbody>
          </table></div>
        ) : null}
      </section>
    </div>
  );
}
