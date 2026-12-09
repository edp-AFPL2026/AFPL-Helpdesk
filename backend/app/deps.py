from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User
from app.security import decode_token

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


def get_current_user(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)) -> User:
    unauthorized = HTTPException(
        status.HTTP_401_UNAUTHORIZED, "Invalid or expired token", headers={"WWW-Authenticate": "Bearer"}
    )
    payload = decode_token(token)
    if not payload:
        raise unauthorized
    user = db.get(User, int(payload["sub"]))
    # Role and status are always re-read from the DB, never trusted from the token
    if not user or user.account_status != "approved":
        raise unauthorized
    if int(payload.get("tv", 0)) != (user.token_version or 0):  # password changed / account changed since this sign-in
        raise unauthorized
    return user


def require_roles(*roles: str):
    def checker(user: User = Depends(get_current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to do this")
        return user

    return checker


def is_hall_staff(user: User) -> bool:
    return user.role == "admin" or bool(user.is_hall_manager)


def require_hall_manager(user: User = Depends(get_current_user)) -> User:
    """The admin, or the person the admin made hall manager."""
    if not is_hall_staff(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to do this")
    return user


def is_asset_staff(user: User) -> bool:
    return user.role == "admin" or bool(user.is_asset_manager)


def is_it_support(user: User) -> bool:
    """IT Department support member — can reset user passwords and assign assets."""
    return user.role == "support" and bool(user.department) and user.department.strip().lower() == "it"


def is_support_staff(user: User) -> bool:
    """True for a plain support member, or a HOD the admin has also made a support member."""
    return user.role == "support" or (user.role == "hod" and bool(user.is_support))


def require_asset_manager(user: User = Depends(get_current_user)) -> User:
    """The admin, or the person the admin made asset manager (Vendors / IT Assets / AMC - full access)."""
    if not is_asset_staff(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to do this")
    return user


def require_asset_writer(user: User = Depends(get_current_user)) -> User:
    """Admin, asset manager, HOD, or IT Department support member."""
    if not (is_asset_staff(user) or user.role == "hod" or is_it_support(user)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to do this")
    return user


require_admin = require_roles("admin")
require_hod = require_roles("hod")


def require_support_or_admin(user: User = Depends(get_current_user)) -> User:
    """A plain support member, a HOD also made a support member, or an admin."""
    if not (user.role == "admin" or is_support_staff(user)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to do this")
    return user


def can_create_assets(user: User) -> bool:
    return is_asset_staff(user) or bool(user.can_create_assets)

def can_create_amc(user: User) -> bool:
    return is_asset_staff(user) or bool(user.can_create_amc)

def can_create_license(user: User) -> bool:
    return is_asset_staff(user) or bool(user.can_create_license)

def can_create_vendor(user: User) -> bool:
    return is_asset_staff(user) or bool(user.can_create_vendor)

def require_asset_creator(user: User = Depends(get_current_user)) -> User:
    if not can_create_assets(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to create IT assets")
    return user

def require_amc_creator(user: User = Depends(get_current_user)) -> User:
    if not can_create_amc(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to create AMC contracts")
    return user

def require_license_creator(user: User = Depends(get_current_user)) -> User:
    if not can_create_license(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to create licenses")
    return user

def require_vendor_creator(user: User = Depends(get_current_user)) -> User:
    if not can_create_vendor(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to create vendors")
    return user

def require_vendor_read(user: User = Depends(get_current_user)) -> User:
    """Asset manager OR someone with can_create_vendor — they need to list/view vendors to avoid duplicates
    and to land on the detail page after creating one."""
    if not can_create_vendor(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to view vendors")
    return user


def require_asset_read_access(user: User = Depends(get_current_user)) -> User:
    # Someone who can only create AMC contracts still needs to browse the asset list to pick which
    # assets a contract covers, and someone who can only create assets needs it to avoid duplicates.
    if not (is_asset_staff(user) or user.can_create_assets or user.can_create_amc):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to view IT asset inventory")
    return user

def require_amc_read_access(user: User = Depends(get_current_user)) -> User:
    if not (is_asset_staff(user) or user.can_create_amc):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to view AMC contracts")
    return user

def require_asset_reference_read(user: User = Depends(get_current_user)) -> User:
    if not (is_asset_staff(user) or user.can_create_assets or user.can_create_amc):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have permission to view asset reference data")
    return user
