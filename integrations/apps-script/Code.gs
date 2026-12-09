/**
 * Aakar Foundry IT Helpdesk: mail relay (Google Apps Script web app)
 *
 * The helpdesk backend sends one JSON POST per email. This script checks a shared secret and sends the mail
 * from the Google account that owns it, using the Gmail API directly (not MailApp) so it can set the
 * Message-ID/In-Reply-To/References headers that keep one ticket's emails in a single mail thread instead of
 * each landing as a separate, unrelated message - see ONE-TIME SETUP below, step 2: this needs the Gmail API
 * enabled as an Advanced Service, which MailApp-only scripts do not need.
 *
 * ONE-TIME SETUP (details in docs/EMAIL-APPS-SCRIPT-SETUP.md):
 *   1. script.google.com -> New project -> paste this file into Code.gs
 *   2. Editor -> Services (+ next to "Services" in the left sidebar) -> add "Gmail API" -> Add.
 *      This also requires the Gmail API to be enabled in the script's linked Google Cloud project:
 *      Project Settings (gear icon) -> under "Google Cloud Platform (GCP) Project" -> click the project number/link
 *      -> in the Cloud Console that opens: APIs & Services -> Library -> search "Gmail API" -> Enable.
 *   3. Project Settings -> Script properties:  MAIL_SECRET = <long random text>   (same value as APPSCRIPT_SECRET in .env)
 *                                              ALLOWED_DOMAINS = yourcompany.com   (optional, comma separated)
 *   4. Run testEmail() once in the editor and accept the permission request (it now asks for Gmail send access,
 *      not just "send email as you" - that is expected, it is what lets this script set the thread headers)
 *   5. Deploy -> New deployment -> Web app -> Execute as: Me -> Who has access: Anyone -> copy the /exec URL
 *   6. After EVERY later change to this file: Deploy -> Manage deployments -> edit -> Version: New version -> Deploy
 *
 * Request body (JSON):
 *   { secret, to, subject, html, from_name?, reply_to?, logo_base64?, message_id?, in_reply_to?, references?,
 *     extra_headers?: { "Header-Name": "value", ... },
 *     attachments?: [{ base64, filename, content_type }, ...] }
 *   (reply_to: the address a reply should go to, e.g. the person who raised a ticket. The mail itself is still sent
 *    from this script's Google account; Google does not allow another sender address.
 *    message_id/in_reply_to/references: RFC 5322 headers, e.g. "<AF-1023-raiser@helpdesk.aakarfoundry.local>".
 *    Every email the backend sends about one ticket, to one recipient, carries the same in_reply_to/references
 *    value, so Gmail groups them into one conversation in that recipient's inbox instead of separate emails.
 *    attachments: zero or more real files (e.g. ticket attachments) to include as actual email attachments, not
 *    just mentioned in the HTML body - each sent on its own, visible as a separate file in the email.)
 * Response (JSON):
 *   { ok: true, remaining: <emails left today, approximate> }  or  { ok: false, error: "<reason>" }
 */

const PROPS = PropertiesService.getScriptProperties();
const MAX_SUBJECT_LENGTH = 200;
const MAX_HTML_LENGTH = 150000; // stays under Google's 200 KB body limit for Gmail accounts
const ADDR_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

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
    if (!ADDR_RE.test(to)) {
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

    // 4. send (raw MIME via the Gmail API, so Message-ID/In-Reply-To/References can be set for threading)
    const replyTo = String(data.reply_to || '').trim();
    const logoBytes = data.logo_base64 ? Utilities.base64Decode(String(data.logo_base64)) : null;
    const attachments = (Array.isArray(data.attachments) ? data.attachments : [])
      .filter(function (a) { return a && a.base64; })
      .map(function (a) {
        return {
          bytes: Utilities.base64Decode(String(a.base64)),
          filename: String(a.filename || 'attachment').trim(),
          contentType: String(a.content_type || 'application/octet-stream').trim(),
        };
      });
    const extraHeaders = (data.extra_headers && typeof data.extra_headers === 'object') ? data.extra_headers : {};
    const raw = buildRawMessage_({
      to: to,
      subject: subject,
      html: html,
      fromName: String(data.from_name || 'IT Helpdesk').slice(0, 80),
      replyTo: ADDR_RE.test(replyTo) ? replyTo : '',
      messageId: String(data.message_id || '').trim(),
      inReplyTo: String(data.in_reply_to || '').trim(),
      references: String(data.references || '').trim(),
      extraHeaders: extraHeaders,
      logoBytes: logoBytes,
      attachments: attachments,
    });
    Gmail.Users.Messages.send({ raw: raw }, 'me');
    return reply_({ ok: true, remaining: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return reply_({ ok: false, error: String(err) });
  }
}

/**
 * Builds a base64url-encoded RFC 5322 message: headers (including the thread headers, when given) plus a
 * multipart/related body of the HTML and, if given, an inline logo referenced in the HTML as cid:companylogo.
 * When m.attachments has one or more entries ({bytes, filename, contentType}), that related part is nested one
 * level deeper inside an outer multipart/mixed, with each real file as its own sibling part carrying
 * Content-Disposition: attachment - that is what makes every file show up as an actual attachment in the mail
 * client (each its own download), not just a name mentioned in the HTML text.
 */
function buildRawMessage_(m) {
  const relatedBoundary = 'af_' + Utilities.getUuid().replace(/-/g, '');
  const fromAddr = Session.getEffectiveUser().getEmail();
  const headers = [];
  headers.push('From: "' + encodeHeaderWord_(m.fromName) + '" <' + fromAddr + '>');
  headers.push('To: ' + m.to);
  if (m.replyTo) headers.push('Reply-To: ' + m.replyTo);
  headers.push('Subject: ' + encodeSubject_(m.subject));
  headers.push('MIME-Version: 1.0');
  if (m.messageId) headers.push('Message-ID: ' + m.messageId);
  if (m.inReplyTo) headers.push('In-Reply-To: ' + m.inReplyTo);
  if (m.references) headers.push('References: ' + m.references);
  // extra_headers from the backend (e.g. Auto-Submitted: auto-generated to prevent re-ingestion)
  if (m.extraHeaders) {
    Object.keys(m.extraHeaders).forEach(function (k) {
      var v = String(m.extraHeaders[k] || '').trim();
      if (k && v) headers.push(k + ': ' + v);
    });
  }

  const relatedParts = [];
  relatedParts.push(
    '--' + relatedBoundary,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    base64Wrap_(Utilities.newBlob(m.html).getBytes())
  );
  if (m.logoBytes) {
    relatedParts.push(
      '--' + relatedBoundary,
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <companylogo>',
      'Content-Disposition: inline; filename="logo.png"',
      '',
      base64Wrap_(m.logoBytes)
    );
  }
  relatedParts.push('--' + relatedBoundary + '--', '');
  const relatedBody = relatedParts.join('\r\n');

  const attachments = m.attachments || [];
  if (attachments.length === 0) {
    // no attachments: the related part is the whole body, as before
    headers.push('Content-Type: multipart/related; boundary="' + relatedBoundary + '"');
    const message = headers.join('\r\n') + '\r\n\r\n' + relatedBody;
    return Utilities.base64EncodeWebSafe(Utilities.newBlob(message).getBytes());
  }

  // one or more attachments: wrap the related (html+logo) part inside an outer multipart/mixed, with each
  // attachment as its own sibling part
  const mixedBoundary = 'af_' + Utilities.getUuid().replace(/-/g, '');
  headers.push('Content-Type: multipart/mixed; boundary="' + mixedBoundary + '"');

  const mixedParts = [];
  mixedParts.push(
    '--' + mixedBoundary,
    'Content-Type: multipart/related; boundary="' + relatedBoundary + '"',
    '',
    relatedBody
  );
  attachments.forEach(function (a) {
    mixedParts.push(
      '--' + mixedBoundary,
      'Content-Type: ' + (a.contentType || 'application/octet-stream'),
      'Content-Transfer-Encoding: base64',
      'Content-Disposition: attachment; filename="' + encodeHeaderWord_(a.filename || 'attachment') + '"',
      '',
      base64Wrap_(a.bytes)
    );
  });
  mixedParts.push('--' + mixedBoundary + '--', '');

  const message = headers.join('\r\n') + '\r\n\r\n' + mixedParts.join('\r\n');
  return Utilities.base64EncodeWebSafe(Utilities.newBlob(message).getBytes());
}

/** Base64, wrapped at 76 chars per line as RFC 2045 asks for (Gmail tolerates unwrapped, but this is correct). */
function base64Wrap_(bytes) {
  const b64 = Utilities.base64Encode(bytes);
  const lines = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.substring(i, i + 76));
  return lines.join('\r\n');
}

/** RFC 2047 encoded-word, for a header value (e.g. the display name) that might contain non-ASCII characters. */
function encodeHeaderWord_(s) {
  s = String(s).replace(/"/g, "'");
  if (/^[\x20-\x7e]*$/.test(s)) return s; // plain ASCII: no encoding needed
  return '=?UTF-8?B?' + Utilities.base64Encode(Utilities.newBlob(s).getBytes()) + '?=';
}

/** Same idea for the Subject header itself. */
function encodeSubject_(s) {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  return '=?UTF-8?B?' + Utilities.base64Encode(Utilities.newBlob(s).getBytes()) + '?=';
}

/**
 * Run this once from the editor (select it in the toolbar dropdown next to Run, then click Run) to test the
 * attachment path directly, bypassing the backend and the deployed /exec URL entirely. If the test email that
 * arrives has a real attached .txt file, the script (as currently saved) builds attachments correctly and the
 * problem is in the deployment version being served, or something outside this script. If it does NOT have an
 * attachment, the bug is in this script itself (or Google is stripping it) - tell me and paste the Executions
 * log for this run.
 */
function testAttachmentEmail() {
  const me = Session.getEffectiveUser().getEmail();
  const raw = buildRawMessage_({
    to: me,
    subject: 'Aakar Helpdesk attachment test',
    html: '<p>If two files (test-attachment-1.txt and test-attachment-2.txt) are attached to this email, the multi-attachment path works.</p>',
    fromName: 'IT Helpdesk',
    replyTo: '',
    messageId: '',
    inReplyTo: '',
    references: '',
    logoBytes: null,
    attachments: [
      { bytes: Utilities.newBlob('This is test attachment 1 from testAttachmentEmail().').getBytes(), filename: 'test-attachment-1.txt', contentType: 'text/plain' },
      { bytes: Utilities.newBlob('This is test attachment 2 from testAttachmentEmail().').getBytes(), filename: 'test-attachment-2.txt', contentType: 'text/plain' },
    ],
  });
  Gmail.Users.Messages.send({ raw: raw }, 'me');
  Logger.log('Attachment test email sent to ' + me);
}

/** Opening the /exec URL in a browser shows this, so you can see the deployment is alive. Sends nothing. */
function doGet() {
  return reply_({ ok: true, service: 'Aakar Helpdesk mail relay' });
}

/** Run this once from the editor: it triggers the permission request and sends you a test mail. */
function testEmail() {
  const me = Session.getEffectiveUser().getEmail();
  const raw = buildRawMessage_({
    to: me,
    subject: 'Aakar Helpdesk mail relay test',
    html: '<p>It works. This is the raw-MIME/Gmail-API path used for threaded ticket emails.</p>',
    fromName: 'IT Helpdesk',
    replyTo: '',
    messageId: '',
    inReplyTo: '',
    references: '',
    logoBytes: null,
    attachments: [],
  });
  Gmail.Users.Messages.send({ raw: raw }, 'me');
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
