"""
Encrypts a small secret (a person's saved remote-tool password) before it is stored.

The password has to be readable again (support needs it to connect), so it cannot be hashed. It is encrypted with a key
that lives only in .env (REMOTE_SECRET_KEY, or derived from JWT_SECRET when that is not set). Anyone who can read the
database but not .env sees only scrambled text. Changing the key makes saved passwords unreadable: people just enter
them again.
"""
import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.config import settings


def _fernet(purpose: str = "remote-password") -> Fernet:
    # each kind of secret gets its own derived key, so one kind can never be decrypted as another
    seed = (settings.remote_secret_key or settings.jwt_secret).encode()
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(purpose.encode() + b"|" + seed).digest()))


def encrypt(text: str, purpose: str = "remote-password") -> str:
    return _fernet(purpose).encrypt(text.encode()).decode()


def decrypt(token: str | None, purpose: str = "remote-password") -> str | None:
    if not token:
        return None
    try:
        return _fernet(purpose).decrypt(token.encode()).decode()
    except InvalidToken:
        return None
