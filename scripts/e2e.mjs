/* End-to-end click-through against a running server: node scripts/e2e.mjs http://localhost:3000 outDir */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
// Playwright may be installed globally (as in the cloud sandbox) or locally.
const req = createRequire(import.meta.url);
let pw;
try { pw = req("playwright"); } catch { pw = createRequire("/opt/node22/lib/node_modules/")("playwright"); }
const { chromium } = pw;

const base = process.argv[2] || "http://localhost:3000";
const outDir = process.argv[3] || "dist/e2e";
fs.mkdirSync(outDir, { recursive: true });
const failures = [];
const check = (c, m) => { console.log((c ? "  ok   " : "  FAIL ") + m); if (!c) failures.push(m); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
let page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/ERR_CERT|fonts\.g|ERR_NAME|status of 40[13]/.test(m.text())) errors.push(m.text()); });
const shot = (n) => page.screenshot({ path: path.join(outDir, n + ".png"), fullPage: true });
const text = async (sel = "body") => (await page.locator(sel).innerText()).replace(/\s+/g, " ");

async function login(name, pin) {
  await page.goto(base + "/schedule/");
  await page.waitForSelector("#who");
  await page.selectOption("#who", { label: name.includes("Dana") ? name + " (admin)" : name });
  await page.fill("#pin", pin);
  await page.locator("button[type=submit]").click();
}

console.log("[Teacher sign-in and schedule]");
await login("Maria Lopez", "1111");
await page.waitForSelector(".sgrid");
let t = await text();
check(/Good (morning|afternoon|evening), Maria/.test(t), "Maria signed in and lands on the dashboard");
check(/Team schedule/i.test(t) && t.includes("Maria Lopez (you)"), "team grid shows Maria's row first");
check((await page.locator(".shiftchip.sc-cross").count()) >= 1, "cross-coverage chips in the grid");
check(!t.includes("Draft") && !t.includes("draft"), "no drafts visible to a teacher");
await page.waitForFunction(() => !/…/.test(document.querySelector("#tile-clocked strong")?.textContent || "…"), null, { timeout: 8000 }).catch(() => {});
check(/Clocked this week/i.test(t), "clocked-hours tile present");
await shot("00-teacher-dash");
await page.locator(".tab", { hasText: "My day" }).click();
await page.waitForSelector(".today-card, .empty-today");
t = await text();
check(t.includes("My hours"), "my hours link in header");
await shot("01-teacher-schedule");

console.log("[My badge]");
await page.goto(base + "/badge");
await page.waitForSelector(".badge-card-lg");
t = await text(".badge-card-lg");
check(t.includes("Maria Lopez"), "badge page shows the signed-in person");
check((await page.locator(".badge-card-lg img.badge-logo").count()) === 1 && (await page.locator(".badge-card-lg svg").count()) === 1, "badge has logo and QR");
const mariaCodeEarly = (await page.locator(".badge-card-lg .bcode").innerText()).trim();
const walletStatus = (await page.request.get(base + "/api/wallet/apple")).status();
check(walletStatus === 503, "wallet pass reports not configured (got " + walletStatus + ")");
await page.goto(base + "/schedule");
await page.waitForSelector(".sgrid");
console.log("[My hours: read-only on the phone; punches come only from the kiosk]");
check((await page.request.post(base + "/api/clock", { data: { type: "in" } })).status() === 405, "phone cannot punch (POST /api/clock is 405)");
await page.locator("a", { hasText: "My hours" }).click();
await page.waitForSelector(".status-big");
t = await text();
check(t.includes("Not clocked in") && /scan your badge/i.test(t), "my hours starts as not clocked in and points to the kiosk");
check((await page.locator("button", { hasText: /Clock in|Start break|Clock out/ }).count()) === 0, "no punch buttons on the phone");
const clockJson = await (await page.request.get(base + "/api/clock")).json();
if (clockJson.shift) check(/Your shift is scheduled .+ Paid time stops at/.test(t) && (await page.locator(".shift-notice").count()) === 1, "my hours shows the paid-time notice");
else check((await page.locator(".shift-notice").count()) === 0, "no paid-time notice without a shift today");
// The office kiosk (its own cookie jar) records Maria's day.
const kApi = await browser.newContext();
const kReq = kApi.request;
await kReq.post(base + "/kiosk/login", { form: { password: "kiosk123" } });
const whoami = await (await kReq.post(base + "/api/kiosk", { data: { badgeCode: mariaCodeEarly } })).json();
check(whoami.teacher && whoami.teacher.name === "Maria Lopez", "kiosk API recognizes Maria's badge");
for (const type of ["in", "break_start", "break_end", "out"]) {
  const r = await kReq.post(base + "/api/kiosk", { data: { badgeCode: mariaCodeEarly, type, source: "kiosk-qr" } });
  check(r.ok(), "kiosk punch " + type + " (" + r.status() + ")");
}
await kApi.close();
await page.reload();
await page.waitForSelector(".punch-list");
t = await text();
check(/Clocked in/.test(t) && /Break started/.test(t) && /Clocked out/.test(t) && t.includes("Not clocked in"), "kiosk punches show on the phone page");
await shot("02-my-hours");
await page.goto(base + "/schedule/");
await page.waitForSelector(".greeting");
await page.locator("button", { hasText: "Log out" }).first().click();
await page.waitForSelector("#who");

console.log("[Time off: teacher asks, admin decides]");
await login("Maria Lopez", "1111");
await page.waitForSelector(".sgrid");
check((await page.locator(".tab", { hasText: "Time off" }).count()) === 1, "teacher tab bar has Time off");
check((await page.locator(".topbar .brand-mark").count()) === 0, "teachers get no hidden door");
check((await page.request.get(base + "/api/admin/faces")).status() === 403, "face list is admin only");
await page.goto(base + "/timeoff");
await page.waitForSelector("#to-from");
const d1 = new Date(); d1.setDate(d1.getDate() + 14); const d2 = new Date(d1); d2.setDate(d2.getDate() + 1);
const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
check(/two weeks in advance/i.test(await text()), "policy shown");
await page.fill("#to-from", iso(d1)); await page.fill("#to-to", iso(d2));
await page.fill("#to-leave", "12:30"); await page.fill("#to-return", "15:00");
await page.selectOption("#to-kind", "personal");
await page.fill("#to-note", "Family trip");
await page.fill("#to-sig", "Maria Lopez");
await page.locator("button", { hasText: "Send request" }).click();
await page.waitForTimeout(300);
check(/confirm your electronic signature/i.test(await text()), "signature box must be ticked");
await page.locator("input[name=agree]").check();
await page.locator("button", { hasText: "Send request" }).click();
await page.waitForSelector(".notice.ok");
await page.waitForTimeout(400);
t = await text();
check(/Pending/.test(t) && /Family trip/i.test(t) && /leaving at 12:30 PM, returning at 3:00 PM/.test(t), "request listed as pending with times");
check((await page.locator(".status-card.is-pending .lamp.yellow.on").count()) === 1 && /Being reviewed/.test(await text(".status-card")) && /Office reviewing/.test(await text(".steps")), "yellow light: being reviewed");
const noReason = await (await page.request.post(base + "/api/timeoff", { data: { from: iso(d1), to: iso(d1), kind: "sick", note: "", signature: "Maria Lopez" } })).json();
check(/reason/i.test(noReason.error || ""), "reason is required");
const badSig = await (await page.request.post(base + "/api/timeoff", { data: { from: iso(d1), to: iso(d1), kind: "sick", note: "Dentist", signature: "M Lopez" } })).json();
check(/signature must match/i.test(badSig.error || ""), "signature must match the name");
const bad = await (await page.request.post(base + "/api/timeoff", { data: { from: iso(d2), to: iso(d1), note: "x y z", signature: "Maria Lopez" } })).status();
check(bad === 400, "end before start is rejected");
await page.goto(base + "/schedule/");
await page.waitForSelector(".greeting");
await page.locator("button", { hasText: "Log out" }).first().click();
await page.waitForSelector("#who");
await login("Dana Reyes", "0000");
await page.waitForSelector(".sgrid");
await page.locator(".tab", { hasText: "Menu" }).click();
await page.waitForSelector(".menu-card");
t = await text();
check(/1 waiting/.test(t) && (await page.locator(".tabbar .tab", { hasText: "Time off" }).count()) === 1, "admin menu and tab bar show the request waiting");
await page.goto(base + "/admin/timeoff");
await page.waitForSelector(".timeoff-card");
t = await text(".timeoff-card");
check(t.includes("Maria Lopez") && /Family trip/.test(t) && /Signed Maria Lopez/.test(t) && /leaving at 12:30 PM/.test(t), "admin sees Maria's request with reason, times and signature");
await page.fill(".timeoff-card input.input", "Enjoy the trip");
await page.locator(".timeoff-card button.btn-primary", { hasText: "Approve" }).click();
await page.waitForTimeout(500);
t = await text();
check(/Nothing waiting/.test(t), "request approved and cleared from the queue");
// Shift editor warns on an approved day.
await page.goto(base + "/schedule/#admin-week");
await page.waitForSelector(".day-tabs");
const warn = await page.evaluate(async (dateIso) => {
  const st = window.__staffSchedule.getState();
  const r = await fetch("/api/state", { credentials: "same-origin" }).then((x) => x.json());
  return (r.timeOff || []).some((o) => o.teacherId === "t_maria" && o.from <= dateIso && o.to >= dateIso);
}, iso(d1));
check(warn, "approved time off is sent with the admin state");
// Teacher sees the answer.
await page.locator(".tab", { hasText: "Menu" }).click(); await page.waitForSelector(".menu-card");
await page.locator("button", { hasText: "Log out" }).first().click();
await page.waitForSelector("#who");
await login("Maria Lopez", "1111");
await page.waitForSelector(".sgrid");
await page.goto(base + "/timeoff");
await page.waitForSelector(".timeoff-list");
t = await text();
check(/Approved/.test(t) && /Enjoy the trip/.test(t), "teacher sees the approval and the reply");
check((await page.locator(".status-card.is-approved .lamp.green.on").count()) === 1 && (await page.locator(".timeoff-list .tlight .lamp.green.on").count()) >= 1, "green light after approval, on the card and in the list");
const forbidden = await (await page.request.patch(base + "/api/timeoff", { data: { id: "x", status: "approved" } })).status();
check(forbidden === 403 || forbidden === 404, "teacher cannot approve (got " + forbidden + ")");
await page.goto(base + "/schedule/");
await page.waitForSelector(".greeting");
await page.locator("button", { hasText: "Log out" }).first().click();
await page.waitForSelector("#who");

console.log("[Admin: schedule edit saves to the server]");
await login("Dana Reyes", "0000");
await page.waitForSelector(".sgrid");
check((await page.locator("button.shiftchip").count()) > 10, "admin dashboard chips are editable buttons");
await shot("02b-admin-dash");
await page.locator(".tab", { hasText: "Week" }).click();
await page.waitForSelector(".day-tabs");
t = await text("#app");
check(t.includes("Hours"), "admin tab bar links to Hours");
const beforeCount = await page.evaluate(() => window.__staffSchedule.getState().assignments.length);
await page.locator("button", { hasText: /Add a shift on/ }).click();
await page.waitForSelector("#editor-form");
await page.selectOption("#f-teacher", "t_dana"); // the director: admins can be scheduled too
await page.waitForTimeout(100);
await page.locator("label.seg-el").click(); // Dana works in both areas, so pick one
await page.locator(".chip", { hasText: "Afternoon" }).click();
await page.selectOption("#f-location", "loc_office");
await page.selectOption("#f-position", "pos_office");
await page.locator("#editor-form label.chip-check", { hasText: "3 Year Old" }).first().click();
await page.locator("#editor-form label.chip-check", { hasText: "VPK A" }).first().click();
check((await page.locator("#editor-form label.chip-check.is-active").count()) === 2, "two classes tagged on the shift");
await page.locator("button", { hasText: "all school year" }).click();
await page.waitForTimeout(200);
check((await page.locator("#editor-form input[name=repeatDays]:checked").count()) === 5, "Mon-Fri selected for the repeat");
const repeatHint = await text("#repeat-count");
const repeatN = Number((repeatHint.match(/Adds (\d+) more/) || [0, 0])[1]);
check(repeatN > 20, "repeat preview counts the school year: " + repeatHint.slice(0, 60));
await page.locator(".sheet button[type=submit]", { hasText: "publish now" }).click();
await page.waitForTimeout(800);
const afterCount = await page.evaluate(() => window.__staffSchedule.getState().assignments.length);
check(afterCount === beforeCount + 1 + repeatN, "shift plus its repeats added (" + (afterCount - beforeCount) + ")");
const series = await page.evaluate(() => { const st = window.__staffSchedule.getState(); const mine = st.assignments.filter((a) => a.seriesId); const ids = new Set(mine.map((a) => a.seriesId)); return { n: mine.length, series: ids.size, published: mine.filter((a) => a.published).length, dows: new Set(mine.map((a) => new Date(a.date + "T12:00:00").getDay())).size }; });
check(series.series === 1 && series.n === repeatN + 1 && series.published === series.n && series.dows === 5, "copies share one series, are published, and fall on weekdays");
await page.reload();
await page.waitForSelector(".day-tabs");
const reloaded = await page.evaluate(() => window.__staffSchedule.getState().assignments.length);
check(reloaded === afterCount, "shift persisted on the server after reload (got " + reloaded + ")");
const tagged = await page.evaluate(() => { const st = window.__staffSchedule.getState(); const a = st.assignments.find((x) => x.classIds && x.classIds.length === 2); return a ? { live: a.classIds.slice().sort(), pub: a.published && a.published.classIds } : null; });
check(tagged && tagged.live.join() === "c_3yo,c_vpk_a" && Array.isArray(tagged.pub) && tagged.pub.length === 2, "class tags saved and published");
await page.locator(".tab", { hasText: "Dash" }).click();
await page.waitForSelector(".sgrid");
check((await text(".sgrid")).includes("3 Year Old, VPK A"), "team grid shows the class tags");
await shot("03-admin-week");
// Edit one copy later in the series: remove it and everything after it.
const mid = await page.evaluate(() => { const st = window.__staffSchedule.getState(); const mine = st.assignments.filter((a) => a.seriesId).sort((a, b) => a.date.localeCompare(b.date)); const a = mine[Math.floor(mine.length / 2)]; return { id: a.id, date: a.date }; });
for (let i = 0; i < 80; i++) {
  if (await page.locator("button[data-action=edit-assignment][data-id='" + mid.id + "']").count()) { await page.locator("button[data-action=edit-assignment][data-id='" + mid.id + "']").click(); break; }
  const tab = page.locator(".day-tab[data-date='" + mid.date + "']");
  if (await tab.count()) { await tab.click(); await page.waitForTimeout(120); continue; }
  await page.locator("button[aria-label='Next week']").first().click();
  await page.waitForTimeout(120);
}
await page.waitForSelector("#editor-form");
const seriesBtn = page.locator("button[data-action=delete-series]");
check((await seriesBtn.count()) === 1, "series shift offers removing the later ones");
const beforeDel = await page.evaluate(() => window.__staffSchedule.getState().assignments.length);
const delN = Number(((await seriesBtn.innerText()).match(/the (\d+) later/) || [0, 0])[1]) + 1;
await seriesBtn.click();
await page.waitForSelector(".dialog");
await page.locator(".dialog button", { hasText: /^Remove \d+ shifts$/ }).click();
await page.waitForTimeout(600);
const afterDel = await page.evaluate(() => window.__staffSchedule.getState().assignments.length);
check(afterDel === beforeDel - delN, "this and later shifts removed (" + delN + "), earlier ones kept");

console.log("[Skynet (beta): hidden door, enrollment API]");
await page.locator(".tab", { hasText: "Dash" }).click();
await page.waitForSelector(".sgrid");
check((await page.locator(".topbar .brand-mark[href='/admin/skynet']").count()) === 1, "admin dashboard has the hidden square door");
check((await page.locator(".tabbar .tab-brand .brand-mark[href='/admin/skynet']").count()) === 1, "sidebar square is a door too (wide screens)");
await page.locator(".topbar .brand-mark").click();
await page.waitForSelector(".skynet-readout");
await page.waitForFunction(() => { const el = document.querySelector(".skynet-readout"); return el && !/Loading the recognition model/.test(el.textContent || ""); }, null, { timeout: 60000 });
t = await text(".skynet-readout");
check(!/could not load/i.test(t), "recognition model loads in the browser: " + t.slice(0, 60));
const fake = Array.from({ length: 128 }, (_, i) => Math.sin(i) / 10);
const enroll = await (await page.request.post(base + "/api/admin/faces", { data: { teacherId: "t_maria", descriptor: fake } })).json();
check(enroll.ok && enroll.samples === 1, "enrolls a face sample for Maria");
const badDesc = await (await page.request.post(base + "/api/admin/faces", { data: { teacherId: "t_maria", descriptor: [1, 2, 3] } })).status();
check(badDesc === 400, "rejects a malformed descriptor");
await page.reload();
await page.waitForSelector(".punch-list li");
check((await text(".punch-list")).includes("Maria Lopez"), "enrolled list shows Maria");
page.once("dialog", (d) => d.accept());
await page.locator(".punch-list button", { hasText: "Forget" }).first().click();
await page.waitForTimeout(500);
check(!(await text()).includes("1 sample"), "forget removes the face");
await page.goto(base + "/schedule/");
await page.waitForSelector(".sgrid");

console.log("[Admin: class list]");
await page.locator(".tab", { hasText: "Staff" }).click();
await page.waitForSelector("#classes");
check((await page.locator("#classes button.chip").count()) === 18, "eighteen classes to choose from");
await page.locator("#classes button", { hasText: "Add a class" }).click();
await page.waitForSelector("#class-form");
await page.fill("#c-label", "VPK C");
await page.locator("#class-form button[type=submit]").click();
await page.waitForTimeout(500);
check((await text("#classes")).includes("VPK C"), "new class added");

console.log("[Admin: add a classroom from the menu]");
await page.locator(".tab", { hasText: "Menu" }).click();
await page.waitForSelector(".menu-card");
await page.locator("button", { hasText: "Add a classroom" }).click();
await page.waitForSelector("#location-form");
await page.fill("#l-name", "Room 204");
await page.locator("#location-form label.seg-el").click();
await page.fill("#l-detail", "Upstairs, second door");
await page.locator("#location-form button[type=submit]").click();
await page.waitForTimeout(600);
check((await text("#rooms")).includes("Room 204"), "new classroom listed under rooms");
await page.reload();
await page.waitForSelector("#rooms");
check((await text("#rooms")).includes("Room 204") && (await text("#rooms")).includes("Upstairs"), "classroom persisted on the server");

console.log("[Admin: remove a person who left]");
await page.locator(".tab", { hasText: "Staff" }).click();
await page.waitForSelector(".staff-list");
const staffBefore = await page.locator(".staff-row").count();
const alexShifts = await page.evaluate(() => window.__staffSchedule.getState().assignments.filter((a) => a.teacherId === "t_alex").length);
check(alexShifts > 0, "Alex has shifts before removal (" + alexShifts + ")");
check((await page.locator("button[aria-label='Remove Dana Reyes']").count()) === 0, "no Remove button for the signed-in admin");
await page.locator("button[aria-label='Remove Alex Rivera']").click();
await page.waitForSelector(".dialog");
t = await text(".dialog");
check(/shifts? on the schedule will be removed too/.test(t), "confirmation mentions the shifts");
await page.locator(".dialog button", { hasText: "Remove Alex" }).click();
await page.waitForTimeout(800);
const staffAfter = await page.locator(".staff-row").count();
const alexAfter = await page.evaluate(() => { const st = window.__staffSchedule.getState(); return { t: st.teachers.some((x) => x.id === "t_alex"), a: st.assignments.filter((a) => a.teacherId === "t_alex").length, f: st.settings.formerStaff && st.settings.formerStaff.t_alex }; });
check(staffAfter === staffBefore - 1 && !alexAfter.t && alexAfter.a === 0 && alexAfter.f === "Alex Rivera", "Alex removed with shifts, name kept for the hours report");
await page.reload();
await page.waitForSelector(".staff-list");
check(!(await text(".staff-list.section")).includes("Alex Rivera"), "removal persisted on the server");

console.log("[Schedule admin: edits shifts, never sees hours]");
{
  // Dana (full admin) makes Tom a schedule admin.
  const cur = (await (await page.request.get(base + "/api/state")).json()).state;
  cur.teachers.find((t) => t.id === "t_tom").role = "scheduler";
  check((await page.request.put(base + "/api/state", { data: cur })).ok(), "full admin can set the schedule-admin role");
  await page.locator(".tab", { hasText: "Menu" }).click(); await page.waitForSelector(".menu-card");
  await page.locator("button", { hasText: "Log out" }).first().click(); await page.waitForSelector("#who");
  await page.selectOption("#who", "t_tom"); await page.fill("#pin", "2222"); await page.locator("button[type=submit]").click();
  await page.waitForSelector(".sgrid");
  check((await page.locator("button.shiftchip").count()) > 10, "schedule admin sees editable shift chips");
  check((await page.locator(".tab", { hasText: "Week" }).count()) === 1 && (await page.locator(".tab", { hasText: "Hours" }).count()) === 0, "tabs include Week but not Hours");
  check((await page.locator(".brand-mark").count()) === 0, "no Skynet door for a schedule admin");
  await page.locator(".tab", { hasText: "Menu" }).click(); await page.waitForSelector(".menu-card");
  check(!(await text("#app")).includes("Hours worked"), "menu has no Hours worked button");
  check((await page.request.get(base + "/admin/hours.csv")).status() === 403, "hours CSV is refused");
  await page.goto(base + "/admin/hours"); check(new URL(page.url()).pathname !== "/admin/hours", "hours page redirects away");
  await page.goto(base + "/admin/timeoff"); await page.waitForSelector(".timeoff-card, .muted"); check(page.url().includes("/admin/timeoff"), "time-off review opens");
  const mine = (await (await page.request.get(base + "/api/state")).json());
  check(mine.role === "scheduler" && Array.isArray(mine.state.assignments) && mine.state.assignments.some((a) => a.published === null || a.published), "schedule admin receives the full schedule document");
  const sneaky = JSON.parse(JSON.stringify(mine.state)); sneaky.teachers.find((t) => t.id === "t_tom").role = "admin";
  check((await page.request.put(base + "/api/state", { data: sneaky })).status() === 403, "cannot promote self to full admin");
  const st2 = JSON.parse(JSON.stringify(mine.state)); st2.settings.adminContact = "x"; 
  check((await page.request.put(base + "/api/state", { data: st2 })).ok(), "can save ordinary schedule changes");
  await page.goto(base + "/schedule/"); await page.waitForSelector(".sgrid");
  await page.locator(".tab", { hasText: "Menu" }).click(); await page.waitForSelector(".menu-card");
  await page.locator("button", { hasText: "Log out" }).first().click(); await page.waitForSelector("#who");
  await login("Dana Reyes", "0000"); await page.waitForSelector(".sgrid");
  const back = (await (await page.request.get(base + "/api/state")).json()).state;
  back.teachers.find((t) => t.id === "t_tom").role = "teacher";
  await page.request.put(base + "/api/state", { data: back });
}

console.log("[Admin: badges and hours]");
await page.goto(base + "/admin/badges");
await page.waitForSelector(".badge-card");
const badgeCount = await page.locator(".badge-card").count();
check(badgeCount >= 7, "badge per person (" + badgeCount + ")");
const mariaCode = await page.locator(".badge-card", { hasText: "Maria Lopez" }).locator(".bcode").innerText();
check(/^[A-Z2-9]{8}$/.test(mariaCode), "badge code format " + mariaCode);
await shot("04-badges");
await page.goto(base + "/admin/hours");
await page.waitForSelector("table.hours");
t = await text();
check(t.includes("Maria Lopez") && /Paid hours/i.test(t) && /Outside shift/i.test(t), "hours report lists Maria with paid-hours columns");
await page.locator(".row-actions a", { hasText: "Today" }).click();
await page.waitForSelector(".day-nav");
const todayLabel = await text(".day-nav-label");
await page.locator(".day-nav a[aria-label='Previous day']").click();
await page.waitForSelector(".day-nav");
const prevLabel = await text(".day-nav-label");
const u = new URL(page.url());
check(prevLabel !== todayLabel && u.searchParams.get("from") === u.searchParams.get("to"), "arrow steps back one day: " + prevLabel);
await page.locator(".day-nav a[aria-label='Next day']").click();
await page.waitForSelector(".day-nav");
check((await text(".day-nav-label")) === todayLabel, "arrow steps forward again to today");
await shot("05-hours");
const csv = await page.evaluate(async () => (await fetch("/admin/hours.csv")).text());
check(csv.startsWith("name,date,clock_in,clock_out,scheduled_start,scheduled_end") && csv.includes("paid_minutes") && csv.includes("Maria Lopez"), "CSV downloads with paid columns");
// Add a manual punch and see it
await page.selectOption("#px-who", "t_tom");
await page.selectOption("#px-type", "in");
const today = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()));
await page.fill("#px-date", today);
await page.fill("#px-time", "07:30");
await page.locator("button", { hasText: "Add punch" }).click();
await page.waitForLoadState("networkidle");
await page.waitForSelector("table.hours");
t = await text();
check(t.includes("Tom Nguyen") && t.includes("No clock-out recorded"), "manual punch added and flagged as open");
// Multi-select removal: pick every punch of Tom's and remove them together.
await page.locator("summary", { hasText: "Remove punches" }).click();
const tomRows = page.locator(".punch-pick li", { hasText: "Tom Nguyen" });
const tomN = await tomRows.count();
check(tomN >= 1, "Tom's punches listed for removal (" + tomN + ")");
for (let i = 0; i < tomN; i++) await tomRows.nth(i).locator("input[type=checkbox]").check();
check((await text("button:has-text('Remove selected')")).includes("(" + tomN + ")"), "remove button counts the selection");
page.once("dialog", (d) => d.accept());
await page.locator("button", { hasText: "Remove selected" }).click();
const gone = await page.waitForFunction(() => !Array.from(document.querySelectorAll("table.hours")).some((t) => (t.innerText || "").includes("Tom Nguyen")), null, { timeout: 15000 }).then(() => true).catch(() => false);
check(gone, "selected punches removed together");

console.log("[Kiosk: unlock, card reader entry, QR flow]");
// A fresh browser (the office tablet): nobody signed in, so the kiosk asks for its password.
const kctx = await browser.newContext({ viewport: { width: 820, height: 1180 } });
const kpage = await kctx.newPage();
kpage.on("pageerror", (e) => errors.push("kiosk pageerror: " + e.message));
await kpage.goto(base + "/kiosk");
await kpage.waitForSelector("#password");
await kpage.fill("#password", "wrong");
await kpage.locator("button[type=submit]").click();
await kpage.waitForSelector("#password");
check((await kpage.locator("body").innerText()).includes("not right"), "wrong kiosk password rejected");
await kpage.fill("#password", "kiosk123");
await kpage.locator("button[type=submit]").click();
await kpage.waitForSelector("input[aria-label='Badge code']");
await kpage.waitForLoadState("networkidle"); await kpage.waitForTimeout(400); // let React hydrate before typing
const page0 = page; const pageK = kpage;
// the rest of this section runs on the kiosk page
const _page = page; page = pageK;
await page.fill("input[aria-label='Badge code']", mariaCode);
await page.keyboard.press("Enter");
try { await page.waitForSelector(".kiosk-person", { timeout: 8000 }); }
catch { console.log("  kiosk page said: " + (await text()).slice(0, 300) + " | code used: " + mariaCode); }
t = await text(".kiosk-person");
check(t.includes("Maria Lopez") && t.includes("Not clocked in"), "kiosk recognizes Maria's badge");
await shot("06-kiosk-person");
await page.locator(".kiosk-actions button", { hasText: "Clock in" }).click();
await page.waitForSelector(".kiosk-done");
t = await text(".kiosk-done");
check(/Maria Lopez clocked in/.test(t), "kiosk clocked Maria in");
check(!(await page.locator(".scanner").isVisible()) && (await page.locator(".kiosk-done-full").count()) === 1, "confirmation shows on its own after the punch");
// Skynet on the kiosk: the face endpoint answers for an unlocked tablet, and the button exists.
check((await page.locator("button", { hasText: "Skynet" }).count()) === 1, "kiosk has a Skynet button");
const noMatch = await (await page.request.post(base + "/api/kiosk/face", { data: { descriptor: Array.from({ length: 128 }, () => 0.9) } })).json();
check(noMatch.match === false, "face endpoint answers no-match for an unknown face");
const badFace = await (await page.request.post(base + "/api/kiosk/face", { data: { descriptor: [1] } })).status();
check(badFace === 400, "face endpoint rejects a bad signature");
{
  await page0.goto(base + "/schedule/"); await page0.waitForFunction(() => window.__staffSchedule && window.__staffSchedule.getState());
  // The server judges "late" in the school's time zone, not the test machine's.
  const nyNow = new Date().toLocaleTimeString("en-US", { timeZone: "America/New_York", hour12: false, hour: "2-digit", minute: "2-digit" });
  const nowMin = Number(nyNow.slice(0, 2)) % 24 * 60 + Number(nyNow.slice(3, 5));
  const nyDate = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const shiftStart = await page0.evaluate((iso) => { const st = window.__staffSchedule.getState(); const mine = st.assignments.filter((a) => a.published && a.published.teacherId === "t_maria" && a.published.date === iso).map((a) => a.published.start).sort(); return mine[0] || null; }, nyDate);
  const late = shiftStart ? nowMin >= Number(shiftStart.slice(0, 2)) * 60 + Number(shiftStart.slice(3, 5)) + 1 : false;
  if (late) check(/Your shift is scheduled .+ Clocked in at/.test(t) && !/Paid time/.test(t), "late clock-in states the schedule, no pay wording");
  else check(!/Your shift is scheduled/.test(t), "on-time or early clock-in gets no notice");
}
const sayLine = await text(".kiosk-done .say");
check(/Maria/.test(sayLine) && !/_/.test(sayLine), "kiosk greets Maria by name: " + sayLine);
check((await text(".kiosk .topbar")).includes("Voice"), "kiosk has a voice toggle");
await page.fill("input[aria-label='Badge code']", "CS:" + mariaCode);
await page.keyboard.press("Enter");
await page.waitForSelector(".kiosk-person");
t = await text(".kiosk-person");
check(t.includes("Working"), "second scan shows Working with break/out options");
await page.locator(".kiosk-actions button", { hasText: "Clock out" }).click();
await page.waitForSelector(".kiosk-done");
t = await text(".kiosk-done");
await page0.goto(base + "/schedule/"); await page0.waitForFunction(() => window.__staffSchedule && window.__staffSchedule.getState());
const hasShiftToday = await page0.evaluate((iso) => { const st = window.__staffSchedule.getState(); return st.assignments.some((a) => a.published && a.published.teacherId === "t_maria" && a.published.date === iso); }, new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }));
if (hasShiftToday) check(/Your shift is scheduled .+ Paid time stops at/.test(t), "clock-out shows the paid-time notice: " + (t.match(/Your shift[^\n]*/) || [""])[0]);
else check(!/Paid time stops/.test(t), "no paid-time notice without a shift today");
check(!/late/i.test(t), "notice never says late");
await page.fill("input[aria-label='Badge code']", "NOPE1234");
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
t = await text();
check(/not recognized/.test(t), "unknown badge rejected");
await shot("07-kiosk-after");
page = _page; await kctx.close();

console.log("[Access control]");
const ctx2 = await browser.newContext();
const p2 = await ctx2.newPage();
const r1 = await p2.request.get(base + "/api/state");
check(r1.status() === 401, "state requires sign-in");
const rf = await p2.request.post(base + "/api/kiosk/face", { data: { descriptor: Array.from({ length: 128 }, () => 0.1) } });
check(rf.status() === 403, "face endpoint needs an unlocked tablet");
const r2 = await p2.request.post(base + "/api/kiosk", { data: { badgeCode: mariaCode } });
check(r2.status() === 403, "kiosk API needs an unlocked tablet");
const r3 = await p2.request.get(base + "/admin/hours.csv");
check(r3.status() === 403, "CSV is admin only");
await p2.goto(base + "/admin/hours");
check(p2.url().includes("/schedule"), "hours page redirects to sign-in");
const r4 = await p2.request.get(base + "/api/wallet/apple");
check(r4.status() === 401, "wallet pass needs sign-in");
await p2.goto(base + "/badge");
check(p2.url().includes("/schedule"), "badge page redirects to sign-in");
await ctx2.close();

await browser.close();
console.log("\nConsole/page errors: " + errors.length); errors.forEach((e) => console.log("  " + e));
if (failures.length || errors.length) { console.log(failures.length + " failure(s)"); process.exit(1); }
console.log("All checks passed. Screenshots in " + outDir);
