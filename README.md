# Crayons Staff

Live at **https://crayonstaff.com** (schedule at `/schedule`, my hours at `/clock`, office kiosk at `/kiosk`).

Staff site for the school: a phone-first **schedule** that tells each teacher where to be and whether they are covering the other age group, a **break clock** that records time only when a teacher scans their QR badge or card at the office kiosk, and an **hours report** for the admin team. Built with Next.js and deployed on Vercel, the same way as Crayons Pizza.

## What is where

| URL | Who | What |
| --- | --- | --- |
| `/schedule` | everyone | Sign in with your name and PIN. Teachers see **My Schedule** (today first, then the week, with "Covering Elementary today" bands, who else is in the room, notes from the office). Admins get the week builder, day board, staff and rooms, publishing. |
| `/clock` | teachers | My hours, read-only: current state, today's badge scans and the hours so far this week. Punching happens only at the kiosk. |
| `/kiosk` | the office tablet | Unlock once with the kiosk password. Scans QR badges with the camera, accepts USB/Bluetooth card and barcode readers (they type the code), or a code typed by hand. Shows the person, their state, and big buttons for what they can do. |
| `/admin/hours` | admins | Hours worked per person and per day for any date range, break time, missing punches flagged, CSV download, and a form to add or remove a punch. |
| `/badge` | each person | Their own digital badge (logo, name, position, QR code) and, when enabled, an **Add to Apple Wallet** button. The session decides whose badge; nobody can open another person's. |
| `/timeoff` | teachers | Ask for time off (dates, type, note), see pending and answered requests, cancel one. |
| `/admin/timeoff` | admins | Approve or deny requests with an optional reply; shows published shifts on the requested days. |
| `/admin/skynet` | admins | "Skynet" (beta): in-browser face recognition trial. The kiosk has a Skynet button: in that mode the camera recognizes an enrolled face (matched server-side via `POST /api/kiosk/face`, source `kiosk-face`) and hands over to the usual punch buttons. Opened by tapping the square next to the school name (admins only). Enroll from the camera or a photo; only a numeric face signature is stored (`faces:v1`), never a photo; Forget deletes it. Models are served from `public/models/`. |
| `/admin/badges` | admins | Printable QR badge for every active person. |

## How the break clock works

1. On the **Staff** tab, every person gets a badge code automatically. Open **Menu → Badges and QR codes** and print the page. Cut out the badges (or glue them to ID cards). The same code can be printed as a barcode or written to an NFC card if you prefer a card reader.
2. Put the tablet by the front office, open `/kiosk`, unlock it with `KIOSK_PASSWORD`. It stays unlocked for 90 days. The camera reads badges; a card reader plugged into the tablet works too because it "types" the code.
3. A teacher scans → the kiosk shows their name and state → they tap **Start break**, **End break**, **Clock in** or **Clock out**.
4. Teachers see their own punches and weekly hours under **My hours** (`/clock`); they cannot punch from the phone, so every entry comes from a badge scan or an office correction.
5. Hours = time between clock in and clock out, minus breaks. The hours page flags anything odd (no clock-out, a break with no end, a clock-in while already in). The office can add a missing punch or remove a wrong one on the same page. A shift that is never clocked out is treated as forgotten after 16 hours so the next day starts clean.

## Apple Wallet badges (optional)

Wallet passes are enabled on crayonstaff.com; the certificate expires 2027-12-21 and must be renewed before then (repeat the steps below and replace the three certificate variables).

Each person can add their badge to Apple Wallet from `/badge`. Apple only accepts passes signed with a certificate from an Apple Developer account ($99/year), so this stays off until you add it:

1. Join the Apple Developer Program and, in Certificates, Identifiers & Profiles, create a **Pass Type ID** (for example `pass.com.crayonstaff.badge`). Note your 10-character **Team ID**.
2. Create a certificate for that Pass Type ID (upload a CSR from Keychain Access), download it, and export it from Keychain as a `.p12`.
3. Convert and encode on a Mac or any machine with OpenSSL:
   ```bash
   openssl pkcs12 -in pass.p12 -clcerts -nokeys -out pass-cert.pem -legacy
   openssl pkcs12 -in pass.p12 -nocerts -out pass-key.pem -legacy      # choose a passphrase
   curl -o wwdr.cer https://www.apple.com/certificateauthority/AppleWWDRCAG4.cer
   openssl x509 -inform der -in wwdr.cer -out wwdr.pem
   base64 -i pass-cert.pem | tr -d '\n' > cert.b64 ; base64 -i pass-key.pem | tr -d '\n' > key.b64 ; base64 -i wwdr.pem | tr -d '\n' > wwdr.b64
   ```
4. In Vercel add `APPLE_PASS_TYPE_ID`, `APPLE_TEAM_ID`, `APPLE_PASS_CERT_B64`, `APPLE_PASS_KEY_B64`, `APPLE_PASS_KEY_PASSPHRASE` and `APPLE_WWDR_CERT_B64` with those values, then redeploy. The button appears on `/badge` automatically.

Google Wallet is not wired up; it needs a Google Pay & Wallet Console issuer account and a service-account key. The same badge page works on Android as a home-screen bookmark in the meantime.

## Deploy to Vercel

1. Push this repository to GitHub (already done) and in Vercel choose **Add New Project → Import** `Crayons-Staff`. Framework preset: Next.js.
2. **Storage tab → Create Database → Upstash Redis** (the free plan is plenty). Vercel adds the connection variables to the project. Without this the site still runs, but data lives in temporary server storage and is wiped on every deploy; the admin menu and hours page say so.
3. **Settings → Environment Variables**:
   - `AUTH_SECRET`: any long random string (for example from `openssl rand -base64 32`). Required; sign-in refuses to work without it.
   - `ADMIN_PASSWORD`: lets any admin account sign in with this password instead of their PIN.
   - `KIOSK_PASSWORD`: unlocks the office tablet. Falls back to `ADMIN_PASSWORD`.
   - `SCHOOL_NAME` (shown on the sign-in screen and badges) and `SCHOOL_TZ` (default `America/New_York`).
4. Deploy. Open `/schedule`, sign in as **Dana Reyes** (PIN `0000` in the sample data), go to **Staff** and replace the sample people with your real staff and PINs. Use **Menu → Reset demo data** if you want a blank week. Then publish the week.

See `.env.example` for every variable.

## Run it locally

```bash
npm install
cp .env.example .env.local   # optional; development works without any variables
npm run dev
```

Open http://localhost:3000. Without Redis, data is kept in `.data/` (ignored by git).

Checks:

```bash
npm test                      # schedule logic + clock math
npm run typecheck && npm run build
node scripts/e2e.mjs http://localhost:3000   # browser click-through against a running server (needs Playwright)
```

## Data

- **Schedule document** (one JSON object, key `schedule:state`): `settings`, `positions`, `locations`, `teachers` (name, role, usualArea, usualPositionId, usualLocationId, pin, active, badgeCode) and `assignments` (teacherId, date, start, end, area, locationId, positionId, coveringForTeacherId, note, and the `published` snapshot teachers actually see). Teachers receive a trimmed copy with no PINs, badge codes or drafts.
- **Time off** (key `timeoff:requests`): `{ id, teacherId, from, to, kind: vacation | sick | personal | other, note, status: pending | approved | denied | cancelled, createdAt, decidedAt, decidedBy, reply }`. Approved ranges ride along with `GET /api/state` so the shift editor can warn. New requests push to admins; decisions push to the teacher.
- **Roles**: `teacher`, `admin` (everything), and `scheduler` (schedule admin: builds and publishes the schedule, manages staff, rooms, classes and time off, opens the kiosk and badges, but never the hours report, CSV, punch fixes or Skynet; cannot grant full admin or change their own role).
- **Punches** (one array per local month, key `clock:YYYY-MM`): `{ id, teacherId, type: in | break_start | break_end | out, at (ISO), source: kiosk-qr | kiosk-card | kiosk-tap | admin (phone appears only on entries made before phone punching was removed), note }`.
- **Repeat**: the shift editor can copy a shift to chosen weekdays through an end date (one tap for Mon–Fri through June 30). Copies share a `seriesId`; a series shift offers "remove this and all later ones" and "apply these changes to the later ones". Days where the person already has that time slot are skipped.
- **Classes** (`classes`: `{ id, label, area }`) are tags a shift can carry in `classIds` (who the person is actually covering, e.g. a 4s teacher with a mixed 3s/4s group). They are part of the published snapshot and show on the teacher's card, the week list, the team grid and the admin views. Admins manage the list under Staff & rooms.
- **Paid hours** = clocked time minus breaks, counted only inside the published shift for that day (`paidMin`; time before the start or after the end is `unpaidMin`). Days with no published shift pay all clocked time. The kiosk states the schedule on every clock-out, and on clock-in only when the clock-in is after the scheduled start. The hours report, CSV, dashboard tile and My hours all use paid time.
- Logic lives in `public/s/core.js` (schedule) and `lib/clock.ts` (hours). The schedule UI itself is plain JavaScript in `public/s/`, served at `/schedule`; the clock, kiosk, hours and badges pages are React.

## Security notes

Sign-in cookies are signed with `AUTH_SECRET` and last 30 days; the kiosk cookie lasts 90 days. PINs are four digits and stored in the schedule document, which only admins can read: fine for a small school, not for anything sensitive. The badge code is the only thing on a QR badge, and a badge can only clock its own owner in and out on an unlocked kiosk.

## Updating the site

Every push to `main` deploys automatically on Vercel. Changing an environment variable needs a new deployment too: either push a commit, or in Vercel open Deployments, pick the latest one, and choose Redeploy from its menu.
