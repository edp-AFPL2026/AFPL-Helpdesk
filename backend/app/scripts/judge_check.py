"""
Self-check of the email judge ON THIS PC, with the real offline model.

    cd D:\\Ashutosh\\IT\\aakar-helpdesk\\backend
    .venv\\Scripts\\python -m app.scripts.judge_check

Prints, for ~25 typical mails, what the judge thinks, whether it is sure, and whether that matches the expected kind.
Add your own lines to SAMPLES to try real mails. Nothing is changed in the database.
"""
from app.services import mail_classifier
from app.services.mail_judge import LABELS, judge

SAMPLES = [
    ("problem", "Printer", "The printer in stores is not printing, please check"),
    ("problem", "SAP", "SAP shows an error when I post the invoice"),
    ("problem", "Laptop", "My laptop is very slow and hangs"),
    ("problem", "Password", "I forgot my password and cannot sign in"),
    ("problem", "Wifi", "Wifi is not connecting in the conference room"),
    ("problem", "Software", "Please install AutoCAD on my computer"),
    ("follow_up", "Update", "AF-1013 Login issue. Still waiting, please update."),
    ("follow_up", "Any update?", "Any update on my wifi problem?"),
    ("follow_up", "Again", "The same error has come back again today"),
    ("follow_up", "Reminder", "Reminder: my issue is not solved yet, nobody contacted me"),
    ("solved", "ISSUE", "Thanks, it's working now. Issue resolved."),
    ("solved", "Thanks", "Problem sorted, you can close the ticket"),
    ("solved", "Re: printer", "Printer is working again, thanks for the help"),
    ("notification", "AWS Budget Notification", "Dear AWS Customer, You requested that we alert you when the forecasted cost exceeds $5.00"),
    ("notification", "Your order has shipped", "Your order #4411 has been shipped and will arrive on Monday"),
    ("notification", "Verification code", "Your one time password is 482910. Do not share it."),
    ("notification", "Automatic reply", "I am out of the office until Monday with limited access to email"),
    ("marketing", "50% off", "Get 50% off on all laptops this week only. Buy now!"),
    ("marketing", "Webinar", "Join our free webinar on cloud security next Thursday"),
    ("marketing", "Partnership", "We are a leading IT company and would like to work with you"),
    ("other", "Meeting", "Meeting tomorrow at 11 in the MD cabin"),
    ("other", "Leave", "I will be on leave on Friday for a family function"),
    ("other", "Report", "Please find the monthly production report attached"),
    ("other", "Birthday", "Happy birthday Ravi, have a great year ahead"),
    ("other", "PO approval", "Please approve the purchase order for raw material"),
]


def main() -> None:
    print(f"Engine: {mail_classifier.engine_name()}\n")
    right = sure_right = sure = 0
    for want, subject, body in SAMPLES:
        v = judge(subject, body)
        ok = v.kind == want
        right += ok
        sure += v.sure
        sure_right += ok and v.sure
        mark = "OK " if ok else "XX "
        print(f"{mark} expected {LABELS[want]:16} judge {v.label:28} margin {v.margin:.3f}   {subject}: {body[:50]}")
    n = len(SAMPLES)
    print(f"\nCorrect: {right}/{n}.  Sure: {sure}/{n}, of which correct: {sure_right}.")
    print("A wrong answer that is 'not sure' is harmless: such mails wait under Needs review instead of being acted on.")


if __name__ == "__main__":
    main()
