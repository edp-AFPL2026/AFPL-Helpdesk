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
   (choose their sub-types: Software, Network, Hardware, Access, Travel Booking).
2. Go to **Manage Halls** and add your conference halls.
3. Employees open `/signup`. Their accounts stay **pending** until you approve them under **Users → Pending approvals**.
4. An approved employee raises a ticket (optional screenshot). It is auto-assigned to an available member of the
   matching support team (fewest open tickets).
5. Support sees it under **Assigned to Me**, updates status, comments, and can start a **remote session**
   (the user must consent each time). The admin can reassign any ticket and watch everything on the **Dashboard**.

## Who can do what

| Role | Screens |
|---|---|
| User | Profile (name / email / department changes go to the admin for approval), My Tickets, New Ticket, ticket detail (comment, print PDF, remote consent), Book a Hall (hall cards, repeating bookings, "Who booked" tab with department), My Bookings, Profile |
| Support | everything above + Assigned to Me (personal stats), update status on assigned tickets, start remote sessions |
| Admin | Dashboard (counters, workload, opened vs closed graph, filters), All Tickets, Users (approve / reject / deactivate, edit name / email / department, approve profile changes, change role User ↔ Support with category, support accounts), Manage Halls, Booking Requests, reassign / archive tickets |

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
