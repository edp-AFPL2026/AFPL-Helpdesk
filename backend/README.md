# Aakar Foundry Pvt Ltd: IT Support & Facility Management (FastAPI backend)

Helpdesk ticketing with automatic assignment, image storage (Google Drive folder, or local disk while building), admin dashboard, PDF ticket
summaries, remote-assist consent logging, and conference hall booking.

**Stack:** Python 3.10+ · FastAPI · SQLAlchemy 2 (SQLite by default, PostgreSQL for production) · JWT auth ·
Google Drive / local image storage · Pillow (compression) · ReportLab (PDF) · email via Google Apps Script.

---

## 1. Quick start

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt

cp .env.example .env               # Windows: copy .env.example .env
# edit .env: at minimum set JWT_SECRET (use 32+ random characters) and the ADMIN_* values

python -m app.scripts.seed_admin   # creates the first admin (admins are never created via the API)
uvicorn app.main:app --reload
```

Open **http://localhost:8000/docs** for the interactive API (Swagger). Click **Authorize** and log in with
the admin email and password.

Tables are created automatically on startup. For later schema changes in production, add Alembic migrations.

Run the end-to-end test: `pip install -r requirements-dev.txt && pytest -q`

---

## 2. Image storage (screenshots are optional on a ticket)

Every image is validated, resized to max 1280px wide and converted to WebP (about 75% quality) before it is stored.
Pick one backend with `STORAGE_BACKEND` in `.env`:

| Value | Where images go | Cost | Setup |
|---|---|---|---|
| `drive` | A folder in a Google Drive (private; the API shows images only to people who may see the ticket) | Free | `../docs/GOOGLE-DRIVE-SETUP.md` |
| `local` (default) | `LOCAL_UPLOAD_DIR` on the server (served at `/media`, link is not protected) | Free | none; back the folder up |

Check any backend with `python -m app.scripts.storage_check` (uploads a test image, reads it back, deletes it).

---

## 3. Project layout

```
app/
  main.py            app, CORS, router registration
  config.py          settings from .env
  brand.py           company name, colours, ticket prefix (AF-1001)
  enums.py           roles, priorities, statuses (categories are managed by the admin in the app)
  models.py          database tables
  schemas.py         request / response models
  deps.py            auth + role checks
  security.py        password hashing, JWT
  services/          storage (Drive / local), assignment, email, pdf
  routers/           auth, admin_users, tickets, dashboard, halls, bookings, remote
  scripts/seed_admin.py
  assets/            logo.png, favicon.png
tests/test_flow.py   end-to-end test
```

---

## 4. API overview

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/signup` · `POST /api/auth/login` · `GET/PATCH /api/auth/me` |
| Admin users | `GET /api/admin/users?status=pending` · `PATCH /api/admin/users/{id}/approve\|reject\|deactivate` · `POST /api/admin/support` · `GET /api/admin/support` · `PATCH /api/admin/support/{id}` |
| Tickets | `POST /api/tickets` (multipart, image optional) · `GET /mine` · `GET /assigned` · `GET /api/tickets` (admin, filters) · `GET /{id}` · `PATCH /{id}/status` · `PATCH /{id}/reassign` · `POST /{id}/comments` · `PATCH /{id}/archive` · `GET /{id}/pdf` · `GET /{id}/image` |
| Dashboard | `GET /api/dashboard/counters` · `/assignments` · `/timeline?granularity=day\|week\|month` · `/me` |
| Halls | `GET/POST /api/halls` · `PATCH /api/halls/{id}` · `GET /api/halls/{id}/calendar?month=YYYY-MM` |
| Bookings | `POST /api/bookings` (optional `recurrence` = `daily\|weekdays\|weekly\|monthly` + `repeat_until`) · `GET /mine` · `GET /api/bookings` (admin) · `GET /schedule?date_from=&date_to=` (who booked, with department) · `GET /series/{id}` · `PATCH /{id}/approve\|reject\|cancel[?scope=series]` |
| Remote | `POST /api/tickets/{id}/remote` · `PATCH /api/remote/{sid}/consent\|decline\|end` · `GET /api/remote/{sid}/connection` |

Creating a ticket (multipart form fields): `title`, `description`, `category` (any enabled category name from `GET /api/categories`),
`priority` (`Low|Medium|High|Critical`), optional file field `image`.

**Rules enforced on the server (from the project document):**
- New accounts are `pending` and cannot log in until the admin approves them. Approval or rejection sends an email.
- Admin creates **Support** accounts only. Admin accounts exist only through the seed script.
- Category maps to the support sub-type. Among available members of that team, the one with the fewest open
  tickets gets it. If nobody is available the ticket stays unassigned and admins are emailed.
- Admin can reassign any time. Who/when is recorded and shown in the timeline and PDF.
- Support can update status only on assigned tickets (forward only). Admin can set any status.
- Comments and PDF printing: users on own tickets, support on assigned tickets, admin on all.
- "Delete" is archive only. Archived tickets disappear for everyone except the admin.
- Every status change is time-stamped in the ticket history.
- Role changes: `PATCH /api/admin/users/{id}/role` with `{role: user|support, sub_types: [...]}`. Support needs at least one category; Admin can never be granted. When a support member becomes a user, their open tickets move to another available member of the same category (or stay unassigned).
- Hall bookings can never overlap an approved booking for the same hall. This is checked on request **and** on approval.
- A repeating booking is stored as one row per date (they share a `series_id`), is listed as one row, and is approved or rejected as a whole. If any date clashes, the whole request is refused and the clashing dates are listed. Monthly repeats on the 29th–31st use the last day of shorter months. Maximum 366 dates.
- Upgrading: on start-up the app adds new optional columns to an existing database (`add_missing_columns`), so your current data stays.

---

## 5. Remote access (consent flow)

Remote desktop itself is **not built here**. Use RustDesk or Microsoft Quick Assist (`REMOTE_TOOL` sets the first choice).
The portal controls the process and keeps the log:

1. Support clicks *Start with RustDesk* or *Quick Assist* on the ticket: `POST /api/tickets/{id}/remote` with `{"tool": "rustdesk" | "quickassist"}`. The user is emailed.
2. The ticket owner must consent **each time**: `PATCH /api/remote/{sid}/consent`.
   RustDesk: with the RustDesk ID and password (or the ones saved in the profile). RustDesk then opens on the support PC and connects.
   Quick Assist: nothing to give. Support types the Quick Assist security code into the ticket (`PATCH /api/remote/{sid}/code`);
   the user sees it after allowing, types it into Quick Assist (Ctrl + Windows + Q) and allows screen sharing there.
3. Only after consent does `GET /api/remote/{sid}/connection` reveal the RustDesk ID and password to support.
4. `PATCH /api/remote/{sid}/end` (support or user) closes it; the password / code is wiped and the other side is notified.

Who, when and which ticket are stored for every session (`remote_sessions` table).

---

## 6. Customising

- **New category / sub-type** (for example "Printer"): the admin adds it under **Categories** in the app (`POST /api/categories`). No code change. Categories can be renamed (tickets and support members follow) or disabled, never deleted.
- **Branding:** `app/brand.py` and `app/assets/logo.png` (used in PDFs and emails).
- **Email:** set `APPSCRIPT_URL` and `APPSCRIPT_SECRET` to send through a Google Apps Script web app (setup in
  `../docs/EMAIL-APPS-SCRIPT-SETUP.md`). With them empty, emails are only logged to the console.
  Test with `python -m app.scripts.email_check you@yourcompany.com`.
- **PostgreSQL:** set `DATABASE_URL=postgresql+psycopg2://user:pass@host:5432/aakar_helpdesk`.

## 7. Production checklist

- Strong `JWT_SECRET`, `ENV=production`, HTTPS in front (nginx / a cloud load balancer).
- `CORS_ORIGINS` set to your real frontend URL only.
- `STORAGE_BACKEND=drive` (free, private). Avoid `local` in production unless you protect and back up the folder.
- PostgreSQL instead of SQLite, with regular backups, plus Alembic for migrations.
- Add rate limiting on `/api/auth/login` at the proxy level (nginx `limit_req`) or with `slowapi`.
- Change the seeded admin password after the first login.
