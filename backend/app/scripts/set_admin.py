"""
Create the admin, or change an existing admin's name / email / password, directly in the database.

    python -m app.scripts.set_admin

It asks for the name, username, email and password (the password is not shown while typing).
Or give everything on one line:

    python -m app.scripts.set_admin --name "Ashutosh" --username admin --email admin@aakarfoundry.com --password "NewPassw0rd!"

Stop the app first, run this, start the app again.
If an admin with that username already exists it is updated; otherwise a new admin is created.
"""
import argparse
import getpass
import sys

from sqlalchemy import select

from app import models  # noqa: F401
from app.database import Base, SessionLocal, engine
from app.models import User
from app.security import hash_password


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--name")
    p.add_argument("--username")
    p.add_argument("--email")
    p.add_argument("--password")
    a = p.parse_args()

    name = a.name or input("Admin name: ").strip()
    username = (a.username or input("Username [admin]: ").strip() or "admin").lower()
    email = (a.email or input("Email: ").strip()).lower()
    password = a.password or getpass.getpass("New password (hidden): ")
    if not name or "@" not in email:
        sys.exit("Please give a name and a valid email.")
    if not 8 <= len(password) <= 72:
        sys.exit("The password must be 8 to 72 characters.")
    if not a.password and getpass.getpass("Type the password again: ") != password:
        sys.exit("The two passwords are not the same. Nothing was changed.")

    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        admin = db.scalar(select(User).where(User.username == username))
        if admin and admin.role != "admin":
            sys.exit(f"'{username}' is a normal account, not an admin. Choose another username.")
        created = admin is None
        if created:
            admin = User(username=username, role="admin", department="IT", account_status="approved", name=name, email=email, password_hash="")
            db.add(admin)
        admin.name, admin.email = name, email
        admin.password_hash = hash_password(password)
        admin.account_status = "approved"
        db.commit()
    print(f"Admin {'created' if created else 'updated'}: username '{username}', email {email}.")
    print("Start the app and sign in with that username (or the email) and the new password.")


if __name__ == "__main__":
    main()
