# Hosting the Aakar Helpdesk on IIS (Windows Server)

> **Status of this guide:** the application itself is tested. The IIS files (`web.config`, the PowerShell scripts)
> follow the standard URL Rewrite / ARR / NSSM pattern but were written without a Windows server at hand, so do
> the first install on a test machine or VM and use the checklist in section 9 before going live.

## 1. How it fits together

```
Employee browser
      │  https://helpdesk.yourcompany.local
      ▼
 ┌─────────────────────────── Windows Server ────────────────────────────┐
 │  IIS site "AakarHelpdesk"                                             │
 │    • serves the React build (static files)                            │
 │    • URL Rewrite + ARR: /api/* and /media/*  ──►  127.0.0.1:8050      │
 │                                                                       │
 │  Windows service "AakarHelpdeskAPI" (NSSM)  =  uvicorn + FastAPI      │
 │      │                                                                │
 │      ├──► Firebase Firestore over the internet (the database)         │
 │      ├──► Google Apps Script over the internet (sends the email)      │
 │      └──► Google Drive over the internet (ticket images)              │
 └───────────────────────────────────────────────────────────────────────┘
```

Why this layout:
- IIS has no native "run a Python ASGI app" mode. Running FastAPI as its own Windows service and letting IIS proxy to it
  is the dependable approach and the one that is easy to move to the cloud later.
- Browser and API share one address, so there is no CORS to configure and the `/api` calls "just work".
- The API listens on `127.0.0.1` only. Nobody can reach it except through IIS.

## 2. What to install on the server

| Item | Notes |
|---|---|
| Windows Server 2019/2022 (or Windows 10/11 for a test box) | |
| **IIS** | Server Manager → Add Roles → Web Server (IIS). Or PowerShell below. |
| **URL Rewrite 2.1** | Microsoft download (IIS extension) |
| **Application Request Routing (ARR) 3.0** | Microsoft download (IIS extension). Install *after* URL Rewrite. |
| **Python 3.12 (64-bit)** | python.org installer, tick *"Install for all users"* and *"Add python.exe to PATH"* |
| PostgreSQL 16 | **Only if you do not use Firebase** (`DATABASE_BACKEND=sql`). EDB installer. |
| **NSSM** | https://nssm.cc, unzip e.g. to `C:\tools\nssm\` (use the `win64` folder's `nssm.exe`) |
| Node.js LTS | **Only on the PC where you build the frontend.** Not needed on the server. |

IIS features via PowerShell (Server editions):
```powershell
Install-WindowsFeature Web-Server, Web-Static-Content, Web-Default-Doc, Web-Http-Errors,
  Web-Http-Logging, Web-Filtering, Web-Stat-Compression, Web-Mgmt-Console -IncludeManagementTools
```

## 3. Copy the files and create the Python environment

Suggested folders:
```
C:\apps\aakar-helpdesk\
    backend\          <- the "backend" folder from the zip
    frontend-dist\    <- the built frontend (step 6)
    logs\             <- service logs (created by the script)
    backups\          <- database backups
```

```powershell
cd C:\apps\aakar-helpdesk\backend
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install --upgrade pip
.\.venv\Scripts\pip install -r requirements.txt
```

## 4. Database and configuration

**Option A (your choice): Firebase Firestore.** Follow `docs\FIREBASE-SETUP.md` once (create the project and the Firestore
database, generate the service account key). Then:
1. Copy the key file to the server, for example `C:\apps\aakar-helpdesk\secrets\firebase_key.json`. Keep it **outside**
   `frontend-dist` and make it readable only by Administrators and the account that runs the service
   (right-click, Properties, Security).
2. In `.env`: `DATABASE_BACKEND=firestore`, `FIREBASE_PROJECT_ID=...`, `FIREBASE_CREDENTIALS=C:\apps\aakar-helpdesk\secrets\firebase_key.json`
   (use the full path). `DATABASE_URL` is ignored in this mode.
3. The server needs outbound HTTPS to `*.googleapis.com`. Run `python -m app.scripts.firestore_check` to confirm.
4. Run the backend as **one copy only** (the NSSM service already does). Several copies would not see each other's changes.
5. Firestore has no automatic backup: set one up (see `docs\FIREBASE-SETUP.md`). Skip the PostgreSQL backup task in section 8.

**Option B: PostgreSQL** (`DATABASE_BACKEND=sql`). Create the database (psql or pgAdmin):
```sql
CREATE USER helpdesk WITH PASSWORD 'a-strong-password';
CREATE DATABASE aakar_helpdesk OWNER helpdesk;
```

Create the config file: copy `deploy\iis\backend.env.iis.example` to `C:\apps\aakar-helpdesk\backend\.env` and fix every
line marked `CHANGE` (site address, database, JWT secret, image storage, email, admin email).

Image storage (free option: a Google Drive folder): do the one-time setup on a PC with a browser by following
`docs\GOOGLE-DRIVE-SETUP.md`, then copy the five resulting lines (`STORAGE_BACKEND=drive`, `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `DRIVE_FOLDER_ID`) into the server's `.env`. There is no key file to copy, but
those values are secrets: only Administrators and the account that runs the service should be able to read `.env`
(right-click → Properties → Security). The server needs **outbound HTTPS** to Google (`*.googleapis.com`,
`oauth2.googleapis.com`). If your firewall blocks it, ask IT to allow it for this server.
Alternative: `STORAGE_BACKEND=local` (images on this server's disk; back that folder up too).

## 5. First run, then install as a service

Create the first admin (asks for name, email and password; also works for Firestore) and try the API by hand:
```powershell
cd C:\apps\aakar-helpdesk\backend
.\.venv\Scripts\python -m app.scripts.set_admin      # asks for the admin name, username, email and password
.\.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8050
```
Open `http://127.0.0.1:8050/docs` in a browser **on the server**. If you see the API page, stop it with `Ctrl+C`.

Install it as a service that starts with Windows and restarts if it crashes (run PowerShell **as Administrator**):
```powershell
cd <path to the unzipped project>\deploy\iis
.\install-backend-service.ps1 -NssmExe "C:\tools\nssm\win64\nssm.exe"
```
The script also switches on the ARR proxy in IIS. It finishes with a health check; you should see
`API is up: ok`.

## 6. Build and publish the frontend

On your own PC (with Node.js):
```powershell
cd frontend
npm install
npm run build        # leave VITE_API_URL empty: the site and the API share one address
```
Copy everything inside `frontend\dist\` into `C:\apps\aakar-helpdesk\frontend-dist\` on the server.
Check that **`web.config` is there** next to `index.html` (the build copies it automatically).

## 7. Create the IIS site

```powershell
Import-Module WebAdministration
New-WebAppPool -Name AakarHelpdesk
Set-ItemProperty IIS:\AppPools\AakarHelpdesk -Name managedRuntimeVersion -Value ""     # "No Managed Code"
New-Website -Name AakarHelpdesk -PhysicalPath C:\apps\aakar-helpdesk\frontend-dist `
            -ApplicationPool AakarHelpdesk -Port 80 -HostHeader helpdesk.yourcompany.local
icacls C:\apps\aakar-helpdesk\frontend-dist /grant "IIS AppPool\AakarHelpdesk:(OI)(CI)RX"
```
Then in **IIS Manager**:
1. Select the site → **Bindings → Add** → type *https*, host name `helpdesk.yourcompany.local`, choose your certificate
   (company CA certificate for an internal name, or a purchased/Let's Encrypt certificate for a public one).
2. Optional but recommended: add a rule or use *HTTP Redirect* so that http → https.
3. Ask IT to create the DNS name `helpdesk.yourcompany.local` pointing to the server.
4. Make sure `PUBLIC_BASE_URL` and `CORS_ORIGINS` in `.env` use exactly that https address, then restart the service:
   `Restart-Service AakarHelpdeskAPI`.

## 8. Backups and updates

**Database backup** (images are in Google Drive and are not part of this. With `STORAGE_BACKEND=local`, back up the uploads folder as well):
1. Create `%APPDATA%\postgresql\pgpass.conf` for the account that will run the task, one line:
   `localhost:5432:aakar_helpdesk:helpdesk:YOUR_DB_PASSWORD`
2. Task Scheduler → Create Task → daily 02:00 → action `powershell.exe`,
   arguments `-ExecutionPolicy Bypass -File C:\apps\aakar-helpdesk\deploy\iis\backup-database.ps1`.
3. Test a restore once on a spare machine: `pg_restore -h localhost -U helpdesk -d aakar_helpdesk --clean <file>.dump`.

**Updating the backend**
```powershell
Stop-Service AakarHelpdeskAPI
# copy the new backend files over C:\apps\aakar-helpdesk\backend (keep .env and .venv)
cd C:\apps\aakar-helpdesk\backend
.\.venv\Scripts\pip install -r requirements.txt
Start-Service AakarHelpdeskAPI
```
New tables are created automatically on start. Changing or removing columns on an existing table needs a migration
(Alembic). Ask before doing that, and take a backup first.

**Updating the frontend:** `npm run build`, then replace the contents of `frontend-dist\` on the server.

## 9. Go-live checklist

- [ ] `https://helpdesk.yourcompany.local/` shows the sign-in page with the logo
- [ ] Refreshing a deep link such as `/tickets/1` still works (SPA fallback rule)
- [ ] `https://helpdesk.yourcompany.local/api/health` returns `{"status":"ok", ...}`
- [ ] `http://<server>:8050` is **not** reachable from another PC (Windows Firewall: do not open port 8050)
- [ ] Sign in as admin, create a support account, create a test employee under Users → Create user and sign in as them
- [ ] Raise a ticket **with a screenshot** (checks Google Drive; run `python -m app.scripts.storage_check` first), open it, print the PDF
- [ ] An approval email arrives (run `python -m app.scripts.email_check you@yourcompany.com` first)
- [ ] Reboot the server: the service `AakarHelpdeskAPI` comes back by itself
- [ ] Admin password changed from the seeded one; `.env` readable only by admins and the service account
- [ ] Firestore: `python -m app.scripts.firestore_check` prints OK, and a backup is scheduled (PostgreSQL: a dump appears in `backups\` and a test restore works)

## 10. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `/api/...` shows **404** from IIS, or the sign-in page HTML instead of JSON | `web.config` is missing from `frontend-dist`, or URL Rewrite is not installed |
| **502.3 Bad Gateway** / `/api` fails | The service is not running (`Get-Service AakarHelpdeskAPI`), or ARR proxy is off: IIS Manager → server node → *Application Request Routing Cache* → *Server Proxy Settings* → *Enable proxy* |
| Service stops right after start | Read `C:\apps\aakar-helpdesk\logs\api.err.log`. Usually a wrong `.env` value (database password, Firebase key path, Google Drive values) |
| Everyone gets **429 Too many requests** | All users appear to come from one address (127.0.0.1), so they share one limit. Tick **Preserve client IP in X-Forwarded-For** (last section) and run `iisreset` |
| **Uploading a screenshot fails** with 413 / 404.13 | Image over 5 MB. The IIS limit is already raised to 10 MB in `web.config` |
| Images do not show or upload fails ("image could not be saved") | Server has no outbound access to Google, or the Drive login expired. Run `python -m app.scripts.storage_check` on the server and see the troubleshooting table in `docs\GOOGLE-DRIVE-SETUP.md` |
| Emails not arriving | Run `python -m app.scripts.email_check you@yourcompany.com` on the server. Check `APPSCRIPT_URL` / `APPSCRIPT_SECRET`, outbound access to `script.google.com`, and the daily Google limit. See `docs\EMAIL-APPS-SCRIPT-SETUP.md`. Failures are written to `api.err.log` and never block the app |
| Sign-in works, then you are thrown back to the login page | `JWT_SECRET` changed or the service restarted with a different `.env`. Sign in again |
| "Not Found" at `/docs` | Expected. Interactive docs are only reachable on the server itself at `http://127.0.0.1:8050/docs` |

## 11. If you move to the cloud later

You will not need to rewrite anything. What carries over unchanged:
- **Images:** already in Google Drive, outside the server (the Drive login values are in `.env`).
- **Backend:** configured only through `.env`, so it runs the same way on any cloud VM or app service.
- **Database:** `pg_dump` from the Windows server, `pg_restore` into a managed PostgreSQL (Azure Database for PostgreSQL,
  AWS RDS, Cloud SQL).
- **Frontend:** the `dist` folder can go to any static host; just set `VITE_API_URL` to the API address and add that site
  address to `CORS_ORIGINS`.

What changes: IIS and NSSM are replaced by the cloud provider's own load balancer / container service.

## 12. Security reminders

- HTTPS only. Never expose port 8050 or PostgreSQL (5432) to the network.
- Keep `.env` outside the IIS site folder and out of any shared drive.
- The service runs as *Local System* by default. For a tighter setup, create a dedicated Windows account, give it read on
  `backend\` and write on `logs\`, then run `nssm set AakarHelpdeskAPI ObjectName <account> <password>`.
- Keep Windows, IIS, Python packages (`pip install -U -r requirements.txt` after testing) and PostgreSQL patched.
- Remote assistance uses RustDesk or Microsoft Quick Assist (`REMOTE_TOOL=rustdesk` sets the first choice). RustDesk must be installed on support and user PCs (docs/RUSTDESK-SETUP.md); Quick Assist is built into Windows 10/11 and only the support member signs in. The app only collects consent, passes the connection details and logs each session.
- Rate limiting is on (`RATE_LIMIT_ENABLED=true`): 5 wrong passwords lock one address out of one account for 15 minutes. It relies on the real client address, so keep **Preserve client IP in X-Forwarded-For** ticked (last section).
- `firebase_key.json` is a master key to the database: never put it in the IIS site folder, the zip, or git.

## Check the IP address shown on tickets

Each ticket records the IP address of the device it was raised from. Behind IIS the real address reaches the backend in
the `X-Forwarded-For` header. After go-live, raise a test ticket from a normal PC and open it: **IP address** must be
that PC's address (for example `10.0.5.23`), not `127.0.0.1`. If it shows `127.0.0.1`, open IIS Manager → server node →
**Application Request Routing Cache → Server Proxy Settings** and tick **Preserve client IP in the following header**
with `X-Forwarded-For`, then run `iisreset`.

## The quick way: one file

`deploy\iis\setup-all.ps1` does sections 3 to 7 for you (copy files, Python environment, website build/copy, backend
service, IIS site). Run PowerShell as Administrator in `deploy\iis`:
```powershell
.\setup-all.ps1 -SiteHost helpdesk.yourcompany.local
```
The first run creates `backend\.env` from the example and stops so you can fill in the CHANGE lines; run it again after.
Afterwards nothing is started by hand: the backend service starts with Windows and IIS serves the website.
To update the app later, copy the new project files and run the same command again.

On a development PC, double-click `start-dev.bat` in the project folder: it opens the backend (port 8050) and the
frontend (port 5173) and the browser.
