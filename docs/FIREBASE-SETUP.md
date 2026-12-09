# Firebase (Firestore) as the permanent database

> **Status:** tested with a simulated Firestore (saving, updating, deleting, refusing a write, and rebuilding everything
> after a restart). It has **not** been run against a real Firebase project; step 6 (`firestore_check`) is how you confirm it.

## How it works

- Firestore is the permanent store. Every commit is written to Firestore **first**; if Firestore refuses, the request
  fails and nothing is kept.
- On every start the app reads all documents once into a private working copy (a throw-away SQLite file in
  `runtime_cache/`). That keeps the SQL that dashboards, sorting and unique usernames rely on, and normal page views
  cost no Firestore reads.
- One document per row. The collection is the table name (`users`, `tickets`, ...), the document id is the row id.
- **Run only one copy of the app.** A second copy would not see the first one's changes until restarted.
- Free plan (Spark): about 50,000 reads and 20,000 writes a day. Reads happen only at start (one per row), writes on
  every change, so a normal office stays well inside it.

## Steps

1. https://console.firebase.google.com -> **Create a project** (`aakar-helpdesk`, Analytics off).
2. **Build -> Firestore Database -> Create database** -> **Production mode** -> choose a location near you (cannot be changed later).
3. **Project settings (gear) -> Service accounts -> Generate new private key.** Save the JSON on the server
   (for example `C:\helpdesk\firebase-key.json`). Never commit it; it is already in `.gitignore`.
4. In `backend/.env`:
   ```
   DATABASE_BACKEND=firestore
   FIREBASE_PROJECT_ID=your-project-id
   FIREBASE_CREDENTIALS=C:\helpdesk\firebase-key.json
   ```
   Leave `DATABASE_URL` as it is; it is ignored in this mode.
5. `pip install -r requirements.txt` (adds `google-cloud-firestore`).
6. Check the connection: `python -m app.scripts.firestore_check` -> `OK: Firestore works`.
7. **Only if you already have data in the old SQLite file (`helpdesk.db`):** copy it once with
   `python -m app.scripts.sqlite_to_firestore sqlite:///./helpdesk.db`. It refuses to run if Firestore already has users.
8. Start the app. It creates the admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` and the default categories and departments
   on first start. Sign in and check.

## Security rules
Leave the Firestore rules closed (Production mode default). Only this server talks to Firestore, using the key file; browsers never do.

## Backups
Firestore does not back itself up for you. In the Firebase console use **Firestore -> Disaster recovery** (scheduled
backups) or export on a schedule with `gcloud firestore export`. Keep the key file safe too.

## Good to know
- **Going back to SQL:** set `DATABASE_BACKEND=sql` and `DATABASE_URL`. Data is not copied back automatically.
- **Several app copies / IIS workers:** use a single worker (the default with NSSM).
- **Failure:** if Firestore is unreachable, saving fails with an error; reading keeps working from the working copy until a restart (which needs Firestore).
- **Key rotation:** create a new key in the console, replace the file, restart, then delete the old key.
