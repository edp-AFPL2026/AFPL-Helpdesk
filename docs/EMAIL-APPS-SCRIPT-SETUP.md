# Sending helpdesk email through Google Apps Script

The helpdesk sends email for: account approved / rejected, ticket assigned, ticket closed, a ticket nobody could be
assigned to (to admins), hall booking approved / rejected, and remote-assistance requests.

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

The helpdesk sends roughly **2–3 emails per ticket** (assigned, closed, sometimes a remote or booking notice). On a free Gmail
account that is about **35–50 tickets per day** before Google stops sending until the next day. When the limit is hit,
the helpdesk keeps working and the failure is written to the log. There is no retry queue, so those emails are lost. If
you expect more traffic, use a Google Workspace account.

Also: the email **comes from the address of the Google account that owns the script**, shown with the name
"Aakar Foundry IT Helpdesk". Replies go to that account. A "no-reply" sender is possible only with Google Workspace.

## Setup (about 10 minutes)

### 1. Create the script
1. Sign in to the Google account that should send the mail (a company-owned one, for example `helpdesk@...`).
2. Open https://script.google.com → **New project**. Rename it `Aakar Helpdesk Mail Relay`.
3. Delete the sample code in `Code.gs` and paste the whole of `integrations/apps-script/Code.gs`. **Save**.

### 2. Set the secret
1. Create a long random secret. For example, on your PC: `python -c "import secrets; print(secrets.token_urlsafe(32))"`
2. In the script editor: **Project Settings** (gear icon) → **Script properties** → **Add script property**:
   - `MAIL_SECRET` = the secret
   - `ALLOWED_DOMAINS` = `yourcompany.com` (optional but recommended; comma-separated; mail to other domains is refused)
3. **Save script properties**.

### 3. Give it permission to send mail
In the editor, choose the function **`testEmail`** in the toolbar and click **Run**. Google asks for permission:
**Review permissions** → choose the account → *"Google hasn't verified this app"* → **Advanced → Go to Aakar Helpdesk Mail Relay (unsafe)**
→ **Allow**. This warning is normal for a script you wrote yourself. You receive a test email at that account.

### 4. Deploy it as a web app
**Deploy → New deployment** → gear icon → **Web app**:
- Execute as: **Me**
- Who has access: **Anyone**

Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

"Anyone" only means no Google sign-in is needed to call the URL. Nothing is sent without the secret, and with
`ALLOWED_DOMAINS` set, nothing is sent outside your company even if the secret leaked.

### 5. Check the deployment
Open the URL in a browser. You should see `{"ok":true,"service":"Aakar Helpdesk mail relay"}`. (This sends nothing.)

### 6. Connect the backend
In `backend/.env`:
```
APPSCRIPT_URL=https://script.google.com/macros/s/XXXXXXXX/exec
APPSCRIPT_SECRET=the-same-secret-as-MAIL_SECRET
```
Restart the backend.

### 7. Send a test email
```
python -m app.scripts.email_check someone@yourcompany.com
```
Expected: `OK: handed over for delivery`. Check the inbox and the spam folder. Then try the real thing: approve a test
sign-up in the Users page, and the person gets the approval email.

### 8. On the IIS server
Copy the two lines into the server's `.env`. The server needs **outbound HTTPS** to `script.google.com` and
`script.googleusercontent.com`. If your company uses a web proxy, set it for the service (the backend honours the
standard variable), for example:
```
nssm set AakarHelpdeskAPI AppEnvironmentExtra HTTPS_PROXY=http://proxy.yourcompany.local:8080
```
Then restart the service and run the email check once on the server.

## Good to know

- **Changing the script later:** saving is not enough. Use **Deploy → Manage deployments → pencil icon → Version: New
  version → Deploy**. The URL stays the same. Use the same menu if you ever need to see or redeploy it.
- **Changing the secret:** change `MAIL_SECRET` in Script properties and `APPSCRIPT_SECRET` in `.env`, then restart the backend.
- **Delivery to spam:** the first emails from a new sender can land in spam. Ask a few people to mark them **Not spam**.
- **Speed:** emails are sent after the page has already responded, so users never wait for them. Each takes 1–3 seconds.
- **If someone leaves:** the script belongs to one Google account. Use a shared company-owned account so it does not
  disappear with an employee.

## Troubleshooting

| What you see in the log or check script | Cause and fix |
|---|---|
| `Apps Script did not return JSON ... Who has access: Anyone` | The deployment is not public, or `APPSCRIPT_URL` is wrong / not the `/exec` URL. Redeploy with *Who has access: Anyone*. |
| `Apps Script refused the email: unauthorized` | `APPSCRIPT_SECRET` in `.env` differs from `MAIL_SECRET` in Script properties (check spaces). |
| `refused ... recipient domain not allowed` | The address is outside `ALLOWED_DOMAINS`. Add the domain or clear the property. |
| `refused ... Service invoked too many times for one day: email` | The daily limit is used up (table above). It resets the next day. |
| `refused ... You do not have permission to call MailApp.sendEmail` | Step 3 was skipped. Run `testEmail` from the editor and allow access, then deploy a new version. |
| Changes to the script have no effect | You saved but did not create a new version of the deployment. |
| `Failed to send email ... timed out` / connection errors | The server cannot reach Google. Check the firewall and proxy (step 8). |
| Email works from the check script but a user never got one | Look in the spam folder; check the address is spelled correctly in their profile. |
