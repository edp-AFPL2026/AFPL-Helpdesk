# Sending helpdesk email through Google Apps Script

The helpdesk sends email for: account approved / rejected, a ticket created (to the person who raised it AND to
whoever it is assigned to), ticket reassigned, a ticket about to go overdue (to the assignee), ticket closed, a
ticket nobody could be assigned to (to admins), hall booking approved / rejected, and remote-assistance requests.

Every email the backend sends about one ticket, to one person, carries the same thread headers, so Gmail (and most
other mail clients) show them as **one growing conversation per ticket per recipient** - the person who raised it
sees one thread for their ticket, the support member who owns it sees their own separate thread - instead of a new,
unrelated email landing every time something changes. This is why the script sends raw MIME through the **Gmail
API** rather than the simpler `MailApp.sendEmail`: only the Gmail API lets a script set the `Message-ID` /
`In-Reply-To` / `References` headers that threading depends on. See step 2 below - it is the one genuinely new
setup step compared to an older version of this script.

The backend sends each email to a small **Google Apps Script web app**, and the script sends
it from a Google account (Gmail or Google Workspace). The script is `integrations/apps-script/Code.gs`.

> **Status:** the backend side is tested against a fake web app that behaves like Google's (including its redirect), and
> `Code.gs` was run with simulated Google services. I could not test with a real Google account, so step 7 (the test
> email) is how you confirm it works with yours.

## Read this first: limits

| Account type | Email recipients per day (Google's published limit) |
|---|---|
| Normal Gmail account | **100** |
| Google Workspace account | **1,500** to outside addresses (2,000 inside your own domain) |

A ticket's lifecycle now sends roughly **3–5 emails** across its life (created - to both the raiser and the
assignee, possibly a due-soon reminder, closed, sometimes a remote or booking notice), each one added to its
thread rather than a brand-new email. On a free Gmail account that is about **20–30 tickets per day** before Google
stops sending until the next day. When the limit is hit, the helpdesk keeps working and the failure is written to
the log. There is no retry queue, so those emails are lost. If you expect more traffic, use a Google Workspace
account. (This per-recipient daily cap is a Gmail account limit, not specific to the Gmail API, so switching to the
Gmail API in this version does not change it.)

**Ticket emails:** when a ticket is assigned (new ticket, reassignment), the email to the support person is shown as sent
by the person who raised it ("Ravi Patil (via Aakar Foundry IT Helpdesk)"), carries the full ticket details, and
**Reply goes straight to that person**. The sender *address* stays the helpdesk Google account, because Google does not
let a script send as someone else. If you update from an older version, paste the new `Code.gs` and create a new
deployment version (Deploy → Manage deployments → pencil → New version), otherwise the reply-to is ignored.

Also: the email **comes from the address of the Google account that owns the script**, shown with the name
"Aakar Foundry IT Helpdesk". Replies go to that account. A "no-reply" sender is possible only with Google Workspace.

## Setup (about 10 minutes)

### 1. Create the script
1. Sign in to the Google account that should send the mail (a company-owned one, for example `helpdesk@...`).
2. Open https://script.google.com → **New project**. Rename it `Aakar Helpdesk Mail Relay`.
3. Delete the sample code in `Code.gs` and paste the whole of `integrations/apps-script/Code.gs`. **Save**.

### 2. Turn on the Gmail API (new in this version - needed for threading)
1. In the script editor's left sidebar, click **Services** (the **+** next to it).
2. Find **Gmail API** in the list, leave the identifier as `Gmail`, click **Add**.
3. This also needs the Gmail API switched on in the script's linked Google Cloud project: still in the editor,
   open **Project Settings** (gear icon) → under **Google Cloud Platform (GCP) Project** → click the project
   number/link shown there. That opens the Cloud Console → **APIs & Services** → **Library** → search
   **Gmail API** → **Enable**. (If it is already enabled, it will say so - nothing more to do.)
4. Back in the script editor, **Save**.

If you skip this step, sending fails with `Gmail is not defined` (see Troubleshooting).

### 3. Set the secret
1. Create a long random secret. For example, on your PC: `python -c "import secrets; print(secrets.token_urlsafe(32))"`
2. In the script editor: **Project Settings** (gear icon) → **Script properties** → **Add script property**:
   - `MAIL_SECRET` = the secret
   - `ALLOWED_DOMAINS` = `yourcompany.com` (optional but recommended; comma-separated; mail to other domains is refused)
3. **Save script properties**.

### 4. Give it permission to send mail
In the editor, choose the function **`testEmail`** in the toolbar and click **Run**. Google asks for permission:
**Review permissions** → choose the account → *"Google hasn't verified this app"* → **Advanced → Go to Aakar Helpdesk Mail Relay (unsafe)**
→ **Allow**. This warning is normal for a script you wrote yourself. The permission list now includes **"Send email
on your behalf"** via the Gmail API (broader than the old MailApp permission) - that is expected, it is what lets
the script set the thread headers. You receive a test email at that account.

### 5. Deploy it as a web app
**Deploy → New deployment** → gear icon → **Web app**:
- Execute as: **Me**
- Who has access: **Anyone**

Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

"Anyone" only means no Google sign-in is needed to call the URL. Nothing is sent without the secret, and with
`ALLOWED_DOMAINS` set, nothing is sent outside your company even if the secret leaked.

### 6. Check the deployment
Open the URL in a browser. You should see `{"ok":true,"service":"Aakar Helpdesk mail relay"}`. (This sends nothing.)

### 7. Connect the backend
In `backend/.env`:
```
APPSCRIPT_URL=https://script.google.com/macros/s/XXXXXXXX/exec
APPSCRIPT_SECRET=the-same-secret-as-MAIL_SECRET
```
Restart the backend.

### 8. Send a test email
```
python -m app.scripts.email_check someone@yourcompany.com
```
Expected: `OK: handed over for delivery`. Check the inbox and the spam folder. Then try the real thing: raise a test
ticket - you should get one email as the raiser, and (if auto-assign found someone) the assignee gets a separate
one. Change its status, close it, or email the other party from the ticket page: each of those should land as a
*reply inside the same email*, not a new one, in the inbox of whoever received the first one.

### 9. On the IIS server
Copy the two lines into the server's `.env`. The server needs **outbound HTTPS** to `script.google.com` and
`script.googleusercontent.com`. If your company uses a web proxy, set it for the service (the backend honours the
standard variable), for example:
```
nssm set AakarHelpdeskAPI AppEnvironmentExtra HTTPS_PROXY=http://proxy.yourcompany.local:8080
```
Then restart the service and run the email check once on the server.

## Threading and attachments (if you updated from an older version)

Two things changed together and both need the **new `Code.gs` pasted in and a new deployment version** (Deploy →
Manage deployments → pencil → Version: New version → Deploy - saving alone does nothing):

- **Every email about one ticket, to one recipient, now uses the exact same Subject line** (just `Ticket AF-1023:
  <title>`), with what actually happened (status change, comment, file attached, etc.) moved into the email body
  instead. Gmail only groups messages into one conversation when **both** the thread headers (Message-ID /
  In-Reply-To / References) **and** the Subject line match - matching headers with a different Subject (e.g. one
  email titled "Ticket AF-1035: PAPAPA" and another "Ticket AF-1035: Sameer sent you a file") show up as two
  separate emails even though the headers were correct. This is now fixed.
- **A file attached to a ticket is now sent as a real email attachment**, not just named in the text. The backend
  reads the stored file and sends it to the script as `attachment_base64`/`attachment_filename`/
  `attachment_content_type`; the script embeds it as a proper MIME attachment part. Files over 8 MB are skipped
  (the email still goes out, just without the file) - Google Apps Script's own request-size limit would otherwise
  fail the whole send.

## Good to know

- **Changing the script later:** saving is not enough. Use **Deploy → Manage deployments → pencil icon → Version: New
  version → Deploy**. The URL stays the same. Use the same menu if you ever need to see or redeploy it.
- **Changing the secret:** change `MAIL_SECRET` in Script properties and `APPSCRIPT_SECRET` in `.env`, then restart the backend.
- **Delivery to spam:** the first emails from a new sender can land in spam. Ask a few people to mark them **Not spam**.
- **Speed:** emails are sent after the page has already responded, so users never wait for them. Each takes 1–3 seconds.
- **If someone leaves:** the script belongs to one Google account. Use a shared company-owned account so it does not
  disappear with an employee.
- **Each ticket has two threads, not one:** the person who raised it and the support member it is assigned to are
  different inboxes, so each gets their own growing thread for the same ticket - there is no single thread shared
  between both of them (email cannot do that across two different mailboxes). If a ticket is reassigned, the new
  assignee starts a fresh thread of their own; the previous assignee's thread does not follow them.
- **Why the Gmail API instead of MailApp:** `MailApp.sendEmail` cannot set custom headers at all, so it has no way to
  tell Gmail two emails belong together. The Gmail API accepts a raw MIME message, which is the only way a script
  can set `Message-ID` / `In-Reply-To` / `References`.

## Troubleshooting

| What you see in the log or check script | Cause and fix |
|---|---|
| `Apps Script did not return JSON ... Who has access: Anyone` | The deployment is not public, or `APPSCRIPT_URL` is wrong / not the `/exec` URL. Redeploy with *Who has access: Anyone*. |
| `Apps Script refused the email: unauthorized` | `APPSCRIPT_SECRET` in `.env` differs from `MAIL_SECRET` in Script properties (check spaces). |
| `refused ... recipient domain not allowed` | The address is outside `ALLOWED_DOMAINS`. Add the domain or clear the property. |
| `refused ... Service invoked too many times for one day: email` | The daily limit is used up (table above). It resets the next day. |
| `refused ... Gmail is not defined` | Step 2 (Services → Gmail API) was skipped, or was added but not saved. Add it and Save. |
| `refused ... Gmail API has not been used in project ... before or it is disabled` | Step 2.3 (enabling the Gmail API in the Cloud Console) was skipped. Open the link in the error, click Enable, wait a minute, try again. |
| `refused ... You do not have permission to call Gmail.Users.Messages.send` | Step 4 was skipped, or permissions were granted before Step 2 was added. Run `testEmail` again and re-accept the (now broader) permission prompt, then deploy a new version. |
| Emails arrive but each one is a separate, unthreaded email instead of a reply | The deployed version predates this change. Paste the new `Code.gs` and create a new deployment version (Deploy → Manage deployments → pencil → New version) - saving alone is not enough. |
| Changes to the script have no effect | You saved but did not create a new version of the deployment. |
| `Failed to send email ... timed out` / connection errors | The server cannot reach Google. Check the firewall and proxy (step 9). |
| Email works from the check script but a user never got one | Look in the spam folder; check the address is spelled correctly in their profile. |
