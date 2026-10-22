/**
 * Aakar Foundry IT Helpdesk: mail relay (Google Apps Script web app)
 *
 * The helpdesk backend sends one JSON POST per email. This script checks a shared secret and sends the mail
 * from the Google account that owns the script.
 *
 * Setup (details in docs/EMAIL-APPS-SCRIPT-SETUP.md):
 *   1. script.google.com -> New project -> paste this file into Code.gs
 *   2. Project Settings -> Script properties:  MAIL_SECRET = <long random text>   (same value as APPSCRIPT_SECRET in .env)
 *                                              ALLOWED_DOMAINS = yourcompany.com   (optional, comma separated)
 *   3. Run testEmail() once in the editor and accept the permission request
 *   4. Deploy -> New deployment -> Web app -> Execute as: Me -> Who has access: Anyone -> copy the /exec URL
 *   5. After EVERY later change to this file: Deploy -> Manage deployments -> edit -> Version: New version -> Deploy
 *
 * Request body (JSON):
 *   { secret, to, subject, html, from_name?, logo_base64? }
 * Response (JSON):
 *   { ok: true, remaining: <emails left today> }  or  { ok: false, error: "<reason>" }
 */

const PROPS = PropertiesService.getScriptProperties();
const MAX_SUBJECT_LENGTH = 200;
const MAX_HTML_LENGTH = 150000; // stays under Google's 200 KB body limit for Gmail accounts

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);

    // 1. shared secret (web apps cannot read HTTP headers, so the secret travels in the body over HTTPS)
    const secret = PROPS.getProperty('MAIL_SECRET');
    if (!secret || !safeEqual_(String(data.secret || ''), secret)) {
      return reply_({ ok: false, error: 'unauthorized' });
    }

    // 2. basic validation: exactly one recipient
    const to = String(data.to || '').trim();
    const subject = String(data.subject || '').trim();
    const html = String(data.html || '');
    if (!to || !subject || !html) {
      return reply_({ ok: false, error: 'to, subject and html are required' });
    }
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) {
      return reply_({ ok: false, error: 'invalid recipient address' });
    }
    if (subject.length > MAX_SUBJECT_LENGTH || html.length > MAX_HTML_LENGTH) {
      return reply_({ ok: false, error: 'subject or body too long' });
    }

    // 3. optional allow-list of recipient domains
    const allowed = (PROPS.getProperty('ALLOWED_DOMAINS') || '')
      .split(',')
      .map(function (d) { return d.trim().toLowerCase(); })
      .filter(Boolean);
    if (allowed.length && allowed.indexOf(to.split('@').pop().toLowerCase()) === -1) {
      return reply_({ ok: false, error: 'recipient domain not allowed' });
    }

    // 4. send
    const options = {
      to: to,
      subject: subject,
      body: 'Please view this message in an email program that can show HTML.',
      htmlBody: html,
      name: String(data.from_name || 'IT Helpdesk').slice(0, 80),
    };
    if (data.logo_base64) {
      // the HTML refers to it as <img src="cid:companylogo">
      options.inlineImages = {
        companylogo: Utilities.newBlob(Utilities.base64Decode(String(data.logo_base64)), 'image/png', 'logo.png'),
      };
    }
    MailApp.sendEmail(options);
    return reply_({ ok: true, remaining: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return reply_({ ok: false, error: String(err) });
  }
}

/** Opening the /exec URL in a browser shows this, so you can see the deployment is alive. Sends nothing. */
function doGet() {
  return reply_({ ok: true, service: 'Aakar Helpdesk mail relay' });
}

/** Run this once from the editor: it triggers the permission request and sends you a test mail. */
function testEmail() {
  const me = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail(me, 'Aakar Helpdesk mail relay test', 'It works. Emails left today: ' + MailApp.getRemainingDailyQuota());
  Logger.log('Test email sent to ' + me);
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Compares two strings without stopping at the first difference. */
function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
