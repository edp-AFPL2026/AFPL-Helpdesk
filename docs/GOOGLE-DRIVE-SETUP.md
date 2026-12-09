# Free image storage with a Google Drive folder

Ticket screenshots are saved in one folder in a Google Drive. This is free (it uses that account's 15 GB), needs no
credit card, and works the same on IIS or in the cloud.

> **Status:** the code is tested with a simulated Drive and checked against the real Google client library, but I could
> not test it against a real Google account. Step 8 (`storage_check`) is how you confirm it works with yours.

## How it works (and why it is set up this way)

- The helpdesk signs in to Google **once, as a real account that you choose**, and keeps a long-lived login token
  (`GOOGLE_REFRESH_TOKEN`) in `.env`.
- It does **not** use a Google "service account" (the usual tutorial answer). A service account has no Drive storage quota
  of its own and cannot own files in a normal Drive folder, so uploads fail with a `storageQuotaExceeded` error.
- The permission asked for is the narrow `drive.file` one: the app can only touch **files and folders it created itself**.
  It cannot read the rest of that Drive. That is also why the setup script creates the image folder for you. A folder
  you create by hand in the Drive website would be invisible to the app.
- Images stay **private**. Nobody gets a public Drive link. The helpdesk fetches each image from Drive and shows it only
  to signed-in people who are allowed to see that ticket (the same rules as the ticket itself).

## Before you start

- Choose a **company-owned Google account** to hold the images (for example a shared `helpdesk@...` account), not one
  employee's personal account. Its Drive quota (15 GB for a free account) is what the images use. Compressed screenshots
  are about 100–250 KB each, so that is tens of thousands of tickets.
- Do the setup on a PC **with a web browser**. The final script opens a browser window to sign in.
- The backend must be installed (`pip install -r requirements.txt`).

## Steps

Google renames and rearranges these console pages from time to time. If a label differs slightly, look for the
closest match.

### 1. Create a Google Cloud project
1. Open https://console.cloud.google.com and sign in with the storage account.
2. Top bar → project picker → **New project** → name it `aakar-helpdesk` → **Create**. Make sure it is the selected project.

You should not need to enter a credit card for any step here. If Google asks for one, stop and check before continuing.

### 2. Turn on the Drive API
**APIs & Services → Library** → search **Google Drive API** → **Enable**.

### 3. Set up the consent screen
**APIs & Services → OAuth consent screen** (newer console: **Google Auth Platform**) → **Get started**:
- App name: `Aakar Helpdesk`. Support email and contact email: your IT address.
- **Audience / user type:** choose **External** for a normal Gmail account, or **Internal** if the account belongs to a
  Google Workspace and you want it limited to your organisation.

### 4. Add the permission (scope)
**Data Access** (or *Scopes*) → **Add or remove scopes** → tick
`https://www.googleapis.com/auth/drive.file` ("See, edit, create and delete only the specific Google Drive files you use
with this app") → **Update** → **Save**.

### 5. Publish the app (important for External)
**Audience → Publishing status → Publish app → Confirm.**

Why: an External app left in **Testing** gets login tokens that Google expires after **7 days**, so image uploads would
suddenly stop a week after you finish. An app that is only for signing in with your own account can be published without
a review when it uses only this limited scope. (Google's documentation ties the 7-day limit to External + Testing; Internal
apps are not subject to it.)

When you sign in in step 7 you may see **"Google hasn't verified this app"**. That is normal for your own app: click
**Advanced → Go to Aakar Helpdesk (unsafe)**. You are the developer and the only user.

### 6. Create the OAuth client
**Credentials** (or *Clients*) → **Create credentials / Create client → OAuth client ID** → application type
**Desktop app** → name `helpdesk-backend` → **Create**. Copy the **Client ID** and **Client secret**.

### 7. Authorise the helpdesk (one time)
Add the two values to `backend/.env`:
```
GOOGLE_CLIENT_ID=123456-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
```
Then, from the `backend` folder with the virtualenv active:
```
python -m app.scripts.drive_authorize
```
A browser opens. Sign in with the **storage account**, click **Continue / Allow**. Back in the terminal you get three lines like:
```
STORAGE_BACKEND=drive
GOOGLE_REFRESH_TOKEN=1//0g....
DRIVE_FOLDER_ID=1AbC...
```
Paste them into `.env` (replace the existing `STORAGE_BACKEND` line). The script also created a folder named
**Aakar Helpdesk Images** in that Drive.

### 8. Test it
```
python -m app.scripts.storage_check
```
Expected: `Uploaded: drive:...`, `Read back ... bytes (WebP).`, `OK: image storage works.`
Then start the app, raise a ticket with a screenshot, open it, and confirm the picture shows and a `.webp` file appears in
the Drive folder.

### 9. On the IIS server (or any other server)
Copy these five lines into the server's `.env`: `STORAGE_BACKEND`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
`GOOGLE_REFRESH_TOKEN`, `DRIVE_FOLDER_ID`. There is no key file to copy. The server needs **outbound HTTPS** to
`*.googleapis.com` and `oauth2.googleapis.com`. Restart the service, then run `python -m app.scripts.storage_check` on
the server once.

Treat the client secret and refresh token like passwords: only administrators and the service account should be able to read `.env`.

## Good to know

- **Do not delete or move** the *Aakar Helpdesk Images* folder or the files in it. Tickets would show a "could not load
  the screenshot" message. A file deleted by mistake can usually be restored from the Drive **Trash**.
- **Folder layout:** inside *Aakar Helpdesk Images* the app creates `Department / Person's name /` folders by itself, e.g.
  `Production / Ravi Patil / AF-1001_screenshot_ab12cd34.webp` (a screenshot) or
  `Production / Ravi Patil / AF-1001_report_9f3a21bc.pdf` (a file support sent). Files belong to the person who raised
  the ticket, so everything about one employee sits together. If a user later changes department or name, new files go
  to the new folder; old files stay where they are and still open normally. Please do not rename or move these folders.
- Staff still open files through the helpdesk, not by browsing the Drive folder.
- **Backups:** the images live in Google, so your server backup only needs the database. If you lost the database, the
  images would stay in Drive but nothing would link them to tickets, so keep the database backups.
- **Renewing the login:** the token stops working if someone removes the app's access
  (https://myaccount.google.com/permissions), the Google account is disabled, or the token is not used for 6 months. To fix it, run
  `python -m app.scripts.drive_authorize` again with the existing `DRIVE_FOLDER_ID` still in `.env`. It reuses the same
  folder and prints a new `GOOGLE_REFRESH_TOKEN`. Use the same Client ID so old images stay readable, and open an old ticket afterwards to
  confirm (I could not test renewal against a real account).
- **Speed:** each screenshot is fetched from Drive through your server and then cached by the browser for an hour. For
  one image per ticket this is not noticeable.
- **Switching storage later:** change `STORAGE_BACKEND`. Existing Drive images keep loading as long as the Google values stay in
  `.env`; new images go to the new storage. Moving old images is not automatic.

## Troubleshooting

| What you see | Cause and fix |
|---|---|
| `Error 403: access_denied` when signing in | The app is still in Testing and your account is not a test user. Publish the app (step 5), or add the account under **Audience → Test users**. |
| "Google hasn't verified this app" | Expected for your own app. **Advanced → Go to … (unsafe)**. |
| Script says *Google did not return a refresh token* | Remove the app at https://myaccount.google.com/permissions and run the script again. |
| Uploads worked, then fail about a week later | The app was left in Testing. Publish it (step 5) and run `drive_authorize` again. |
| `invalid_grant` in `api.err.log` | The login was revoked or expired. Run `drive_authorize` again and update `GOOGLE_REFRESH_TOKEN`. |
| Ticket form says *The image could not be saved right now* | Drive unreachable or login problem. Run `python -m app.scripts.storage_check` and read `api.err.log`. The ticket can still be submitted without the image. |
| `File not found: <folder id>` | `DRIVE_FOLDER_ID` is wrong, or the folder was made by hand. Use the ID printed by `drive_authorize`. |
| Screenshot shows "Could not load the screenshot" | The file was deleted from Drive, or Drive is temporarily unreachable. |
