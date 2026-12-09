# Run the backend automatically (no .bat window)

> To make the whole portal reachable through IIS at any time (IIS, app pool, backend, power, firewall) run **`always-on.ps1`** once instead: it does everything below plus the rest.

`backend-autostart.ps1` registers a Windows **Task Scheduler** task, *Aakar Helpdesk Backend*. Nothing has to be downloaded.

- starts when the computer starts (30 s after boot, so the network is ready), even when nobody signs in
- if the backend stops for any reason, `run-backend.cmd` starts it again after 15 s
- output: `backend\service.log`

## Set up (once)

1. Close any `start_api.bat` / `start-dev.bat` window that runs the backend.
2. Start → type **PowerShell** → right-click → **Run as administrator**.
3. Run:

```powershell
cd D:\Ashutosh\IT\aakar-helpdesk\deploy\windows
Set-ExecutionPolicy -Scope Process Bypass
.\backend-autostart.ps1 -Install
```

It ends with `Backend: RUNNING on port 8050`.

## Every day

| You want to… | Command (PowerShell as administrator, in `deploy\windows`) |
|---|---|
| check it | `.\backend-autostart.ps1 -Status` |
| load a new version you copied in | `.\backend-autostart.ps1 -Restart` |
| stop it for now | `.\backend-autostart.ps1 -Stop` |
| remove it | `.\backend-autostart.ps1 -Remove` |

`start-dev.bat` still works: when the background backend is running it starts only the website (port 5173).

## Notes

- Only **one** backend may use the Firestore database. Do not also run the backend from the `C:\apps` copy.
- The task runs as the Windows **SYSTEM** account. If `.env` points to files with a full path (Firebase key, `EMBED_CACHE_DIR`),
  they keep working. Without `EMBED_CACHE_DIR` the AI model is downloaded once more into SYSTEM's temp folder; set
  `EMBED_CACHE_DIR=D:\Ashutosh\IT\aakar-helpdesk\backend\models` (where it already is) to avoid that.
