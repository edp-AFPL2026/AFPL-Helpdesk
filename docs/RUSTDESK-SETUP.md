# RustDesk remote assistance: step by step

How it works: support clicks **Start remote session** on a ticket, the user clicks **Allow this session**, and the
support PC opens RustDesk and connects by itself (the portal fires `rustdesk://connection/new/<ID>?password=<PASSWORD>`).

## A. Once, on the server
1. In `C:\apps\aakar-helpdesk\backend\.env` set `REMOTE_TOOL=rustdesk`, then restart the service
   (`nssm restart AakarHelpdeskAPI`).
   You can also choose it later under **Settings → Remote assistance tool** (admin).
2. Make sure `REMOTE_SECRET_KEY` is set in `.env` (it encrypts the saved passwords).

## B. Once, on every SUPPORT PC
1. Download the Windows installer from https://rustdesk.com (a `.exe`).
2. Copy `tools\rustdesk\setup-support-pc.ps1` next to it. Open PowerShell **as Administrator** and run:
   ```
   Set-ExecutionPolicy -Scope Process Bypass -Force
   .\setup-support-pc.ps1 -Installer "D:\Software\rustdesk-1.3.x-x86_64.exe"
   ```
   (or simply run the installer by hand: it also registers the link).
3. In Chrome/Edge, the first time a session connects the browser asks to open RustDesk: tick **Always allow**.

## C. Once, on every USER PC
1. Copy the same installer and `tools\rustdesk\setup-user-pc.ps1` to the PC. PowerShell **as Administrator**:
   ```
   Set-ExecutionPolicy -Scope Process Bypass -Force
   .\setup-user-pc.ps1 -Installer "D:\Software\rustdesk-1.3.x-x86_64.exe"
   ```
2. Type a permanent password when asked. The script prints the PC's **RustDesk ID** (also copied to the clipboard).
   *By hand instead:* open RustDesk → ⋮ next to the ID → Security → Unlock → set a **permanent password**.
3. The user signs in to the helpdesk → **My Profile → Remote assistance**, types the RustDesk ID and password, **Save**.

## D. Every support session
1. User raises a ticket. Support opens it → **Start remote session**.
2. The user opens the ticket → **Allow this session** (ID and password are already filled in from the profile).
3. Support's PC opens RustDesk and connects. If it does not, click **Connect now** on the ticket.
4. When finished, either side clicks **End session**.

## E. Troubleshooting
| Problem | Fix |
|---|---|
| Nothing opens on the support PC | RustDesk not installed there, or the browser blocked the link. Click **Connect now** and choose Open. |
| "Wrong password" / won't connect | The password saved in the profile differs from the one set in RustDesk. Set it again in both places. |
| Stays on "connecting" | The user PC is off, asleep or offline, or RustDesk is not running (it starts with Windows after install). |
| Script fails on `--password` | Open RustDesk once so its service starts, then run the script again. Check flags for your version at rustdesk.com/docs. |

Security notes: the permanent password lets anyone who knows it connect to that PC, so users should keep it private.
The portal shows it to support only after the user clicks Allow, and wipes the session copy when it ends.
Optional: host your own RustDesk server (hbbs/hbbr) so connections do not use the public servers.
