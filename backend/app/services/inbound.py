"""
Email -> ticket. The portal reads the helpdesk mailbox itself (IMAP) every few minutes.

process_email() holds all the rules and is independent of the mailbox, so it can be tested without one:
  1. already handled (same Message-ID)                      -> skipped
  2. automatic / bulk mail (no-reply, List-Unsubscribe...)  -> ignored
  3. subject has a ticket number (AF-1009) from someone on that ticket -> added as a comment
  4. sender has no account                                   -> "review" (ignored if it clearly looks like a sales mail)
  5. known sender, too many mails this hour                  -> "review"
  6. known sender, looks like a problem                      -> ticket created
  7. known sender, unclear                                   -> "review"
"""
import asyncio
import email as email_lib
import imaplib
import io
import json
import logging
import mimetypes
import re
from datetime import timedelta
from email.header import decode_header, make_header
from email.utils import parseaddr
from html import unescape

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import brand
from app.config import settings
from app.database import SessionLocal
from app.models import Category, InboundEmail, Ticket, TicketAttachment, TicketComment, TicketStatusHistory, User, utcnow
from app.services import audit, email as mail, mail_classifier, mail_judge, service_log
from app.services.app_settings import get_value
from app.services.assignment import pick_assignee
from app.services.notifications import notify, notify_many

log = logging.getLogger("helpdesk.inbound")

RULES_VERSION = "2026-11-18a (block own notification loop; self-send check)"  # shown in the Email inbox, so you can see which rules the running backend uses
TICKET_SCORE = 0.02  # known sender at or above this -> ticket
SPAM_SCORE = -0.10  # (kept for older imports)
STRANGER_TICKET_SCORE = 0.04  # someone with no account: only a mail that clearly reads like an IT problem goes to the admin
STAFF_DROP_SCORE = -0.02  # a portal user's mail below this is clearly not an IT problem: dropped (between this and TICKET_SCORE it waits)
STAFF_REVIEW_REASON = "the AI is not sure this is a problem report"
# Automatic notifications (billing, budgets, invoices, orders, codes…) — also when a staff member FORWARDS one to the helpdesk
_NOTIFICATION = re.compile(
    r"(this (is an|email was) automat|automatically generated|do not reply|please don.?t reply|dear (valued )?customer"
    r"|if you (do not|don.?t) recogni[sz]e|you requested that we (alert|notify)|budget notification|forecasted cost|billing (alert|statement)"
    r"|invoice (is )?(available|attached|ready)|your (invoice|receipt|bill|statement|order|subscription) (for|is|has|#|no)|payment (received|confirmation|due|failed)"
    r"|order (confirmation|number|#)|has been (shipped|delivered|dispatched)|unsubscribe|manage (your )?(notification|subscription|email) (preferences|settings)"
    r"|view (this|it) (email )?in (your )?browser|verification code|one.?time (password|code)|your otp"
    r"|mail delivery (failed|failure)|delivery status notification|delivery has failed|undeliver(ed|able)|could not be delivered"
    r"|returned mail|mailer.?daemon|permanent (failure|error)|\b55\d[ -](mailbox full|mailbox unavailable|no such user|user unknown)"
    r"|\bmailbox (is )?full\b|read receipt|scheduled maintenance|password will expire|trial (period )?(is )?end(s|ing)"
    r"|this mailbox is not monitored|ticket (created|#?\d+) automatically|request #?\d+ has been received|out for delivery"
    r"|new sign-?in|backup completed|calendar invitation"
    # own helpdesk notification format — subject "Ticket AF-1040: SAP Login Issue" or body "raised ticket AF-1040"
    r"|^ticket [A-Z]+-\d+:|raised ticket \*?[A-Z]+-\d+\*? and it is assigned"
    r"|your ticket has been created|a new comment was added to|ticket status (changed|updated) to"
    r"|your ticket.*has been closed|ticket.*was closed|please confirm and close)",
    re.I,
)


def is_notification(subject: str, body: str) -> bool:
    """An automatic message from a service (AWS budget, invoice, order, OTP…), not a person describing a problem."""
    return bool(_NOTIFICATION.search(f"{subject or ''}\n{(body or '')[:4000]}"))
# Marketing / social / newsletter mail from outside: recognised by the sender name or by headers bulk-mail services add
_MARKETING_SENDERS = re.compile(r"(^|[._-])(recommendations?|newsletters?|news|marketing|promo(tions?)?|offers?|deals|digest|"
                                r"updates|mailer|campaigns?|hello|team|community|social|alerts?|info)([._@-]|$)", re.I)
_MARKETING_HEADERS = ("feedback-id", "list-unsubscribe-post", "x-campaign", "x-campaign-id", "x-mailchimp-id", "x-mc-user",
                      "x-sg-eid", "x-sfmc-stack", "x-csa-complaints", "x-mailgun-tag", "x-marketing", "x-pm-message-id")
state = {"last_poll": None, "last_error": None, "last_count": 0}

_AUTO_SENDERS = re.compile(r"(^|[._-])(no-?reply|donotreply|do-not-reply|mailer-daemon|postmaster|bounce|notifications?)([._@-]|$)", re.I)
# a ticket number anywhere: "AF-1013", "AF 1013", "af1013", even glued to a word ("AF-1013Login")
_CODE = re.compile(rf"\b{re.escape(brand.TICKET_PREFIX)}\s?-?\s?(\d{{3,}})(?!\d)", re.I)
_QUOTE = re.compile(r"^(>|On .+wrote:|-{2,}\s*Original Message|From:\s.+@)", re.I)


def _clean_body(text: str) -> str:
    """Keeps the new text of a reply: drops quoted history and signatures, limits the length."""
    out = []
    for line in text.replace("\r", "").split("\n"):
        if _QUOTE.match(line.strip()) or line.strip() == "--":
            break
        out.append(line)
    return "\n".join(out).strip()[:8000]


def is_automatic(sender: str, headers: dict[str, str]) -> str | None:
    h = {k.lower(): (v or "").lower() for k, v in headers.items()}
    if "list-unsubscribe" in h or "list-id" in h:
        return "mailing list / newsletter"
    if h.get("precedence") in ("bulk", "junk", "list"):
        return "bulk mail"
    if h.get("auto-submitted", "no") not in ("", "no"):
        return "automatic reply"
    if _AUTO_SENDERS.search(sender.split("@")[0] + "@"):
        return "no-reply sender"
    return None


def is_marketing(sender: str, headers: dict[str, str]) -> str | None:
    """Only used for senders who are NOT portal users: staff mail never carries these, outside marketing mail nearly always does."""
    names = {k.lower() for k in headers}
    if any(h in names for h in _MARKETING_HEADERS):
        return "marketing / bulk mail from outside"
    if _MARKETING_SENDERS.search(sender.split("@")[0] + "@"):
        return "marketing / notification sender"
    return None


# ------------------------------------------------------------------ "it is solved" / thank-you messages
# The AI score compares TOPICS: "it's working now, issue resolved" is about the same topic as "it's not working", so on its own
# it looks like a problem. These two lists read the MEANING: a resolution phrase, and no sign that the problem is still there.
_SOLVED = re.compile(
    r"\b(resolved|solved|fixed|sorted(\s+out)?|(is|are|it'?s|its|now|all)\s+(working|fine|ok(ay)?)|works?\s+(now|fine|again|properly)"
    r"|working\s+(now|fine|properly|again)|no\s+(more\s+)?(issue|problem)s?|problem\s+(is\s+)?gone|you\s+can\s+close"
    r"|please\s+close|close\s+(the|this|my)\s+(ticket|issue|complaint)|got\s+it\s+working)\b",
    re.I,
)
_STILL_BROKEN = re.compile(
    r"\b(not|no\s+longer|\w+n['’]t|isnt|doesnt|dont|cant|wont|wasnt|arent|didnt|never|still|again\s+(not|fail|stopp)|but|however|unable|cannot|can['’]?t|error|fail(s|ed|ing)?|stopped"
    r"|crash(es|ed|ing)?|persists?|issue\s+with|problem\s+with|please\s+(help|check|fix|install|look|support|reset)|need|require|request)\b",
    re.I,
)


def is_solved_message(subject: str, body: str) -> bool:
    """True for "Thanks, it is working now" / "Issue resolved, you can close it" — and NOT for "still not working", "not resolved",
    "fixed yesterday but the error is back", or a new request that just ends with "thanks"."""
    text = f"{subject or ''}. {body or ''}"
    text = re.sub(r"\s+", " ", text)[:1200]
    return bool(_SOLVED.search(text)) and not _STILL_BROKEN.search(text) and len(text) < 600


def _judge_margin() -> float:
    return mail_judge.MARGIN.get(mail_classifier.engine_name(), 0.035)


def _handle_solved(db: Session, rec: InboundEmail, user: User | None, subject: str, body: str, files) -> InboundEmail:
    """'Thanks, it works now': added to the sender's open ticket (support is asked to confirm and close); otherwise dropped."""
    if not user:
        rec.status, rec.reason = "ignored", "a thank-you / solved message, and no single portal account to add it to"
        _save(db, rec)
        return rec
    t = db.scalar(select(Ticket).where(Ticket.raised_by_id == user.id, Ticket.status != "Closed", Ticket.is_archived.is_(False))
                  .order_by(Ticket.id.desc()).limit(1))
    if not t:
        rec.status, rec.reason = "ignored", "a thank-you / solved message and the sender has no open ticket"
        _save(db, rec)
        return rec
    t.comments.append(TicketComment(author_id=user.id, author_name=user.name, text=f"✉ (by email) {body or subject}"[:4000]))
    _attach(t, user, _store_files(files, user.department, user.name, t.code), main_picture=False)
    to = [t.assigned_to_id] if t.assigned_to_id else list(db.scalars(select(User.id).where(User.role == "admin", User.account_status == "approved")))
    notify_many(db, to, f"{user.name} says {t.code} is solved", f"Please confirm and close it. They wrote: {body or subject}"[:380],
                f"/tickets/{t.id}", actor_id=user.id)
    rec.status, rec.ticket_id, rec.reason = "comment", t.id, f"says the problem is solved: added to {t.code} (not a new ticket)"
    _save(db, rec, files)
    return rec


def _handle_follow_up(db: Session, rec: InboundEmail, user: User, subject: str, body: str, files) -> InboundEmail:
    """'Still waiting, any update?' without a ticket number: added to the sender's open ticket; if their last ticket was closed in the
    last 14 days it is reopened. With nothing to add it to, a person decides."""
    t = db.scalar(select(Ticket).where(Ticket.raised_by_id == user.id, Ticket.status != "Closed", Ticket.is_archived.is_(False))
                  .order_by(Ticket.id.desc()).limit(1))
    reopened = False
    if not t:
        t = db.scalar(select(Ticket).where(Ticket.raised_by_id == user.id, Ticket.status == "Closed", Ticket.is_archived.is_(False),
                                           Ticket.closed_at > utcnow() - timedelta(days=14)).order_by(Ticket.closed_at.desc()).limit(1))
        reopened = t is not None
    if not t:
        rec.status, rec.reason = "review", "looks like a follow-up, but the sender has no recent ticket: is it a new problem?"
        _save(db, rec, files)
        return rec
    t.comments.append(TicketComment(author_id=user.id, author_name=user.name, text=f"✉ (by email) {body or subject}"[:4000]))
    _attach(t, user, _store_files(files, user.department, user.name, t.code), main_picture=False)
    if reopened:
        t.status, t.closed_at = "Open", None
        t.history.append(TicketStatusHistory(status="Open", changed_by_id=user.id, changed_by_name=f"{user.name} (reopened by email)"))
    to = [t.assigned_to_id] if t.assigned_to_id else list(db.scalars(select(User.id).where(User.role == "admin", User.account_status == "approved")))
    notify_many(db, to, f"{user.name} is waiting for an update on {t.code}" + (" (reopened)" if reopened else ""),
                f"They wrote: {body or subject}"[:380], f"/tickets/{t.id}", actor_id=user.id)
    rec.status, rec.ticket_id = "comment", t.id
    rec.reason = f"a follow-up: added to {t.code}" + (" and the closed ticket was reopened" if reopened else "") + " (not a new ticket)"
    _save(db, rec, files)
    return rec


def _referenced_ticket(db: Session, people: list[User], subject: str, body: str) -> Ticket | None:
    """The ticket the mail names (subject first, then the text) — only one that a person using this email address raised or works on."""
    ids = {p.id for p in people}
    for text in (subject or "", (body or "")[:3000]):
        for m in _CODE.finditer(text):
            t = db.get(Ticket, int(m.group(1)) - brand.TICKET_NUMBER_START)
            if t and not t.is_archived and ids & {t.raised_by_id, t.assigned_to_id}:
                return t
    return None


def _norm_name(v: str | None) -> str:
    return " ".join(re.sub(r"[^a-z0-9 ]", " ", (v or "").lower()).split())


def _pick_sender(people: list[User], sender_name: str) -> User | None:
    """One account per address: that one. Several accounts share it: the one whose name (or username) matches the name the mail
    was sent with. Otherwise nobody is guessed (None)."""
    if len(people) == 1:
        return people[0]
    want = _norm_name(sender_name)
    if not want:
        return None
    exact = [p for p in people if _norm_name(p.name) == want or _norm_name(p.username) == want]
    if len(exact) == 1:
        return exact[0]
    first = [p for p in people if _norm_name(p.name).split()[:1] == want.split()[:1]]  # "Ashutosh" sent as "Ashutosh R."
    return first[0] if len(first) == 1 else None


SHARED_REVIEW_PREFIX = "several portal accounts use this email"


def _category_names(db: Session) -> list[str]:
    return list(db.scalars(select(Category.name).where(Category.is_active.is_(True)).order_by(Category.name)))


def _examples(db: Session) -> tuple[list[str], dict[str, list[str]]]:
    rows = db.execute(select(Ticket.category, Ticket.title, Ticket.description).order_by(Ticket.id.desc()).limit(300)).all()
    texts, by_cat = [], {}
    for cat, title, desc in rows:
        t = f"{title}. {desc}"[:500]
        texts.append(t)
        by_cat.setdefault(cat, []).append(t)
    return texts, by_cat


def _pick_category(db: Session, text: str, by_cat: dict[str, list[str]], default: str | None = None) -> str:
    names = _category_names(db)
    guess = mail_classifier.suggest_category(text, by_cat, names)
    if guess:
        return guess
    if default and default in names:
        return default
    for fallback in ("Other", "General", "Software"):
        if fallback in names:
            return fallback
    return names[0] if names else "Other"


# ------------------------------------------------------------------ pictures / PDFs sent with the mail
FILE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif", "image/bmp", "image/heic", "image/heif", "application/pdf"}
MAX_FILES = 6  # per email
MIN_IMAGE_BYTES = 6 * 1024  # smaller pictures are logos / signature icons
MIN_IMAGE_SIDE = 120  # px


def _files_of(msg) -> list[tuple[str, str, bytes]]:
    """The pictures and PDFs of a mail: attached ones and ones pasted into the text. Logos and tiny icons are skipped."""
    from PIL import Image

    out: list[tuple[str, str, bytes]] = []
    limit = settings.max_attachment_mb * 1024 * 1024
    for part in msg.walk():
        if part.is_multipart():
            continue
        ctype = part.get_content_type().lower()
        name = _decode(part.get_filename()) or ""
        if ctype in ("application/octet-stream", "image/jpg", "image/pjpeg") and name:
            ctype = mimetypes.guess_type(name)[0] or ctype
        if ctype == "image/jpg":
            ctype = "image/jpeg"
        if ctype not in FILE_TYPES:
            continue
        try:
            data = part.get_payload(decode=True) or b""
        except Exception:  # noqa: BLE001
            continue
        if not data or len(data) > limit:
            continue
        if ctype.startswith("image/"):
            if len(data) < MIN_IMAGE_BYTES:
                continue
            try:
                w, h = Image.open(io.BytesIO(data)).size
            except Exception:  # noqa: BLE001 - unreadable (e.g. HEIC without pillow-heif): skipped
                continue
            if min(w, h) < MIN_IMAGE_SIDE:
                continue
        ext = mimetypes.guess_extension(ctype) or ""
        out.append((name or f"email-picture-{len(out) + 1}{ext}", ctype, data))
        if len(out) >= MAX_FILES:
            break
    return out


def _store_files(files, department: str | None, username: str | None, label: str) -> list[dict]:
    """Puts the files in storage (Drive / local). A file that cannot be stored is skipped, never blocks the ticket."""
    from app.services.storage import store_file

    stored = []
    for name, ctype, data in files or []:
        try:
            stored.append(store_file(data, ctype, name, department, username, label))
        except Exception as e:  # noqa: BLE001
            log.warning("Email file %s skipped: %s", name, getattr(e, "detail", e))
    return stored


def _attach(ticket: Ticket, requester: User, stored: list[dict], main_picture: bool = True) -> None:
    """First picture becomes the ticket screenshot (as if added in the portal); the rest go to the ticket's files."""
    for f in stored:
        if main_picture and not ticket.image_path and f["content_type"].startswith("image/"):
            ticket.image_path = f["ref"]
            continue
        ticket.attachments.append(TicketAttachment(
            uploaded_by_id=requester.id, uploaded_by_name=requester.name, filename=f["filename"][:120],
            content_type=f["content_type"], size=f["size"], storage_ref=f["ref"], note="Sent with the email",
        ))


def discard_files(rec: InboundEmail) -> None:
    """Deletes the files kept for an email that will never become a ticket."""
    from app.services.storage import delete_image

    for f in json.loads(rec.files_json or "[]"):
        try:
            delete_image(f.get("ref"))
        except Exception:  # noqa: BLE001
            pass
    rec.files_json = None


def create_ticket_from_email(db: Session, rec: InboundEmail, requester: User, category: str, by: User | None = None,
                             files=None) -> Ticket:
    """The same steps as raising a ticket in the portal (auto-assignment, notifications).
    Respects category.requires_approval: approval-needed tickets start as 'Pending Approval'
    and are held from auto-assignment, identical to tickets raised through the web UI."""
    cat_obj = db.scalar(select(Category).where(func.lower(Category.name) == category.lower()))
    needs_approval = bool(cat_obj and cat_obj.requires_approval)
    initial_status = "Pending Approval" if needs_approval else "Open"
    # hold approval-pending tickets from auto-assignment (the HOD decides first)
    assignee = (pick_assignee(db, category) if get_value(db, "auto_assign") else None) if not needs_approval else None
    ticket = Ticket(
        title=(rec.subject or "Email request").strip()[:200] or "Email request",
        description=(rec.body or rec.subject or "(empty email)").strip()[:10000],
        category=category, priority="Medium", status=initial_status,
        raised_by_id=requester.id, raised_by_name=requester.name, department=requester.department,
        assigned_to_id=assignee.id if assignee else None,
    )
    if len(ticket.title) < 3:
        ticket.title = "Email request"
    ticket.history.append(TicketStatusHistory(status=initial_status, changed_by_id=requester.id, changed_by_name=requester.name))
    db.add(ticket)
    db.flush()
    # pictures: straight from the mail, or the ones kept while the mail waited for review
    stored = _store_files(files, requester.department, requester.name, ticket.code) if files else json.loads(rec.files_json or "[]")
    _attach(ticket, requester, stored)
    rec.files_json = None
    if needs_approval:
        # ping the department's HOD so they can act immediately
        hod = db.scalar(select(User).where(
            User.role == "hod",
            func.lower(User.department) == (requester.department or "").strip().lower(),
            User.account_status == "approved",
        ))
        if hod:
            notify(db, hod.id, f"Ticket {ticket.code} needs your approval (via email)",
                   f"{requester.name}: {ticket.title}", f"/tickets/{ticket.id}")
        # admins always see it too
        admin_ids = list(db.scalars(select(User.id).where(User.role == "admin", User.account_status == "approved")))
        notify_many(db, admin_ids, f"Ticket {ticket.code} awaiting HOD approval",
                    f"{ticket.category}: {ticket.title} (raised by email)", f"/tickets/{ticket.id}")
    elif assignee:
        notify(db, assignee.id, f"New ticket {ticket.code} assigned to you", f"{requester.name} (by email): {ticket.title}", f"/tickets/{ticket.id}")
    else:
        admin_ids = list(db.scalars(select(User.id).where(User.role == "admin", User.account_status == "approved")))
        notify_many(db, admin_ids, f"Ticket {ticket.code} has no support member", f"{ticket.category}: {ticket.title}", f"/tickets/{ticket.id}")
    notify(db, requester.id, f"Ticket {ticket.code} created from your email", ticket.title, f"/tickets/{ticket.id}")
    rec.status, rec.ticket_id, rec.suggested_category = "ticket", ticket.id, category
    audit.log(db, by, "email_ticket_created", f"{ticket.code} from {rec.sender}", who="email reader")
    return ticket


def _send_after_commit(db: Session, ticket: Ticket, requester: User) -> None:
    """Mails go out after the database commit; send_email never raises."""
    if ticket.status == "Pending Approval":
        hods = db.scalars(
            select(User).where(
                User.role == "hod", User.account_status == "approved",
                func.lower(User.department) == (requester.department or "").strip().lower(),
            )
        ).all()
        for hod in hods:
            if hod.email:
                mail.notify_ticket_approval_needed(
                    hod.email, hod.name, ticket.code, ticket.title,
                    ticket.category, ticket.priority,
                    requester.name, requester.department or "",
                    ticket.description, f"{ticket.code}-hod-{hod.id}",
                )
    elif ticket.assigned_to_id:
        a = db.get(User, ticket.assigned_to_id)
        mail.notify_ticket_assigned(
            a.email, a.name, ticket.code, ticket.title, ticket.priority, requester.name, requester.email,
            requester.department, ticket.category, ticket.description, [],
        )
    else:
        admins = db.scalars(select(User.email).where(User.role == "admin", User.account_status == "approved")).all()
        mail.notify_unassigned(list(admins), ticket.code, ticket.title, ticket.category)


def _save(db: Session, rec: InboundEmail, files=None) -> None:
    """Ignored mail is never stored (it would only add database reads); everything else is kept for the admin.
    A mail waiting for review keeps its pictures, so the ticket the admin makes from it has them too."""
    if rec.status == "review" and files and not rec.files_json:
        stored = _store_files(files, "Email inbox", rec.sender, "review")
        rec.files_json = json.dumps(stored) if stored else None
    if rec.status != "ignored":
        db.add(rec)
    db.commit()


def purge_old(db: Session) -> int:
    """Removes leftovers: any stored 'ignored' rows, and finished (ticket / reply) records after 30 days."""
    from sqlalchemy import delete, or_

    n = db.execute(delete(InboundEmail).where(or_(
        InboundEmail.status == "ignored",
        # left over from the older rule that sent every unclear outside mail to the admin
        (InboundEmail.status == "review") & (InboundEmail.reason == "the sender has no account in the portal"),
        (InboundEmail.status.in_(("ticket", "comment"))) & (InboundEmail.received_at < utcnow() - timedelta(days=30)),
    ))).rowcount or 0
    if n:
        service_log.add(db, "Email inbox", f"Cleaned up {n} old email record(s)")
    db.commit()
    return n


STRANGER_REVIEW_REASON = "looks like an IT problem, but the sender is not a portal user: approve to make a ticket"


def recheck_review(db: Session) -> int:
    """Applies today's rules to mails from outsiders that are still waiting for review (for example ones kept by an older
    version). Anything that is marketing or not an IT problem is removed. Returns how many were removed."""
    staff = list(db.scalars(select(InboundEmail).where(
        InboundEmail.status == "review", InboundEmail.matched_user_id.is_not(None),
        InboundEmail.reason.in_(("not sure this is a problem report", STAFF_REVIEW_REASON,
                                 "looks like a thank-you / solved message, not a new problem (no open ticket found)")))))
    rows = list(db.scalars(select(InboundEmail).where(InboundEmail.status == "review", InboundEmail.matched_user_id.is_(None))))
    if not rows and not staff:
        return 0
    texts, _ = _examples(db)
    removed = 0
    for r in staff:  # a portal user's mail the older rules kept although it is clearly not a problem
        if r.reason == STAFF_REVIEW_REASON and r.score is not None and STAFF_DROP_SCORE <= r.score:
            continue  # already judged by the current rules: the AI really is not sure
        s = mail_classifier.score(f"{r.subject}. {r.body}"[:2000], texts)
        if is_notification(r.subject, r.body) or is_solved_message(r.subject, r.body) or s < STAFF_DROP_SCORE:
            discard_files(r)
            db.delete(r)
            removed += 1
        else:
            r.score, r.reason = round(s, 4), STAFF_REVIEW_REASON
    for r in rows:
        if r.reason == STRANGER_REVIEW_REASON or (r.reason or "").startswith(SHARED_REVIEW_PREFIX):
            continue  # already judged by the current rules
        s = mail_classifier.score(f"{r.subject}. {r.body}"[:2000], texts)
        if is_marketing(r.sender, {}) or s < STRANGER_TICKET_SCORE:
            discard_files(r)
            db.delete(r)
            removed += 1
        else:
            r.score, r.reason = round(s, 4), STRANGER_REVIEW_REASON
    db.commit()
    if removed:
        log.info("Email inbox: removed %s outside mail(s) that are not IT problems", removed)
    return removed


def sender_verified(auth_results: list[str] | None) -> bool:
    """
    True when the receiving mail server says the sender address is genuine (DMARC pass, or SPF and DKIM both pass).
    Only the TOPMOST Authentication-Results header counts: that one was written by our own mail server, while anything
    lower down could have been forged by the sender.
    """
    if not auth_results:
        return False
    h = auth_results[0].lower()
    return "dmarc=pass" in h or ("spf=pass" in h and "dkim=pass" in h)


def process_email(db: Session, *, message_id: str, sender: str, sender_name: str, subject: str, body: str,
                  headers: dict[str, str] | None = None, auth_results: list[str] | None = None, verify: bool = True,
                  mailbox: str | None = None, default_category: str | None = None, files=None) -> InboundEmail | None:
    """Applies the rules above to one mail. Returns the saved record (None when it was already handled)."""
    sender = sender.strip().lower()[:200]
    if db.scalar(select(InboundEmail.id).where(InboundEmail.message_id == message_id[:255])):
        return None
    subject = " ".join((subject or "").split())[:300]
    body = _clean_body(body or "")
    rec = InboundEmail(message_id=message_id[:255], sender=sender, sender_name=(sender_name or "")[:160],
                       subject=subject, body=body, status="review", mailbox=(mailbox or None))

    # An email that came FROM the helpdesk mailbox itself is one of our own outgoing notifications
    # landing back in the inbox (e.g. a support member's registered email is the same as the helpdesk address,
    # or a reply-all loop). Never process it as a new ticket.
    if mailbox and sender == mailbox.strip().lower():
        rec.status, rec.reason = "ignored", "sent from the helpdesk's own mailbox address (our own notification)"
        _save(db, rec)
        return rec

    reason = is_automatic(sender, headers or {})
    if reason:
        rec.status, rec.reason = "ignored", reason
        _save(db, rec, files)
        return rec

    # Several people may share one email address (see "many people can share one email"): never just take the first one.
    people = list(db.scalars(select(User).where(func.lower(User.email) == sender, User.account_status == "approved").order_by(User.id)))
    user = _pick_sender(people, sender_name)
    if user:
        rec.matched_user_id = user.id
    elif not people:
        reason = is_marketing(sender, headers or {})
        if reason:  # not one of our people and plainly marketing: dropped, never shown to the admin
            rec.status, rec.reason = "ignored", reason
            _save(db, rec, files)
            return rec

    # anyone can type someone else's address in the From line; without proof from the mail server it waits for an admin
    if people and verify and not sender_verified(auth_results):
        rec.status, rec.reason = "review", "sender could not be verified (SPF/DKIM/DMARC): it may be spoofed"
        rec.suggested_category = default_category
        _save(db, rec, files)
        return rec

    # A mail about an existing ticket (its number in the subject OR the text) becomes a comment on it — never a new ticket.
    # If that ticket is closed and its requester writes again (not just "thanks, solved"), it is reopened.
    t = _referenced_ticket(db, people, subject, body) if people else None
    if t:
        # whoever of the people sharing this address owns the ticket is the sender
        user = next((p for p in people if p.id == t.raised_by_id), None) or next(p for p in people if p.id == t.assigned_to_id)
        rec.matched_user_id = user.id
        solved = is_solved_message(subject, body)
        t.comments.append(TicketComment(author_id=user.id, author_name=user.name, text=f"✉ (by email) {body or subject}"[:4000]))
        _attach(t, user, _store_files(files, user.department, user.name, t.code), main_picture=False)
        reopened = t.status == "Closed" and user.id == t.raised_by_id and not solved
        if reopened:
            t.status, t.closed_at = "Open", None
            t.history.append(TicketStatusHistory(status="Open", changed_by_id=user.id, changed_by_name=f"{user.name} (reopened by email)"))
            to = [t.assigned_to_id] if t.assigned_to_id else list(db.scalars(select(User.id).where(User.role == "admin", User.account_status == "approved")))
            notify_many(db, to, f"{t.code} reopened by {user.name}", f"They wrote: {body or subject}"[:380], f"/tickets/{t.id}", actor_id=user.id)
            notify(db, user.id, f"{t.code} is open again", "Your email was added to the ticket; support has been told.", f"/tickets/{t.id}")
        else:
            notify_many(db, [t.raised_by_id, t.assigned_to_id], f"New comment on {t.code}", f"{user.name}: {body or subject}"[:380],
                        f"/tickets/{t.id}", actor_id=user.id)
        rec.status, rec.ticket_id = "comment", t.id
        rec.reason = f"about {t.code}: " + ("closed ticket reopened" if reopened else "added as a comment")
        _save(db, rec, files)
        return rec

    # "Thanks, it is working now" is not a new problem: it goes to the person's open ticket, or is dropped
    if is_solved_message(subject, body):
        return _handle_solved(db, rec, user, subject, body, files)

    texts, by_cat = _examples(db)
    full = f"{subject}. {body}"[:2000]
    rec.score = round(mail_classifier.score(full, texts), 4)

    if is_notification(subject, body) and rec.score < 0.10:
        rec.status, rec.reason = "ignored", "automatic notification (billing, order, alert…), not a person reporting a problem"
        _save(db, rec)
        return rec

    # The judge: a second, independent opinion on WHAT KIND of mail this is (see mail_judge.py)
    verdict = mail_judge.judge(subject, body)
    rec.judge = verdict.label[:60]
    very_sure = verdict.margin >= 2.5 * _judge_margin()
    if verdict.sure and verdict.kind in ("notification", "marketing", "other") and (rec.score < 0.10 or very_sure):
        rec.status, rec.reason = "ignored", f"the judge says: {verdict.label.lower()}, not an IT problem"
        _save(db, rec)
        return rec
    if verdict.sure and verdict.kind == "solved":
        return _handle_solved(db, rec, user, subject, body, files)
    if verdict.sure and verdict.kind == "follow_up" and user:
        return _handle_follow_up(db, rec, user, subject, body, files)

    if not user and people:
        if rec.score < STAFF_DROP_SCORE:
            rec.status, rec.reason = "ignored", "clearly not an IT problem"
            _save(db, rec)
            return rec
        rec.status = "review"
        rec.reason = f"{SHARED_REVIEW_PREFIX} ({', '.join(p.name for p in people[:4])}): choose who the ticket is for"[:200]
        rec.suggested_category = _pick_category(db, full, by_cat, default_category)
        _save(db, rec, files)
        return rec

    if not user:
        # The AI decides: only a mail that reads like an IT problem is shown to the admin for approval; everything else is dropped
        if rec.score < STRANGER_TICKET_SCORE or verdict.kind != "problem":
            rec.status, rec.reason = "ignored", "sender is not a portal user and the mail is not an IT problem"
        else:
            rec.status, rec.reason = "review", STRANGER_REVIEW_REASON
        rec.suggested_category = _pick_category(db, full, by_cat, default_category)
        _save(db, rec, files)
        return rec

    recent = db.scalar(select(func.count()).select_from(InboundEmail).where(
        InboundEmail.matched_user_id == user.id, InboundEmail.status == "ticket", InboundEmail.received_at > utcnow() - timedelta(hours=1)))
    if recent >= settings.inbound_max_per_sender_hour:
        rec.status, rec.reason = "review", "too many emails from this person in the last hour"
        rec.suggested_category = _pick_category(db, full, by_cat, default_category)
        _save(db, rec, files)
        return rec

    category = _pick_category(db, full, by_cat, default_category)
    rec.suggested_category = category
    # Both checks agree and judge is certain: auto-create.
    # Also auto-create when the ML score is very high (4× threshold) and judge leans "problem" even if not
    # certain — a high score + correct direction is reliable enough to avoid silently filing away real tickets.
    high_confidence = rec.score >= TICKET_SCORE and verdict.kind == "problem" and verdict.sure
    strong_score = rec.score >= TICKET_SCORE * 4 and verdict.kind == "problem"
    if high_confidence or strong_score:
        t = create_ticket_from_email(db, rec, user, category, files=files)
        _save(db, rec)
        _send_after_commit(db, t, user)
    elif rec.score < STAFF_DROP_SCORE and verdict.kind != "problem":
        rec.status, rec.reason = "ignored", "from a portal user, but clearly not an IT problem"
        _save(db, rec)
    else:
        rec.status = "review"
        rec.reason = (STAFF_REVIEW_REASON if verdict.kind == "problem" or rec.score < TICKET_SCORE
                      else f"the two checks disagree (score {rec.score:.2f}, judge: {verdict.label.lower()})")[:200]
        _save(db, rec, files)
    return rec


# ------------------------------------------------------------------ the mailbox
def _decode(v: str | None) -> str:
    try:
        return str(make_header(decode_header(v or "")))
    except Exception:  # noqa: BLE001
        return v or ""


def _text_of(msg) -> str:
    plain, html = "", ""
    for part in msg.walk():
        if part.get_content_maintype() != "text" or part.get_filename():
            continue
        try:
            txt = part.get_payload(decode=True).decode(part.get_content_charset() or "utf-8", "replace")
        except Exception:  # noqa: BLE001
            continue
        if part.get_content_subtype() == "plain":
            plain += txt
        elif part.get_content_subtype() == "html":
            html += txt
    if plain.strip():
        return plain
    return unescape(re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(script|style).*?</\1>", " ", html)))


class MailboxAuthError(Exception):
    """The mail server refused the address / app password."""


def allowed_hosts() -> set[str]:
    return {h.strip().lower() for h in settings.inbound_allowed_hosts.split(",") if h.strip()}


def _connect(host: str, user: str, password: str) -> imaplib.IMAP4_SSL:
    """Opens an encrypted (IMAP over SSL, port 993) session. Only hosts on the allow-list are ever contacted."""
    if host.lower() not in allowed_hosts():
        raise ValueError("this mail server is not on the allowed list (INBOUND_ALLOWED_HOSTS)")
    box = imaplib.IMAP4_SSL(host, 993, timeout=30)
    try:
        box.login(user, password)
    except imaplib.IMAP4.error as e:
        try:
            box.logout()
        except Exception:  # noqa: BLE001
            pass
        raw = e.args[0] if e.args else ""
        raise MailboxAuthError((raw.decode("utf-8", "replace") if isinstance(raw, bytes) else str(raw))[:200]) from e
    return box


def check_login(host: str, user: str, password: str) -> None:
    """Raises when the address / app password / server do not work. Reads nothing."""
    box = _connect(host, user, password)
    try:
        box.logout()
    except Exception:  # noqa: BLE001
        pass


# ------------------------------------------------------------------ where each mailbox got to (mail stays UNREAD in Gmail)
# Every message in a mailbox has a number (IMAP UID) that only grows. The portal remembers the last number it handled per
# mailbox and next time asks only for newer ones. Mails are opened with BODY.PEEK and no flag is ever set, so they stay
# "unread" in Gmail for the people who use the mailbox.
def _mark_key(address: str) -> str:
    import hashlib

    return "imap_last:" + hashlib.sha1(address.strip().lower().encode(), usedforsecurity=False).hexdigest()[:24]


def _read_mark(address: str) -> tuple[int, int] | None:
    from app.models import AppSetting

    with SessionLocal() as db:
        row = db.scalar(select(AppSetting).where(AppSetting.key == _mark_key(address)))
    try:
        validity, last = (row.value or "").split(":")
        return int(validity), int(last)
    except (AttributeError, ValueError):
        return None


def _write_mark(address: str, validity: int, last: int) -> None:
    from app.models import AppSetting

    with SessionLocal() as db:
        row = db.scalar(select(AppSetting).where(AppSetting.key == _mark_key(address)))
        if row is None:
            row = AppSetting(key=_mark_key(address), value="")
            db.add(row)
        row.value = f"{validity}:{last}"
        db.commit()


def _uids(box, criteria: str) -> list[int]:
    _, data = box.uid("search", None, criteria)
    return sorted(int(x) for x in (data[0].split() if data and data[0] else []))


def poll_once(host: str, user: str, password: str, *, verify: bool = True, default_category: str | None = None) -> int:
    """Reads NEW mail (newer than the last one handled) and handles each one. Nothing is marked as read in the mailbox."""
    handled = 0
    box = _connect(host, user, password)
    try:
        box.select("INBOX", readonly=True)  # read-only: the server cannot change any flag, not even "seen"
        validity_raw = (box.response("UIDVALIDITY")[1] or [b"0"])[0]
        validity = int(validity_raw or 0)
        mark = _read_mark(user)
        first = not (mark and mark[0] == validity)
        every: list[int] = []
        if not first:
            todo = [u for u in _uids(box, f"UID {mark[1] + 1}:*") if u > mark[1]]
        else:
            # first run with this version (or the mailbox was rebuilt): only what is unread now; older mail was handled
            # earlier (the old version marked it read). From here on the number is remembered.
            todo = _uids(box, "UNSEEN")
            every = _uids(box, "ALL")
            if not todo:
                _write_mark(user, validity, every[-1] if every else 0)
        for uid in todo[: settings.inbound_max_per_poll]:
            _, parts = box.uid("fetch", str(uid), "(BODY.PEEK[])")
            raw = next((p[1] for p in parts or [] if isinstance(p, tuple) and len(p) > 1), None)
            if raw:
                msg = email_lib.message_from_bytes(raw)
                name, addr = parseaddr(_decode(msg.get("From")))
                mid = (msg.get("Message-ID") or f"{addr}-{msg.get('Date')}-{uid}").strip()
                with SessionLocal() as db:
                    process_email(db, message_id=mid, sender=addr, sender_name=name, subject=_decode(msg.get("Subject")),
                                  body=_text_of(msg), headers={k: str(v) for k, v in msg.items()},
                                  auth_results=[str(h) for h in (msg.get_all("Authentication-Results") or [])],
                                  verify=verify, mailbox=user, default_category=default_category, files=_files_of(msg))
                handled += 1
            _write_mark(user, validity, uid)  # after each mail, so a crash never handles one twice or skips one
        if first and every and len(todo) <= settings.inbound_max_per_poll:
            _write_mark(user, validity, every[-1])  # everything up to the newest mail is now handled
    finally:
        try:
            box.logout()
        except Exception:  # noqa: BLE001
            pass
    return handled


# status of every mailbox lives in memory (writing it to the database every 2 minutes would only add writes)
state: dict[str, dict] = {}
ENV_KEY = "env"
PAUSE_AFTER_AUTH_FAILURES = 3  # a wrong app password is retried a few times, then the mailbox is paused so Google does not lock the account


def configured() -> bool:
    return bool(settings.inbound_imap_user and settings.inbound_imap_password)


def _targets(db: Session) -> list[dict]:
    """Every mailbox to read: those added by an admin, plus the one in .env (unless it was also added in the portal)."""
    from app.models import Mailbox

    out = []
    for m in db.scalars(select(Mailbox).where(Mailbox.enabled.is_(True)).order_by(Mailbox.id)):
        pw = mail_secret_decrypt(m.password_enc)
        if pw:
            out.append({"key": str(m.id), "id": m.id, "host": m.host, "user": m.address, "password": pw,
                        "verify": m.verify_sender, "category": m.default_category})
    if configured() and not any(t["user"].lower() == settings.inbound_imap_user.lower() for t in out):
        out.append({"key": ENV_KEY, "id": None, "host": settings.inbound_imap_host, "user": settings.inbound_imap_user,
                    "password": settings.inbound_imap_password, "verify": settings.inbound_verify_sender, "category": None})
    return out


def mail_secret_decrypt(token: str | None) -> str | None:
    from app.services import secrets_box

    return secrets_box.decrypt(token, "mailbox-password")


def _run_one(t: dict) -> None:
    """Reads one mailbox; a failure here never affects the others."""
    st = state.setdefault(t["key"], {"last_poll": None, "last_error": None, "last_count": 0, "auth_fails": 0})
    try:
        st["last_count"] = poll_once(t["host"], t["user"], t["password"], verify=t["verify"], default_category=t["category"])
        st["last_poll"], st["last_error"], st["auth_fails"] = utcnow().isoformat(), None, 0
        if st["last_count"]:
            with SessionLocal() as db:
                service_log.add(db, "Email inbox", f"Read {st['last_count']} new email(s) from {t['user']}")
                db.commit()
    except MailboxAuthError as e:
        st["auth_fails"] += 1
        st["last_error"] = f"sign-in refused: {e}"[:200]
        log.warning("Mailbox %s: %s", t["user"], st["last_error"])
        if st["auth_fails"] >= PAUSE_AFTER_AUTH_FAILURES and t["id"]:
            from app.models import Mailbox

            with SessionLocal() as db:
                m = db.get(Mailbox, t["id"])
                if m:
                    m.enabled, m.last_error = False, "Paused: the app password was refused 3 times. Update it, then resume."
                    audit.log(db, None, "mailbox_paused", f"{m.address}: sign-in refused 3 times", who="email reader")
                    service_log.add(db, "Email inbox", f"Paused {m.address}: sign-in refused {st['auth_fails']} times", level="error")
                    db.commit()
        else:
            with SessionLocal() as db:
                service_log.add(db, "Email inbox", f"Sign-in refused for {t['user']}", level="warn", detail=st["last_error"])
                db.commit()
    except Exception as e:  # noqa: BLE001 - a network blip must not stop the loop
        st["last_error"] = f"{type(e).__name__}: {e}"[:200]
        log.warning("Mailbox %s failed: %s", t["user"], st["last_error"])
        with SessionLocal() as db:
            service_log.add(db, "Email inbox", f"Could not read {t['user']}", level="error", detail=st["last_error"])
            db.commit()


def poll_all() -> None:
    with SessionLocal() as db:
        targets = _targets(db)
    for t in targets[: settings.inbound_max_mailboxes + 1]:
        _run_one(t)


async def inbound_loop() -> None:
    """Background loop. Does nothing while the switch in Settings is OFF."""
    last_purge = None
    while True:
        await asyncio.sleep(max(30, settings.inbound_poll_seconds))
        try:
            with SessionLocal() as db:
                if last_purge is None or utcnow() - last_purge > timedelta(hours=6):
                    purge_old(db)
                    last_purge = utcnow()
                on = get_value(db, "email_to_ticket")
            if on:
                await asyncio.to_thread(poll_all)
        except Exception as e:  # noqa: BLE001
            log.warning("Mailbox loop error: %s", e)
