import logging
from datetime import timedelta, timezone

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.deps import get_current_user, require_admin
from app.models import RefreshToken, User, utcnow
from app.schemas import MessageOut, ProfileResult, ProfileUpdate, RefreshOut, TokenOut, UserOut
from app.services import audit, ratelimit, secrets_box
from app.services.departments import check_department
from app.services.device import client_ip
from app.services.usernames import check_new_username, suggest_username, username_taken, clean_username, is_valid_username, RULES
from app.security import (
    create_access_token, generate_refresh_token, hash_password,
    hash_refresh_token, new_family_id, verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["Auth"])
_DUMMY_HASH = hash_password("not-a-real-password")


@router.get("/username-check")
def username_check(name: str = "", username: str = "", db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Used by the admin's Create user form: a free username made from the name, and whether a typed one can be used."""
    out = {"suggestion": suggest_username(db, name or username)}
    if username.strip():
        u = username.strip().lower()
        out["valid"] = is_valid_username(u)
        out["available"] = out["valid"] and not username_taken(db, u)
        out["rules"] = RULES
    return out


@router.post("/login", response_model=TokenOut)
def login(request: Request, form: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    """
    `username` field = the person's username, or their email address when only one account uses that email
    (an email shared by several people cannot say which of them is signing in).
    """
    raw = form.username.strip()[:254]
    # Emails are stored lowercase; usernames are case-sensitive (stored as entered).
    ip = client_ip(request) or "unknown"
    rate_key = raw.lower()   # rate-limit key is always lowercase so capitalization doesn't bypass it
    wait = ratelimit.lock_remaining(ip, rate_key, db)
    if wait:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Too many wrong passwords. Try again in {max(1, wait // 60)} {'minute' if max(1, wait // 60) == 1 else 'minutes'}, or contact the IT admin to reset your password.",
            headers={"Retry-After": str(wait)},
        )
    if "@" in raw:
        who = raw.lower()   # emails always lowercase
        matches = db.scalars(select(User).where(User.email == who)).all()
        if len(matches) > 1:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "This email is shared by more than one account. Please sign in with your username.",
            )
        user = matches[0] if matches else None
    else:
        who = raw   # username: exact case
        # Fetch by case-folded match first (works on any DB collation), then enforce exact case
        # in Python so databases like SQLite that treat ASCII as case-insensitive still reject
        # "Ashutosh" when the stored username is "ashutosh".
        candidate = db.scalar(select(User).where(func.lower(User.username) == who.lower()))
        user = candidate if (candidate and candidate.username == who) else None
    # always do the slow password check so a wrong username takes as long as a wrong password
    ok = verify_password(form.password, user.password_hash if user else _DUMMY_HASH)
    if not user or not ok:
        ratelimit.record_failure(ip, rate_key, db)
        audit.log(db, None, "login_failed", f"username: {who}", ip, who="(not signed in)")
        db.commit()
        # Hint when the username exists in the DB but the capitalisation doesn't match exactly
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid username or password")
    ratelimit.clear_failures(ip, rate_key, db)
    if user.account_status != "approved":
        messages = {
            "pending": "Your account is waiting for admin approval",
            "rejected": "Your account request was rejected",
            "deactivated": "Your account has been deactivated",
        }
        raise HTTPException(status.HTTP_403_FORBIDDEN, messages.get(user.account_status, "Account not active"))
    audit.log(db, user, "login", "", ip)

    # Issue refresh token — store only its SHA-256 hash, never the plaintext
    raw_refresh = generate_refresh_token()
    rt = RefreshToken(
        token_hash=hash_refresh_token(raw_refresh),
        user_id=user.id,
        family_id=new_family_id(),
        expires_at=utcnow() + timedelta(days=settings.refresh_token_expire_days),
    )
    db.add(rt)
    db.commit()

    from fastapi.responses import JSONResponse
    out = TokenOut(
        access_token=create_access_token(user.id, user.role, user.token_version or 0),
        user=UserOut.model_validate(user),
    )
    json_response = JSONResponse(content=out.model_dump(mode='json'))
    json_response.set_cookie(
        key="refresh_token",
        value=raw_refresh,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.refresh_token_expire_days * 86400,
        path="/",
    )
    return json_response


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return user


def _set_refresh_cookie(response: Response, raw: str) -> None:
    response.set_cookie(
        key="refresh_token",
        value=raw,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.refresh_token_expire_days * 86400,
        path="/",
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(key="refresh_token", path="/")


@router.post("/refresh", response_model=RefreshOut)
def refresh(response: Response, refresh_token: str | None = Cookie(default=None), db: Session = Depends(get_db)):
    """
    Silent token rotation — called automatically by the frontend when the access token expires.
    Multi-tab safety: if the same refresh token arrives within the grace window after rotation,
    we return the already-issued successor token instead of treating it as a replay attack.
    """
    if not refresh_token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "No refresh token")

    incoming_hash = hash_refresh_token(refresh_token)
    # MySQL drops timezone info on read; use naive UTC throughout this function for consistent comparison
    now = utcnow().replace(tzinfo=None)

    rt = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == incoming_hash))

    if rt is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid refresh token")

    # Token already revoked
    if rt.revoked:
        # Check whether we are within the grace window (concurrent tab sent the old token just after rotation)
        if rt.rotating_until and now <= rt.rotating_until and rt.rotated_to_hash:
            # Return the already-rotated successor — idempotent, safe
            successor = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == rt.rotated_to_hash))
            if successor and not successor.revoked and successor.expires_at > now:
                # Re-issue access token; DO NOT rotate again (cookie is already set for the new token)
                user = db.get(User, rt.user_id)
                if not user or user.account_status != "approved":
                    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account not active")
                return RefreshOut(access_token=create_access_token(user.id, user.role, user.token_version or 0))
        # Outside grace window or no successor: possible theft → revoke the entire family
        db.query(RefreshToken).filter(
            RefreshToken.family_id == rt.family_id,
            RefreshToken.revoked == False,  # noqa: E712
        ).update({"revoked": True, "revoked_at": now})
        db.commit()
        _clear_refresh_cookie(response)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired. Please sign in again.")

    # Token expired
    if rt.expires_at <= now:
        rt.revoked = True
        rt.revoked_at = now
        db.commit()
        _clear_refresh_cookie(response)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Refresh token expired. Please sign in again.")

    user = db.get(User, rt.user_id)
    if not user or user.account_status != "approved":
        rt.revoked = True
        rt.revoked_at = now
        db.commit()
        _clear_refresh_cookie(response)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account not active")

    # Rotate: soft-revoke old token with a grace window, issue a new one
    raw_new = generate_refresh_token()
    new_hash = hash_refresh_token(raw_new)
    new_rt = RefreshToken(
        token_hash=new_hash,
        user_id=user.id,
        family_id=rt.family_id,                                                   # keep same family
        expires_at=now + timedelta(days=settings.refresh_token_expire_days),
    )
    db.add(new_rt)

    # Soft-revoke old token with grace window so concurrent tabs succeed
    rt.revoked = True
    rt.revoked_at = now
    rt.rotating_until = now + timedelta(seconds=settings.refresh_grace_seconds)
    rt.rotated_to_hash = new_hash
    db.commit()

    _set_refresh_cookie(response, raw_new)
    return RefreshOut(access_token=create_access_token(user.id, user.role, user.token_version or 0))


@router.post("/logout")
def logout(response: Response, refresh_token: str | None = Cookie(default=None), db: Session = Depends(get_db)):
    """Revoke the refresh token in the DB and clear the cookie — stolen tokens stop working immediately."""
    if refresh_token:
        incoming_hash = hash_refresh_token(refresh_token)
        rt = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == incoming_hash))
        if rt and not rt.revoked:
            rt.revoked = True
            rt.revoked_at = utcnow().replace(tzinfo=None)
            db.commit()
    _clear_refresh_cookie(response)
    return {"message": "Logged out"}


@router.patch("/me", response_model=ProfileResult)
def update_profile(data: ProfileUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Remote-tool ID and password save immediately.
    Name is saved at once. Email and department can only be changed by an admin (an admin may change their own).
    Role, status and sub-types can never be changed here.
    """
    new_token = None
    if data.remote_id is not None:
        user.remote_id = data.remote_id.strip() or None
    if data.remote_password is not None:
        user.remote_password_enc = secrets_box.encrypt(data.remote_password) if data.remote_password.strip() else None
        logging.getLogger("helpdesk").info("Remote-tool password %s for %s", "saved" if user.remote_password_enc else "REMOVED", user.username)
    if data.new_password:
        if not data.current_password or not verify_password(data.current_password, user.password_hash):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect")
        user.password_hash = hash_password(data.new_password)
        user.token_version = (user.token_version or 0) + 1  # every other sign-in of this account stops working
        audit.log(db, user, "password_changed", "own password")
        new_token = create_access_token(user.id, user.role, user.token_version)

    wanted = {
        "name": data.name.strip() if data.name is not None else None,
        "email": data.email.lower() if data.email is not None else None,
        "department": data.department.strip() if data.department is not None else None,
    }
    if wanted["department"] is not None and wanted["department"].lower() != user.department.lower():
        wanted["department"] = check_department(db, wanted["department"], already_held=user.department)
    elif wanted["department"] is not None:
        wanted["department"] = user.department  # same department, nothing to change
    changes = {k: v for k, v in wanted.items() if v is not None and v != getattr(user, k)}
    if user.role != "admin" and ("email" in changes or "department" in changes):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You cannot change your email or department. Please contact the admin.")

    message = "Saved."
    if changes:
        for k, v in changes.items():
            setattr(user, k, v)
        message = "Saved. Your details were updated."
    db.commit()
    db.refresh(user)
    if data.remote_password is not None or data.remote_id is not None:
        from app.services import remote_store
        try:
            remote_store.save(user)
        except remote_store.NotStored:
            raise HTTPException(503, "Could not save remote credentials. Please try again.")
    return ProfileResult(user=user, message=message, access_token=new_token)
