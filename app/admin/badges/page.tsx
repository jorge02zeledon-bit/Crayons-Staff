import type { Metadata } from "next";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { canManage } from "@/lib/session";
import { loadState } from "@/lib/schedule";

export const metadata: Metadata = { title: "Badges" };
export const dynamic = "force-dynamic";

/** Printable QR badges, one per person. A badge scan at the kiosk is the only way to clock. */
export default async function BadgesPage() {
  if (!(await canManage())) redirect("/schedule?next=/admin/badges");
  const state = await loadState();
  const people = state.teachers.filter((t) => t.active !== false);
  const cards = await Promise.all(people.map(async (t) => ({ t, svg: await QRCode.toString(`CS:${t.badgeCode}`, { type: "svg", margin: 1, errorCorrectionLevel: "H" }) })));
  const pos = new Map(state.positions.map((p) => [p.id, p.label]));

  return (
    <main className="page-wide">
      <header className="topbar no-print"><a className="btn btn-sm btn-ghost" href="/schedule#admin-menu">‹ Admin</a><h1 className="title" style={{ fontSize: 20 }}>Badges and QR codes</h1><a className="btn btn-sm btn-primary" href="javascript:window.print()">Print</a></header>
      <p className="notice no-print" style={{ marginTop: 12 }}>Print this page on card stock and cut out one badge per person. The kiosk reads the QR code with its camera; a barcode or card reader works too if you print the code as a barcode or store it on an NFC card. Scanning the badge at the kiosk is the only way to clock in or out; the phone app shows each person their own hours but cannot punch.</p>

      <section style={{ marginTop: 24 }}>
        <p className="kicker">Staff badges</p>
        <div className="badges">
          {cards.map(({ t, svg }) => (
            <div className="badge-card" key={t.id}>
              <img className="badge-logo" src="/logo.png" alt="" />
              <div dangerouslySetInnerHTML={{ __html: svg }} />
              <div className="bname">{t.name}</div>
              <div className="bsub">{pos.get(t.usualPositionId) || ""} · {state.settings.schoolName}</div>
              <div className="bcode">{t.badgeCode}</div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
