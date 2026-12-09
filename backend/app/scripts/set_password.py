"""
Sets a new password for one account.

    python -m app.scripts.set_password admin "NewPassw0rd!"

Stop the app first, run this, then start the app again (the running app keeps its own copy until it restarts).
The first argument is the username (or the email, when only one account uses it).
"""
import sys

from sqlalchemy import select

from app import models  # noqa: F401
from app.database import Base, SessionLocal, engine
from app.models import User
from app.security import hash_password


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit('Usage: python -m app.scripts.set_password <username> "<new password>"')
    who, password = sys.argv[1].strip().lower(), sys.argv[2]
    if not 8 <= len(password) <= 72:
        sys.exit("The password must be 8 to 72 characters.")
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        col = User.email if "@" in who else User.username
        users = db.scalars(select(User).where(col == who)).all()
        if len(users) != 1:
            sys.exit(f"Found {len(users)} accounts for '{who}'. Use the username.")
        users[0].password_hash = hash_password(password)
        users[0].account_status = "approved" if users[0].role == "admin" else users[0].account_status
        db.commit()
    print(f"Password changed for {users[0].username}. Start the app and sign in.")


if __name__ == "__main__":
    main()
