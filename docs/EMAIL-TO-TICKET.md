# Email -> ticket

Staff email the helpdesk mailbox (for example `helpdesk@yourcompany.com`). The portal reads that mailbox itself every
2 minutes and decides what each email is. Nothing is sent to any outside AI service.

## What happens to each email
| Email | Result |
|---|---|
| From a person with a portal account, looks like a problem | **Ticket** is created (auto-assigned like any ticket) |
| Subject contains a ticket number (`Re: AF-1009 ...`) from someone on that ticket | Added as a **comment** on that ticket |
| From a person with a portal account, unclear | Waits under **Email inbox -> Needs review** |
| From someone with no account | The AI decides: only a mail that reads like an IT problem waits under **Needs review** for the admin; marketing, newsletters, social and other mail are dropped |
| Newsletter, no-reply, auto-reply, bulk mail | **Ignored** |
| More than 5 mails from one person in an hour | Extra ones wait under **Needs review** |

In **Needs review** the admin chooses who the ticket is for and the category, then clicks *Create ticket*, or *Ignore*.

## How the "is it a problem?" check works
A small offline model (MiniLM, about 100 MB) compares the email with (a) IT-problem sentences plus your own past tickets and
(b) sales / newsletter sentences. Category = the one whose past tickets are closest. Priority starts at Medium.
Without the optional package a built-in word matcher is used (a bit less clever, nothing to install).

Optional install of the small model (needs internet once, to download it):

    cd C:\apps\aakar-helpdesk\backend
    .venv\Scripts\pip install -r requirements-email-ai.txt

The **Email inbox** page shows which checker is active.

## Setup (Gmail)
1. Use a dedicated mailbox, e.g. `helpdesk@yourcompany.com`.
2. Gmail settings -> *Forwarding and POP/IMAP* -> **Enable IMAP** (Workspace admins may need to allow it).
3. Turn on 2-Step Verification for that account, then create an **App password** (Google Account -> Security -> App passwords).
4. In the server `.env`:

       INBOUND_IMAP_HOST=imap.gmail.com
       INBOUND_IMAP_USER=helpdesk@yourcompany.com
       INBOUND_IMAP_PASSWORD=<the 16-character app password>

5. Restart the backend.
6. Portal -> **Settings -> Create tickets from emails -> ON**.
7. Send a test email from a staff address. Within ~2 minutes it appears under **Email inbox** (check "last check" at the top).

Why IMAP and not Apps Script: Google's servers cannot reach a portal on an internal network, but your server can reach Gmail.
Reading mail this way does not use the Apps Script email-sending limit. Only the "ticket created" emails the portal sends count.

## Notes
- The portal only reads **unread** mail and marks each one read after saving it, so nothing is handled twice.
- Attachments and images in emails are not imported (the ticket text is).
- The app password is only in the server `.env`. Use a mailbox that has no other use.


## Several mailboxes (admin screen)
Admin -> **Mailboxes** -> **Add mailbox**. For each one you enter a name, the mail provider (Gmail / Google Workspace only by default),
the address, the app password and optionally a default category. Up to 10 mailboxes. The `.env` mailbox, if set, shows in the list as read-only.

Safety built in:
- The portal **signs in first**; a mailbox is saved only if that works. Passwords are encrypted (their own key, derived from `REMOTE_SECRET_KEY`)
  and are never shown again, not even to admins. Keep `REMOTE_SECRET_KEY` unchanged, otherwise saved mailbox passwords must be entered again.
- Only mail servers in `INBOUND_ALLOWED_HOSTS` can be used, always over SSL (port 993). This stops the portal being used to probe internal machines.
- **Forged senders:** anyone can type a colleague's address in the From line. A ticket (or a reply added to a ticket) is created automatically only when the
  receiving mail server confirms the sender (DMARC pass, or SPF and DKIM pass). Otherwise the mail waits under **Email inbox -> Needs review** marked
  "sender could not be verified". Switchable per mailbox, but leave it on.
- After 3 refused sign-ins a mailbox **pauses itself**, so Google does not lock the account. Fix the password, then Resume.
- Adding, changing, pausing and removing mailboxes are all written to the **Audit log**. Testing/adding is rate limited.

Server settings (optional, in `.env`): `INBOUND_ALLOWED_HOSTS` (default `imap.gmail.com`; add others, comma separated, only if ever needed), `INBOUND_VERIFY_SENDER=true`, `INBOUND_MAX_MAILBOXES=10`.

## Pictures and PDFs in the email

- The first picture becomes the ticket's **Screenshot**; other pictures and PDFs (up to 6 per mail, 10 MB each) appear under **Files** with the note "Sent with the email". Pictures pasted into the mail text count too.
- Small images (under 6 KB or under 120 px), such as logos and signature icons, are skipped.
- A mail that waits under **Needs review** keeps its pictures (folder `Email inbox/<sender>` in storage). They go onto the ticket the admin makes from it, and are deleted when the admin clicks Ignore.
- A reply to a ticket (subject with AF-xxxx) adds its pictures to that ticket's Files.
- iPhone photos in HEIC format need `pip install -r requirements-email-ai.txt` (pillow-heif); without it they are skipped. Most phones send JPEG anyway.

## "Thanks, it is working now" mails

The AI score compares topics, so a mail saying a problem is *solved* looks like the problem itself. Before scoring, the portal
therefore checks for a resolution phrase ("resolved", "working now", "you can close the ticket"…) with no sign that something is
still wrong ("not", "still", "error", "but", "need"…). Such a mail:

- from a staff member with an open ticket → added as a comment to their latest open ticket; support is told
  "<name> says AF-xxxx is solved — please confirm and close it" (nothing is closed automatically);
- from a staff member without an open ticket → dropped (there is nothing to add it to);
- from someone without an account → dropped.

## Automatic notifications and clear non-problems

- Billing / budget / invoice / order / verification-code mails ("Dear Customer", "do not reply", "If you do not recognize this
  account"…) are recognised as **automatic notifications** and dropped — also when a staff member forwards one.
  A forwarded alert that strongly reads like an IT problem (score 0.10 or more) still goes through.
- A portal user's mail that the AI scores as clearly **not** an IT problem (below −0.02) is dropped as well.
  Only *unsure* scores (−0.02 to 0.02) wait under Needs review.

## What can wait under "Needs review"

Only mail that is about a ticket and needs a decision:

| Reason | Why a person decides |
|---|---|
| the AI is not sure (score −0.02 to 0.02) | it may or may not be a problem report |
| clearly an IT problem, but the sender is not a portal user | the admin approves tickets for outsiders |
| the sender could not be verified (SPF/DKIM/DMARC) | it may be a forged "From" address |
| too many mails from one person in an hour | protects against mail loops |

Everything else (marketing, notifications, thank-you mails, clear non-problems) is dropped and never stored.

## Mails about an existing ticket

If a mail names one of the sender's own tickets — in the subject **or** the text, written "AF-1013", "AF 1013", "af1013" or even
glued to a word ("AF-1013Login") — it is added to that ticket as a comment, never as a new ticket.
If that ticket is **closed** and its requester writes again, it is **reopened** (status Open, closed date cleared, "reopened by
email" in the history) and support is told. A plain "thanks, it is solved" only adds the comment; the ticket stays closed.

## One email address, several accounts

When several portal accounts share the sender's address:
1. a ticket number in the mail decides: the account that raised (or works on) that ticket is the sender;
2. otherwise the account whose name matches the name the mail was sent with ("Ashutosh Rane");
3. otherwise nobody is guessed: the mail waits under Needs review — "several portal accounts use this email (…): choose who the
   ticket is for".

## The judge (second opinion, same offline model)

`backend/app/services/mail_judge.py` compares each mail with labelled examples of six kinds of mail — new IT problem, follow-up,
solved/thanks, notification, marketing, not for IT — and says which kind is closest and whether it is sure (clear margin).

- A ticket is created only when the AI score **and** the judge agree it is a new problem, and the judge is sure.
- Sure "follow-up" → added to the sender's open ticket (or reopens a ticket closed in the last 14 days).
- Sure "solved" → added to the open ticket; sure notification / marketing / not-for-IT → dropped.
- Not sure, or the two disagree → **Needs review**.

Check it on the server with the real model:  `.venv\Scripts\python -m app.scripts.judge_check`

## Mail stays unread in Gmail

The portal opens the mailbox read-only and fetches messages with BODY.PEEK, so it never marks anything as read. It remembers,
per mailbox, the number (IMAP UID) of the last message it handled (stored in app_settings as `imap_last:…`) and next time asks
only for newer ones. The first time this version runs it handles what is unread at that moment, then continues from the newest
message.
