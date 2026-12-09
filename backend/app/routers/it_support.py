"""
Endpoints exclusively for IT Department support members.
IT support can: list all users (to find who needs help) and reset passwords for regular users.
"""
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, is_it_support
from app.models import User, utcnow
from app.schemas import MessageOut, PasswordReset, UserOut
from app.security import hash_password
from app.services import audit, email as mail
from app.services.notifications import notify

router = APIRouter(prefix="/api/it-support", tags=["IT Support"])


def _require_it_support(user: User = Depends(get_current_user)) -> User:
    if user.role == "admin":
        return user
    if not is_it_support(user):
        raise HTTPException(403, "Only IT Department support members can do this")
    return user


@router.get("/users", response_model=list[UserOut])
def list_users(
    q: str | None = Query(None),
    department: str | None = Query(None),
    status: str | None = Query(None),
    role: str | None = Query(None),
    limit: int = Query(100, le=500),
    offset: int = 0,
    db: Session = Depends(get_db),
    _: User = Depends(_require_it_support),
):
    """List all non-admin users — IT support uses this to find who needs a password reset."""
    stmt = (
        select(User)
        .where(User.role != "admin")
        .order_by(User.name)
    )
    if q:
        stmt = stmt.where(
            func.lower(User.name).contains(q.lower()) |
            func.lower(User.username).contains(q.lower()) |
            func.lower(User.email).contains(q.lower()) |
            func.lower(User.department).contains(q.lower())
        )
    if department:
        stmt = stmt.where(func.lower(User.department) == department.strip().lower())
    if status:
        stmt = stmt.where(User.account_status == status)
    if role:
        stmt = stmt.where(User.role == role)
    stmt = stmt.offset(offset).limit(limit)
    return list(db.scalars(stmt).all())


@router.get("/users/{user_id}", response_model=UserOut)
def get_user(
    user_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(_require_it_support),
):
    """Get a single non-admin user — used by IT support on the user detail page."""
    target = db.get(User, user_id)
    if not target or target.role == "admin":
        raise HTTPException(404, "User not found")
    return target


@router.patch("/users/{user_id}/password", response_model=MessageOut)
def reset_password(
    user_id: int,
    data: PasswordReset,
    bg: BackgroundTasks,
    db: Session = Depends(get_db),
    actor: User = Depends(_require_it_support),
):
    """IT support can reset passwords for regular users (not for other support/admin accounts)."""
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(404, "User not found")
    if target.role == "admin":
        raise HTTPException(403, "Admin passwords cannot be reset through the app")
    if actor.role != "admin" and target.role != "user":
        raise HTTPException(403, "IT support can only reset passwords for regular user accounts")
    if len(set(data.new_password)) < 3 or data.new_password.strip() != data.new_password:
        raise HTTPException(400, "Choose a stronger password without leading/trailing spaces")
    target.password_hash = hash_password(data.new_password)
    target.token_version = (target.token_version or 0) + 1
    audit.log(db, actor, "password_reset", f"{target.name} ({target.username})")
    notify(db, target.id, "Your password was reset", "Sign in with the new password and change it under Profile.", "/profile")
    db.commit()
    bg.add_task(mail.notify_password_reset, target.email, target.name)
    return {"message": f"{target.name}'s password was changed."}
