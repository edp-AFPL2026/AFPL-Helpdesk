# Remote helper for support PCs (UltraViewer one-click connect)

A web page cannot start a program on its own, so each **support PC** gets this small helper once.

1. Copy this folder to the support PC.
2. Right-click `install-remote-helper.ps1` -> **Run with PowerShell** (or run the command shown at the top of the file).
3. Open a ticket with a consented remote session and click **Connect now with UltraViewer**.
   The browser asks once if it may open "Aakar Helpdesk remote helper": allow it (tick *Always allow*).

What happens: UltraViewer is started if it is not running, then `UltraViewer_Desktop.exe -i:ID -p:PASSWORD` connects.
The user's UltraViewer must be running and its password must match the one saved in their profile (set a fixed password
in UltraViewer). The user's consent in the portal is still required for every session: the ID and password only reach
support after it.

Limits: the `-i:` / `-p:` switches are UltraViewer's own and are not officially documented, so a future UltraViewer update could
change them. If the button does nothing, use the **Copy ID / Copy password** buttons. Passwords with unusual characters
(quotes, spaces) are refused for safety. Remove with `install-remote-helper.ps1 -Remove`.
