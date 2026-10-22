from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user
from app.models import ProfileChangeRequest, User, utcnow
from app.schemas import MessageOut, ProfileRequestOut, ProfileResult, ProfileUpdate, SignupIn, TokenOut, UserOut
from app.security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["Auth"])


@router.post("/signup", response_model=MessageOut, status_code=201)
def signup(data: SignupIn, db: Session = Depends(get_db)):
    """New accounts are created as *pending* and cannot log in until an admin approves them."""
    email = data.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
    db.add(
        User(
            name=data.name.strip(),
            email=email,
            department=data.department.strip(),
            password_hash=hash_password(data.password),
            role="user",
            account_status="pending",
        )
    )
    db.commit()
    return {"message": "Registered. Please wait for admin approval."}


@router.post("/login", response_model=TokenOut)
def login(form: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    """`username` field = email address."""
    user = db.scalar(select(User).where(User.email == form.username.lower()))
    if not user or not verify_password(form.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid email or password")
    if user.account_status != "approved":
        messages = {
            "pending": "Your account is waiting for admin approval",
            "rejected": "Your account request was rejected",
            "deactivated": "Your account has been deactivated",
        }
        raise HTTPException(status.HTTP_403_FORBIDDEN, messages.get(user.account_status, "Account not active"))
    return {"access_token": create_access_token(user.id, user.role), "user": user}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return user


def _pending(db: Session, user_id: int) -> ProfileChangeRequest | None:
    return db.scalar(
        select(ProfileChangeRequest).where(ProfileChangeRequest.user_id == user_id, ProfileChangeRequest.status == "pending")
    )


def request_out(r: ProfileChangeRequest) -> ProfileRequestOut:
    return ProfileRequestOut(
        id=r.id, user_id=r.user_id, user_name=r.user.name, user_email=r.user.email,
        old_name=r.old_name, old_email=r.old_email, old_department=r.old_department,
        name=r.name, email=r.email, department=r.department, status=r.status,
        admin_remarks=r.admin_remarks, created_at=r.created_at, decided_at=r.decided_at,
    )


@router.patch("/me", response_model=ProfileResult)
def update_profile(data: ProfileUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """
    Remote-tool ID and password save immediately.
    Name, email and department go to an admin for approval (an admin's own changes apply at once).
    Role, status and sub-types can never be changed here.
    """
    if data.remote_id is not None:
        user.remote_id = data.remote_id.strip() or None
    if data.new_password:
        if not data.current_password or not verify_password(data.current_password, user.password_hash):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect")
        user.password_hash = hash_password(data.new_password)

    wanted = {
        "name": data.name.strip() if data.name is not None else None,
        "email": data.email.lower() if data.email is not None else None,
        "department": data.department.strip() if data.department is not None else None,
    }
    changes = {k: v for k, v in wanted.items() if v is not None and v != getattr(user, k)}

    if "email" in changes:
        taken = db.scalar(select(User).where(User.email == changes["email"], User.id != user.id))
        if taken:
            raise HTTPException(status.HTTP_409_CONFLICT, "Another account already uses this email")

    message = "Saved."
    req = None
    if changes and user.role == "admin":
        for k, v in changes.items():
            setattr(user, k, v)
        message = "Saved. Your details were updated."
    elif changes:
        req = _pending(db, user.id)
        if req is None:
            req = ProfileChangeRequest(
                user_id=user.id, old_name=user.name, old_email=user.email, old_department=user.department
            )
            db.add(req)
        # a new submission replaces the earlier waiting one
        req.old_name, req.old_email, req.old_department = user.name, user.email, user.department
        req.name, req.email, req.department = (changes.get(k) for k in ("name", "email", "department"))
        req.created_at = utcnow()
        message = "Sent to the admin for approval. Your details change once it is approved."
    db.commit()
    db.refresh(user)
    if req:
        db.refresh(req)
    return ProfileResult(user=user, request=request_out(req) if req else None, message=message)


@router.get("/me/change-request", response_model=ProfileRequestOut | None)
def my_change_request(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The waiting request, or else the most recent one the admin rejected (so the reason can be shown)."""
    req = _pending(db, user.id)
    if req is None:
        last = db.scalar(
            select(ProfileChangeRequest).where(ProfileChangeRequest.user_id == user.id)
            .order_by(ProfileChangeRequest.id.desc()).limit(1)
        )
        req = last if last and last.status == "rejected" else None
    return request_out(req) if req else None


@router.delete("/me/change-request", response_model=MessageOut)
def withdraw_change_request(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    req = _pending(db, user.id)
    if not req:
        raise HTTPException(404, "You have no change waiting for approval")
    req.status = "withdrawn"
    db.commit()
    return {"message": "Request withdrawn."}
