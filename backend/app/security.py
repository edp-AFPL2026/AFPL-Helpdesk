import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt

from app.config import settings

ALGORITHM = "HS256"


def hash_password(password: str) -> str:
    # bcrypt only uses the first 72 bytes; schemas cap password length at 72 chars
    return bcrypt.hashpw(password.encode("utf-8")[:72], bcrypt.gensalt(rounds=12)).decode()


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8")[:72], hashed.encode())
    except ValueError:
        return False


def create_access_token(user_id: int, role: str, version: int = 0) -> str:
    exp = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expire_minutes)
    return jwt.encode({"sub": str(user_id), "role": role, "tv": version or 0, "exp": exp}, settings.jwt_secret, algorithm=ALGORITHM)


def decode_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, settings.jwt_secret, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None


# ── Refresh token helpers ────────────────────────────────────────────────────

def generate_refresh_token() -> str:
    """32 cryptographically random bytes → 64-char hex string stored in an HttpOnly cookie."""
    return secrets.token_hex(32)


def hash_refresh_token(raw: str) -> str:
    """SHA-256 of the raw token — only the hash is stored in the DB (never the plaintext)."""
    return hashlib.sha256(raw.encode()).hexdigest()


def new_family_id() -> str:
    return str(uuid.uuid4())
