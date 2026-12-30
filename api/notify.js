// Ticket notifications by email: a new or resubmitted ticket goes to the reviewers;
// revision, approved and scheduled go to the hotel (the submitter and everyone with
// access to that hotel). The browser only says which ticket changed: this function
// reads the ticket with the caller's own login, works out what happened, and sends
// each email once (public.notify_log). Mail goes out through a Google Apps Script
// web app (apps-script/Code.gs).
// Needs SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SECRET_KEY, EDM_MAIL_URL, EDM_MAIL_SECRET.
import HOTELS from "./_hotels.js";

const PORTAL = "https://sbi-edm-approval.vercel.app";
const COMPANY = /^[^@\s,;<>]+@(swiss-belhotel|zesthotel)\.com$/i;
const ID_RE = /^edm-[a-z0-9]{6,40}$/;
const FRESH_MS = 2 * 60 * 60 * 1000; // only events of the last 2 hours

async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function when(iso) {
  // start_at is the Jakarta wall-clock time written by the form (YYYY-MM-DDTHH:MM)
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(iso || "");
  return m ? `${+m[3]} ${MON[+m[2] - 1]} ${m[1]}${m[4] ? ` ${m[4]}:${m[5]}` : ""} (Jakarta time)` : "";
}

export function build(ev, t, rv, prevStatus, extra = {}) {
  const s = t.summary || {};
  const hotel = HOTELS[t.hotel_code] || t.hotel_code;
  const camp = s.campaign || "Untitled campaign";
  const no = t.ticket || "";
  const link = `${PORTAL}/tickets/${encodeURIComponent(no || t.id)}`;
  const note = (rv && rv.data && rv.data.note) || "";
  const by = (rv && rv.data && rv.data.by) || "";
  const C = {
    submitted: prevStatus === "revision"
      ? { tag: "Resubmitted", color: "#2563eb", head: "A revised EDM is ready for review", line: `${hotel} has revised and resubmitted this EDM.` }
      : { tag: "New ticket", color: "#2563eb", head: "A new EDM is waiting for review", line: `${hotel} has submitted an EDM for approval.` },
    revision: { tag: "Needs revision", color: "#dc2626", head: "Your EDM needs a revision", line: "The reviewer sent your EDM back. Change what the note asks, then click Revise and resubmit on the ticket." },
    approved: { tag: "Approved", color: "#16a34a", head: "Your EDM is approved", line: "Your EDM is approved. Group Guest Loyalty & CRM Marketing will schedule it in Whizzmailer." },
    report_due: { tag: "Report due", color: "#d97706", head: "Time to fill in your EDM report", line: "The report for this EDM is now due (14 days after it started sending). Open the ticket, click Fill in the report and enter Sent, Read and Unique clicks from Whizzmailer. Read rate and click rate are worked out for you." },
    report_reminder: { tag: "Report overdue", color: "#dc2626", head: "Your EDM report is still missing", line: `The report for this EDM was due on ${extra.due ? when(extra.due).replace(/ \(Jakarta time\)$/, "") : "its due date"}. Open the ticket, click Fill in the report and enter Sent, Read and Unique clicks from Whizzmailer.` },
    scheduled: { tag: "Scheduled", color: "#16a34a", head: "Your EDM is scheduled", line: `Your EDM is scheduled in Whizzmailer${t.start_at ? ` and starts sending on ${when(t.start_at)}` : ""}. Fill in the report 14 days after it starts sending.` },
  }[ev];
  const rows = [["Ticket", no], ["Hotel", `${hotel} (${t.hotel_code})`], ["Campaign", camp], ["Send date", when(t.start_at)], ["PIC", s.pic || ""]]
    .filter((r) => r[1]);
  if (ev === "submitted" && t.owner_email) rows.push(["Submitted by", t.owner_email]);
  if (extra.due) rows.push(["Report due", when(extra.due).replace(/ \(Jakarta time\)$/, "")]);
  if (["revision", "approved", "scheduled"].includes(ev) && by) rows.push(["Reviewer", by]);
  const subject = `[EDM ${C.tag}] ${t.hotel_code} · ${camp}${no ? ` (${no})` : ""}`;
  const html = `<!doctype html><html><body style="margin:0;background:#f5f3ee;font-family:Helvetica,Arial,sans-serif;color:#2b2b2b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f3ee;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#fffffb;border:1px solid #e4e0d6;border-radius:10px">
<tr><td style="padding:22px 26px 6px"><div style="font-size:12px;letter-spacing:.08em;color:#8a8577;text-transform:uppercase">SBI EDM Approval</div>
<div style="display:inline-block;margin-top:12px;padding:3px 10px;border-radius:99px;font-size:12px;font-weight:bold;color:#fff;background:${C.color}">${esc(C.tag)}</div>
<h1 style="margin:10px 0 6px;font-family:Georgia,serif;font-weight:normal;font-style:italic;font-size:24px;color:#5e4501">${esc(C.head)}</h1>
<p style="margin:0 0 14px;font-size:15px;line-height:1.5">${esc(C.line)}</p></td></tr>
${note ? `<tr><td style="padding:0 26px 14px"><div style="border-left:3px solid ${C.color};background:#f7f5ef;padding:10px 14px;font-size:14px;line-height:1.5;white-space:pre-wrap"><b>Reviewer note</b><br>${esc(note)}</div></td></tr>` : ""}
<tr><td style="padding:0 26px 6px"><table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.5">${rows.map(([k, v]) => `<tr><td style="padding:2px 16px 2px 0;color:#8a8577;vertical-align:top">${esc(k)}</td><td style="padding:2px 0">${esc(v)}</td></tr>`).join("")}</table></td></tr>
<tr><td style="padding:16px 26px 24px"><a href="${link}" style="display:inline-block;background:#ee4e31;color:#fff;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:6px">Open ticket</a></td></tr>
</table><p style="font-size:12px;color:#8a8577;margin:14px 0 0">Sent automatically by the SBI EDM Approval portal. Please do not reply to this email.</p></td></tr></table></body></html>`;
  const text = `${C.head}\n\n${C.line}\n${note ? `\nReviewer note:\n${note}\n` : ""}\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nOpen ticket: ${link}\n`;
  return { subject, html, text };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  const base = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const anon = process.env.SUPABASE_ANON_KEY, secret = process.env.SUPABASE_SECRET_KEY;
  const mailUrl = process.env.EDM_MAIL_URL, mailSecret = process.env.EDM_MAIL_SECRET;
  if (!base || !anon || !secret || !mailUrl || !mailSecret) return res.status(200).json({ ok: false, skipped: "not set up" });

  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Sign in first." });
  let body;
  try { body = await readJson(req); } catch { return res.status(400).json({ error: "Invalid request." }); }
  const asCaller = { apikey: anon, authorization: `Bearer ${token}`, "content-type": "application/json" };

  // Test: a super admin sends a sample email to their own address only.
  if (body && (body.test === true || ["submitted", "resubmitted", "revision", "approved", "scheduled", "report_due", "report_reminder"].includes(body.test))) {
    const me = await fetch(`${base}/auth/v1/user`, { headers: asCaller });
    if (!me.ok) return res.status(401).json({ error: "Your session expired. Sign in again." });
    const who = (await me.json()).email || "";
    const adm = await fetch(`${base}/rest/v1/rpc/is_admin`, { method: "POST", headers: asCaller, body: "{}" });
    if (!adm.ok || (await adm.json()) !== true) return res.status(403).json({ error: "Only super admins can send a test." });
    const kind = body.test === true ? "submitted" : body.test;
    const ev = kind === "resubmitted" ? "submitted" : kind;
    const notes = { revision: 'Please change the button "SAVE THE DATE!" to "Book Now", then resubmit.', approved: "", scheduled: "Scheduled in Whizzmailer for 10:00." };
    const rv = ev === "submitted" || ev.startsWith("report") ? null : { status: ev, at: new Date().toISOString(), data: { note: notes[ev], by: who } };
    const mail = build(ev, { id: "edm-test", ticket: "EDM-SBME-2701-01", hotel_code: "SBME", start_at: "2027-01-15T10:00", owner_email: "marcom.merauke@swiss-belhotel.com", summary: { campaign: "New Year Staycation", pic: "Maria Gebze" } }, rv, kind === "resubmitted" ? "revision" : null, ev.startsWith("report") ? { due: "2027-01-29" } : {});
    mail.subject = "[Test] " + mail.subject;
    const r = await fetch(mailUrl, { method: "POST", redirect: "follow", headers: { "content-type": "text/plain" }, body: JSON.stringify({ secret: mailSecret, to: [who], ...mail }) });
    let out = {};
    try { out = await r.json(); } catch {}
    return res.status(out.ok ? 200 : 502).json(out.ok ? { ok: true, sentTo: who } : { error: out.error || `mail ${r.status}` });
  }

  const id = body && body.id;
  if (!ID_RE.test(id || "")) return res.status(400).json({ error: "Unknown ticket." });

  // 1. Read the ticket and its review with the caller's own login (security rules apply).
  const get = async (path, headers) => {
    const r = await fetch(`${base}/rest/v1/${path}`, { headers });
    if (!r.ok) throw Object.assign(new Error(`read ${r.status}`), { status: r.status === 401 ? 401 : 502 });
    return r.json();
  };
  try {
    const [tk] = await get(`tickets?id=eq.${id}&select=id,owner_email,ticket,hotel_code,start_at,state,submitted_at,summary`, asCaller);
    if (!tk) return res.status(404).json({ error: "Ticket not found." });
    const [rv] = await get(`reviews?ticket_id=eq.${id}&select=status,at,data`, asCaller);
    const sub = tk.submitted_at || "";

    // 2. What happened? A decision counts only if it is newer than the latest submission.
    let ev, at;
    if (rv && ["revision", "approved", "scheduled"].includes(rv.status) && rv.at >= sub) { ev = rv.status; at = rv.at; }
    else if (tk.state === "submitted" && tk.ticket && sub) { ev = "submitted"; at = sub; }
    else return res.status(200).json({ ok: true, skipped: "nothing to send" });
    if (!(Date.now() - Date.parse(at) < FRESH_MS)) return res.status(200).json({ ok: true, skipped: "old event" });
    if (ev !== "submitted") {
      const r = await fetch(`${base}/rest/v1/rpc/is_reviewer`, { method: "POST", headers: asCaller, body: "{}" });
      if (!r.ok || (await r.json()) !== true) return res.status(403).json({ error: "Only reviewers send decisions." });
    }

    // 3. Who gets it (worked out before anything is logged).
    const admin = { apikey: secret, "content-type": "application/json" };
    let to;
    if (ev === "submitted") to = (await get("reviewers?select=email", admin)).map((r) => r.email);
    else to = [tk.owner_email, ...(await get(`hotel_members?hotel_code=eq.${encodeURIComponent(tk.hotel_code)}&select=email`, admin)).map((r) => r.email)];
    to = [...new Set(to.filter(Boolean).map((e) => e.trim().toLowerCase()))].filter((e) => COMPANY.test(e));
    if (!to.length) return res.status(200).json({ ok: false, skipped: "no recipients" });
    const prev = rv && rv.data && Array.isArray(rv.data.history) ? rv.data.history.filter((h) => h.at < sub).pop() : null;
    const mail = build(ev, tk, rv, prev && prev.status);

    // 4. Send each event once: claim it in notify_log, and release the claim if sending fails.
    const key = `${id}:${ev}:${at}`;
    const lg = await fetch(`${base}/rest/v1/notify_log`, { method: "POST", headers: { ...admin, prefer: "return=minimal" }, body: JSON.stringify({ key, ticket_id: id, event: ev }) });
    if (lg.status === 409) return res.status(200).json({ ok: true, skipped: "already sent" });
    if (!lg.ok) return res.status(502).json({ error: `log ${lg.status}` });
    const unlog = () => fetch(`${base}/rest/v1/notify_log?key=eq.${encodeURIComponent(key)}`, { method: "DELETE", headers: admin }).catch(() => {});
    let out = {};
    try {
      const r = await fetch(mailUrl, { method: "POST", redirect: "follow", headers: { "content-type": "text/plain" }, body: JSON.stringify({ secret: mailSecret, to, ...mail }) });
      try { out = await r.json(); } catch { out = { error: `mail ${r.status}` }; }
    } catch (e) { out = { error: "mail unreachable" }; }
    if (!out.ok) { await unlog(); return res.status(502).json({ error: out.error || "mail failed" }); }
    return res.status(200).json({ ok: true, event: ev, sent: out.sent });
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.message || "Error" });
  }
}
