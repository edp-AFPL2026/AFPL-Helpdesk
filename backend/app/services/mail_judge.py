"""
The "judge": a second, independent opinion on what a mail IS — using the same offline MiniLM model (nothing new to download).

The first check (mail_classifier.score) only asks "is this about an IT problem?". That compares TOPICS, so "it's working now,
thanks" looks like "it's not working". The judge instead compares the mail with labelled examples of SIX kinds of mail and picks
the closest kind, with a margin:

    problem       someone reports a new IT problem or request
    follow_up     "still waiting", "any update?", "same problem again" about something already reported
    solved        "thanks, it works now", "you can close it"
    notification  automatic mail: invoices, budgets, orders, codes, delivery reports
    marketing     sales, newsletters, offers, social media
    other         normal office mail that is not for IT (meetings, leave, reports, greetings)

A ticket is only created when BOTH agree (problem score high AND judge says "problem" clearly). When they disagree, or the judge
is not sure, a person decides (Needs review). Nothing leaves this computer.
"""
from dataclasses import dataclass, field

from app.services import mail_classifier

LABELS = {
    "problem": "New IT problem",
    "follow_up": "Follow-up",
    "solved": "Solved / thanks",
    "notification": "Notification",
    "marketing": "Marketing",
    "other": "Not for IT",
}

EXAMPLES = {
    "problem": [
        "my computer is not starting", "SAP is not working, it shows an error", "I cannot log in to my account",
        "the printer is not printing", "internet is very slow in our department", "wifi is not connecting on my laptop",
        "outlook is not opening", "I am not receiving emails", "please install software on my pc", "my laptop screen is blank",
        "need access to the shared folder", "VPN is not connecting from home", "the application crashes when I open it",
        "keyboard and mouse are not working", "please reset my password", "projector in the conference room is not working",
        "excel file shows an error and will not open", "new joiner needs a system account and email id",
    ],
    "follow_up": [
        "still waiting, please update", "any update on my ticket?", "it is still not working, please check again",
        "reminder: my issue is not solved yet", "the same problem has come back again", "please look into my complaint, no reply yet",
        "when will my issue be fixed?", "following up on my earlier request", "it worked for a day but now the error is back",
        "nobody has contacted me about my problem yet",
    ],
    "solved": [
        "thanks, it is working now, issue resolved", "thank you, the problem is solved", "it works fine now, you can close the ticket",
        "the printer is working again, thanks for your help", "issue fixed, thank you", "all good now, no more issues",
        "thanks for the quick support", "problem sorted, please close it", "got it working, thanks",
    ],
    "notification": [
        "budget notification: your forecasted cost exceeds the budget amount", "your invoice for this month is available",
        "payment received, thank you for your order", "your order has been shipped", "your verification code is 123456",
        "dear customer, please find your account statement attached", "this is an automated message, please do not reply",
        "delivery status notification: the message could not be delivered", "your subscription will renew next month",
        "security alert: new sign-in to your account", "automatic reply: I am out of the office until Monday",
        "mail delivery failed: error 550, mailbox full", "delivery status notification (failure)",
        "undeliverable: your message could not be delivered", "returned mail: see transcript for details",
        "read receipt: your message was read", "scheduled maintenance notice: the service will be down tonight",
        "your trial period is ending soon", "login alert: new sign-in from an unrecognised device",
        "your password will expire in 5 days", "backup completed successfully", "system notification: disk usage report",
        "your request #4521 has been received, we will respond shortly", "thank you for contacting support, ticket created automatically",
        "your package is out for delivery today", "calendar invitation: weekly team sync",
        "this mailbox is not monitored, for help visit our help center", "reminder: your appointment is tomorrow",
    ],
    "marketing": [
        "limited time offer, buy now and save", "book a free demo of our software", "we would like to partner with your company",
        "newsletter: top trends this month", "special discount on all products", "increase your sales with our marketing services",
        "invitation to our webinar", "ideas picked for you, see what is trending", "you have new followers and messages waiting",
        "our company provides IT services, contact us for a quotation", "you have a new connection request",
        "weekly digest: posts you might have missed", "new job recommendations for you", "upgrade to premium and unlock more features",
    ],
    "other": [
        "meeting tomorrow at 3 pm in the conference room", "please find the monthly report attached", "happy birthday, have a great year",
        "leave application for Friday", "lunch order for the team", "minutes of today's production meeting",
        "please approve the purchase order", "salary slip for October", "welcome to the team", "holiday list for next year",
        "vehicle booking for the factory visit", "quotation for raw material", "canteen menu for this week",
        "training session on Thursday, please confirm attendance", "performance review schedule for this quarter",
    ],
}

# how much closer the best kind must be than the second one before the judge is "sure" (similarities differ per engine)
MARGIN = {"MiniLM (offline model)": 0.035, "built-in word match": 0.03}
TOP = 3

_example_vecs: dict[str, list[list[float]]] = {}


@dataclass
class Verdict:
    kind: str
    margin: float
    sure: bool
    scores: dict = field(default_factory=dict)

    @property
    def label(self) -> str:
        return f"{LABELS[self.kind]}{'' if self.sure else ' (not sure)'}"


def _vectors() -> dict[str, list[list[float]]]:
    if not _example_vecs:
        for kind, examples in EXAMPLES.items():
            _example_vecs[kind] = [mail_classifier._vec(e) for e in examples]
    return _example_vecs


def judge(subject: str, body: str) -> Verdict:
    """What kind of mail is this, and is the judge sure?"""
    text = f"{subject or ''}. {(body or '')[:700]}"
    v = mail_classifier._vec(text)
    scores = {}
    for kind, vecs in _vectors().items():
        sims = sorted((mail_classifier._sim(v, e) for e in vecs), reverse=True)[:TOP]
        scores[kind] = sum(sims) / len(sims)
    ranked = sorted(scores, key=scores.get, reverse=True)
    best, second = ranked[0], ranked[1]
    margin = scores[best] - scores[second]
    need = MARGIN.get(mail_classifier.engine_name(), 0.035)
    return Verdict(best, round(margin, 4), margin >= need, {k: round(s, 4) for k, s in scores.items()})
