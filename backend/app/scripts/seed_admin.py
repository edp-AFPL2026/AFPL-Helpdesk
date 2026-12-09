"""
Create the first admin. Admin accounts are never created through the API.

    python -m app.scripts.seed_admin

Reads ADMIN_NAME / ADMIN_EMAIL / ADMIN_PASSWORD from .env. Safe to run again (skips if the email exists).
"""
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import models  # noqa: F401
from app.config import settings
from app.database import Base, SessionLocal, engine
from app.models import User
from app.security import hash_password
from app.services.usernames import suggest_username


def create_admin(db: Session, name: str, email: str, password: str) -> tuple[User, bool]:
    email = email.lower()
    existing = db.scalar(select(User).where(User.email == email))
    if existing:
        return existing, False
    admin = User(
        name=name, username=suggest_username(db, "admin"), email=email, department="IT", password_hash=hash_password(password),
        role="admin", account_status="approved",
    )
    db.add(admin)
    db.commit()
    return admin, True


if __name__ == "__main__":
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as session:
        user, created = create_admin(session, settings.admin_name, settings.admin_email, settings.admin_password)
    if created:
        print(f"Admin created: {user.email}  (change the password after first login!)")
    else:
        print(f"Admin already exists: {user.email}")
