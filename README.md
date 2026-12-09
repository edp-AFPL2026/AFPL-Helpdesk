# Aakar Foundry Pvt Ltd: IT Support & Facility Management System

Full-stack helpdesk and facility portal.

```
aakar-helpdesk/
  backend/    FastAPI (Python) + SQLAlchemy + Google Drive images   -> http://localhost:8000  (API docs at /docs)
  frontend/   React (Vite)                                       -> http://localhost:5173
```

## Run it locally (two terminals)

**1. Backend**
```bash
cd backend
python -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                 # Windows: copy .env.example .env
#   edit .env: set JWT_SECRET (32+ random chars) and ADMIN_EMAIL / ADMIN_PASSWORD
python -m app.scripts.seed_admin     # creates the first admin
uvicorn app.main:app --reload
```

**2. Frontend**
```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** and sign in with the admin email and password from your `.env`.
In development the frontend proxies `/api` and `/media` to the backend, so no CORS setup is needed.

## First-time walk-through

1. Sign in as **admin**, then go to **Users → Support team** and create your support staff
   (choose the categories they handle). The starting categories are Software, Network, Hardware, Access and
   Travel Booking. Add, rename or disable categories any time under **Categories**.
2. Go to **Manage Halls** and add your conference halls.
3. There is no public sign-up. You create every account under **Users → Create user** (employees) or **Users → Support team** (support). Accounts are active at once; share the temporary password securely. An account you leave
   unanswered is approved automatically after 2 days (`AUTO_APPROVE_DAYS` in `.env`, `0` turns this off).
4. An approved employee raises a ticket (optional screenshot). The ticket form also has an optional computer name and
   Windows username (they help support find the PC); the IP address is recorded automatically. It is auto-assigned to an available member of the
   matching support team (fewest open tickets).
5. Support sees it under **Assigned to Me**, updates status, comments, and can start a **remote session**
   (the user must consent each time). The admin can reassign any ticket and watch everything on the **Dashboard**.

## Who can do what

| Role | Screens |
|---|---|
| User | Profile (name / email / department changes go to the admin for approval), My Tickets, New Ticket, ticket detail (comment, remote consent), My Dashboard (own complaints: pie + category chart, shows the current month by default with month arrows and a From–To date range), Book a Hall (hall cards; click a hall for a week calendar showing who booked which time, click or drag a free slot to book; repeating bookings, "Who booked" tab with department), My Bookings, Profile |
| Support | everything above + My Dashboard (tickets assigned to them: monthly view, date range, pie + category chart), Assigned to Me (personal stats), update status on assigned tickets, send the requester a PDF or image (with a note) to explain the problem, start remote sessions |
| Hall manager (any user the admin appoints under Users → All users) | their normal screens + Booking Requests and Manage Halls |
| Admin | can also send PDF/image files on any ticket; Dashboard (counters, tickets by category, pie chart per user / support member, workload, opened vs closed graph, filters), All Tickets, Categories (add / rename / disable), Users (approve / reject / deactivate, edit name / email / department, approve profile changes, change role User ↔ Support with category, support accounts), Manage Halls, Booking Requests, reassign / archive tickets |

All permissions are enforced by the backend. The frontend only hides buttons for convenience.

## Setup guides (in `docs/`)

- `GOOGLE-DRIVE-SETUP.md`: ticket screenshots in a free, private Google Drive folder
- `EMAIL-APPS-SCRIPT-SETUP.md`: notification emails through a Google Apps Script (script in `integrations/apps-script/Code.gs`)

## Hosting on IIS (Windows)

Everything needed is in `deploy/iis/`. Start with **`DEPLOY-IIS.md`**. It covers the layout (IIS serves the React build and
proxies `/api` to the FastAPI Windows service), a service-install script, a database backup script, a go-live checklist and
troubleshooting. The frontend's `web.config` is already included and is copied into `dist/` on every build.

## Production notes

- Backend: see `backend/README.md` (image storage options, PostgreSQL, security checklist).
- Frontend: set `VITE_API_URL` to your public API URL, run `npm run build`, and serve the `dist/` folder
  (IIS, nginx, Netlify, etc.). Add that URL to `CORS_ORIGINS` in the backend `.env`.
- Ticket images: set `STORAGE_BACKEND=drive` to keep them in a free, private Google Drive folder. One-time setup in
  `docs/GOOGLE-DRIVE-SETUP.md`. (`local` stores them on the server's disk instead.)

## Notifications (the bell)
Every signed-in person has a bell at the top right. It shows new tickets assigned to you, status changes, comments, files from support, remote-help requests, hall booking requests and decisions, profile-change decisions, and (for admins) new sign-ups. Opening the bell marks everything as seen; **seen notifications are deleted automatically 24 hours later** (`NOTIFICATION_KEEP_HOURS`). Ones never opened are removed after 30 days. Emails still go out as before.

## Forgotten password
The admin opens **Users → All users** (or **Support team**) and clicks **Reset password** on the person. No existing password is needed; the admin types a new one or clicks **Generate**, then tells the person directly (it is never emailed). The old password stops working at once, the person gets a bell notice and an email saying it was reset, and should change it under **Profile**. Admin accounts cannot be reset this way.

## Shared email addresses (several people, one mailbox)
Many companies use one email for several staff. The app handles it like this:
- **Username is the login.** Every account has its own unique username (letters, numbers, `.` `_` `-`, 3-40 characters, not case-sensitive). At sign-up it is suggested from the name (`digambar.rao`, then `digambar.rao2`, ...) and can be changed.
- **Email is only contact information** and may be shared by any number of people. Nobody is told "email already exists".
- **Sign in** with the username. An email also works when only **one** account uses it; if several do, the person is asked to use their username.
- **Existing accounts** get a username automatically from the start of their email (`ravi.patil@...` becomes `ravi.patil`), so nobody is locked out. On first start the old database is upgraded in place (SQLite). For another database engine, see below.
- **Admin** sees the username under each name, can search by it, change it (Users -> Edit) and set it when creating a support account.
- **Emails** about a person (approved, password reset, ticket assigned...) go to that shared address and address the person by name; private updates also appear in the person's own bell.
- **Other databases (SQL Server, PostgreSQL):** the old `UNIQUE` rule on `users.email` must be dropped once by a DBA before sharing works (the app prints a warning at start-up until it is).

## Departments (admin-managed drop-down)
The admin keeps the department list under **Departments** in the left menu: add, rename, or disable one. At sign-up (and when a person changes their department under Profile, or the admin edits a person) the department is chosen from this list; typing a free-text department is no longer possible. Renaming a department updates the people and tickets in it. Disabled departments disappear from the list but nobody already in one is moved. On first start the list is filled with common departments (IT, HR, Accounts, Finance, Production, Stores, Purchase, Sales, Maintenance, Quality) plus any department already used by existing accounts, so edit it to match your company.

## Security and rate limiting

- **Rate limits (per address, in memory):** sign-in 10/min, username check 30/min, new tickets/bookings 30/min, other changes 120/min, everything else 600/min. Over the limit the app answers `429` with a wait time.
- **Sign-in lock-out:** `LOGIN_MAX_FAILURES` (5) wrong passwords from one address for one account locks that address out of that account for `LOGIN_LOCK_MINUTES` (15). Other accounts and other addresses are not affected, so nobody can lock out a colleague. A wrong username takes as long to answer as a wrong password.
- **Real address:** `X-Forwarded-For` is trusted only when the request comes from this server's own IIS/ARR, so it cannot be faked to dodge a limit.
- **Request size:** bodies larger than `MAX_REQUEST_MB` (12) are refused before they are read.
- **Headers on every answer:** `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/`, and HSTS when `ENV` is not `development`. CORS only allows the listed origins, methods and headers.
- Set `RATE_LIMIT_ENABLED=false` only for testing. Limits are per worker process; if you ever run several workers, move the counters to Redis.
- **Email from the person's own address:** the ticket page has an "Email" button that opens the person's own mail app with the mail ready to send, so it leaves from their address. The app itself still sends system mail through the Apps Script.

## Firebase (Firestore) database
Optional: set `DATABASE_BACKEND=firestore` to keep all data in Firebase Firestore. Setup, limits and backups: `docs/FIREBASE-SETUP.md`.

### Backend on another port
The dev server forwards `/api` to `http://localhost:8000`. If your backend runs on another port (for example 8050), copy `frontend/.env.example` to `frontend/.env`, set `VITE_API_TARGET=http://localhost:8050`, and restart `npm run dev`.

### Saved remote ID and password
Every person (user, support, admin) can save their remote-tool ID and password under **Profile → Remote assistance**. The password is stored encrypted (key: `REMOTE_SECRET_KEY`, or `JWT_SECRET` if empty) and is never sent back to the browser. When the person agrees to a remote session, the saved ID and password are used, and only the support member for that session sees them until the session ends.


## Settings, hall management, search
- **Settings → Hall management** (admin): **OFF** (default) = a hall booking is confirmed straight away, no approval; a time already taken is still refused. **ON** = bookings wait under *Booking Requests* for the admin / hall managers to approve. Click a hall under *Book a Hall* to see its week calendar with booked and free times.
- **Dashboard → Department filter** (admin): pick a department to see only its complaints in every chart; with *All departments* a "Complaints by department" chart is shown.
- **Ticket search by ID**: the ticket lists (including support's *Assigned to Me*) have a search box: `AF-1001`, `af1001` or `1001`.
