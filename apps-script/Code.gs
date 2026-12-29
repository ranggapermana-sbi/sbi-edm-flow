/**
 * SBI EDM Approval: email sender.
 * The portal (api/notify.js on Vercel) posts each notification here, and this
 * script sends it from the Google account that owns the script.
 *
 * Setup (once):
 * 1. Open script.google.com with the account that should send the emails, click New project,
 *    paste this whole file in place of the sample code, and save.
 * 2. Choose the function "setup" in the toolbar and click Run. Allow the permissions it asks for.
 *    Then open Execution log: it shows a secret. Copy it.
 * 3. Click Deploy > New deployment > type Web app.
 *    Execute as: Me. Who has access: Anyone. Click Deploy, then copy the Web app URL.
 * 4. In Vercel, add two environment variables: EDM_MAIL_URL (the Web app URL) and
 *    EDM_MAIL_SECRET (the secret from step 2). Then redeploy the portal.
 */

const SENDER_NAME = 'SBI EDM Approval';

function setup() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('SECRET');
  if (!secret) {
    secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('SECRET', secret);
  }
  MailApp.getRemainingDailyQuota(); // asks for the mail permission now
  Logger.log('EDM_MAIL_SECRET = ' + secret);
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return reply_({ ok: false, error: 'bad request' }); }
  const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret || req.secret !== secret) return reply_({ ok: false, error: 'unauthorized' });
  if (req.ping) return reply_({ ok: true, quota: MailApp.getRemainingDailyQuota() });

  const ok = /^[^@\s,;<>]+@(swiss-belhotel|zesthotel)\.com$/i;
  const to = (req.to || []).filter(function (a) { return ok.test(a); });
  if (!to.length || !req.subject) return reply_({ ok: false, error: 'no recipients' });

  MailApp.sendEmail({
    to: to.join(','),
    subject: String(req.subject).slice(0, 250),
    body: String(req.text || ''),
    htmlBody: String(req.html || ''),
    name: SENDER_NAME,
    noReply: true,
  });
  return reply_({ ok: true, sent: to.length });
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
