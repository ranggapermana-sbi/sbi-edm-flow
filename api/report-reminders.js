// Daily: emails the hotel when an EDM's report is due (14 days after it starts sending)
// and once more 7 days later if the report is still missing. Each email goes once
// (public.notify_log). Runs from the Vercel cron in vercel.json, which sends
// "Authorization: Bearer <CRON_SECRET>".
// Needs SUPABASE_URL, SUPABASE_SECRET_KEY, CRON_SECRET, EDM_MAIL_URL, EDM_MAIL_SECRET.
import { build } from "./notify.js";

const COMPANY = /^[^@\s,;<>]+@(swiss-belhotel|zesthotel)\.com$/i;
const REPORT_DAYS = 14, REMIND_AFTER = 7;
const DAY = 864e5;
const jktToday = (now = Date.now()) => new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);

// Which email a ticket needs today: "report_due", "report_reminder" or null.
// sent: Map of event -> Jakarta date it was sent. The reminder waits 7 days after the first email.
export function pick(startAt, today, sent) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(startAt || "")) return null;
  const due = addDays(startAt.slice(0, 10), REPORT_DAYS);
  const late = daysBetween(due, today);
  if (late < 0) return null;
  if (!sent.has("report_due")) return { kind: "report_due", due };
  if (!sent.has("report_reminder") && daysBetween(sent.get("report_due"), today) >= REMIND_AFTER) return { kind: "report_reminder", due };
  return null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const cron = process.env.CRON_SECRET;
  if (!cron || req.headers.authorization !== `Bearer ${cron}`) return res.status(401).json({ error: "Not allowed." });
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SECRET_KEY, mailUrl = process.env.EDM_MAIL_URL, mailSecret = process.env.EDM_MAIL_SECRET;
  if (!base || !key || !mailUrl || !mailSecret) return res.status(200).json({ ok: false, skipped: "not set up" });

  const headers = { apikey: key, "content-type": "application/json" };
  const get = async (path) => {
    const r = await fetch(`${base}/rest/v1/${path}`, { headers });
    if (!r.ok) throw new Error(`read ${path.split("?")[0]} ${r.status}`);
    return r.json();
  };
  const today = jktToday();
  const out = { today, sent: [], skipped: 0, errors: [] };
  try {
    const scheduled = await get("reviews?status=eq.scheduled&select=ticket_id");
    const ids = scheduled.map((r) => r.ticket_id);
    if (!ids.length) return res.status(200).json(out);
    const inList = `in.(${ids.map((i) => `"${i}"`).join(",")})`;
    const [tickets, reports, logs] = await Promise.all([
      get(`tickets?id=${inList}&select=id,owner_email,ticket,hotel_code,start_at,summary`),
      get(`edm_reports?ticket_id=${inList}&select=ticket_id`),
      get(`notify_log?ticket_id=${inList}&event=in.(report_due,report_reminder)&select=ticket_id,event,sent_at`),
    ]);
    const done = new Set(reports.map((r) => r.ticket_id));
    const sentBy = new Map();
    logs.forEach((l) => { if (!sentBy.has(l.ticket_id)) sentBy.set(l.ticket_id, new Map()); sentBy.get(l.ticket_id).set(l.event, jktToday(Date.parse(l.sent_at))); });
    const members = new Map();

    for (const t of tickets) {
      if (done.has(t.id)) { out.skipped++; continue; }
      const p = pick(t.start_at, today, sentBy.get(t.id) || new Map());
      if (!p) { out.skipped++; continue; }
      try {
        if (!members.has(t.hotel_code)) members.set(t.hotel_code, (await get(`hotel_members?hotel_code=eq.${encodeURIComponent(t.hotel_code)}&select=email`)).map((r) => r.email));
        const to = [...new Set([t.owner_email, ...members.get(t.hotel_code)].filter(Boolean).map((e) => e.trim().toLowerCase()))].filter((e) => COMPANY.test(e));
        if (!to.length) { out.skipped++; continue; }
        const lkey = `${t.id}:${p.kind}`;
        const lg = await fetch(`${base}/rest/v1/notify_log`, { method: "POST", headers: { ...headers, prefer: "return=minimal" }, body: JSON.stringify({ key: lkey, ticket_id: t.id, event: p.kind }) });
        if (lg.status === 409) { out.skipped++; continue; }
        if (!lg.ok) throw new Error(`log ${lg.status}`);
        const mail = build(p.kind, t, null, null, { due: p.due });
        let ok = false, err = "";
        try {
          const r = await fetch(mailUrl, { method: "POST", redirect: "follow", headers: { "content-type": "text/plain" }, body: JSON.stringify({ secret: mailSecret, to, ...mail }) });
          const j = await r.json().catch(() => ({}));
          ok = !!j.ok; err = j.error || `mail ${r.status}`;
        } catch (e) { err = "mail unreachable"; }
        if (!ok) {
          await fetch(`${base}/rest/v1/notify_log?key=eq.${encodeURIComponent(lkey)}`, { method: "DELETE", headers }).catch(() => {});
          throw new Error(err);
        }
        out.sent.push(`${t.ticket || t.id} ${p.kind} -> ${to.length}`);
      } catch (e) { out.errors.push(`${t.ticket || t.id}: ${e.message}`); }
    }
    return res.status(200).json(out);
  } catch (e) {
    out.errors.push(e.message);
    return res.status(500).json(out);
  }
}
