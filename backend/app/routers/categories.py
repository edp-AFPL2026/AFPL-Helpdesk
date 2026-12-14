from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, require_admin
from app.models import Category, Ticket, User, UserSubType
from app.schemas import ApprovalAction, CategoryIn, CategoryOut, CategoryUpdate
from app.services.categories import counts

router = APIRouter(prefix="/api/categories", tags=["Categories"])


def _out(c: Category, tickets: dict[str, int], support: dict[str, int]) -> CategoryOut:
    return CategoryOut(id=c.id, name=c.name, department=c.department, is_active=c.is_active,
                       requires_approval=bool(c.requires_approval),
                       default_resolution_days=c.default_resolution_days,
                       open_ticket_count=tickets.get(c.name, 0), support_count=support.get(c.name, 0))


def _name_taken(db: Session, name: str, exclude_id: int | None = None) -> Category | None:
    stmt = select(Category).where(func.lower(Category.name) == name.lower())
    if exclude_id:
        stmt = stmt.where(Category.id != exclude_id)
    return db.scalar(stmt)


@router.get("", response_model=list[CategoryOut])
def list_categories(include_inactive: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Enabled categories (for the ticket form). Admins can ask for the disabled ones too."""
    stmt = select(Category).order_by(Category.name)
    if not (include_inactive and user.role == "admin"):
        stmt = stmt.where(Category.is_active.is_(True))
    tickets, support = counts(db) if user.role == "admin" else ({}, {})
    return [_out(c, tickets, support) for c in db.scalars(stmt).all()]


@router.post("", response_model=CategoryOut, status_code=201)
def create_category(data: CategoryIn, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    name = " ".join(data.name.split())
    existing = _name_taken(db, name)
    if existing:
        raise HTTPException(409, f"'{existing.name}' already exists" + ("" if existing.is_active else " but is disabled. Enable it instead."))
    c = Category(name=name, department=data.department.strip(), default_resolution_days=data.default_resolution_days)
    db.add(c)
    db.commit()
    return _out(c, {}, {})


@router.patch("/{category_id}", response_model=CategoryOut)
def update_category(category_id: int, data: CategoryUpdate, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """
    Rename (existing tickets and support members follow the new name) or disable / enable.
    A disabled category is hidden from the ticket form and the support pickers; old tickets keep it.
    """
    c = db.get(Category, category_id)
    if not c:
        raise HTTPException(404, "Category not found")
    if data.name is not None:
        new = " ".join(data.name.split())
        if _name_taken(db, new, exclude_id=c.id):
            raise HTTPException(409, f"'{new}' already exists")
        if new != c.name:
            db.execute(update(Ticket).where(Ticket.category == c.name).values(category=new))
            db.execute(update(UserSubType).where(UserSubType.name == c.name).values(name=new))
            c.name = new
    if data.department is not None:
        c.department = data.department.strip()
    if data.is_active is not None:
        c.is_active = data.is_active
    if data.requires_approval is not None:
        c.requires_approval = data.requires_approval
    if data.default_resolution_days is not None:
        c.default_resolution_days = data.default_resolution_days
    db.commit()
    tickets, support = counts(db)
    return _out(c, tickets, support)


@router.delete("/{category_id}", status_code=204)
def delete_category(category_id: int, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Permanently delete a category. Blocked if any open tickets still use it."""
    c = db.get(Category, category_id)
    if not c:
        raise HTTPException(404, "Category not found")
    open_count = db.scalar(
        select(func.count()).select_from(Ticket)
        .where(Ticket.category == c.name, Ticket.status.notin_(["Closed", "Resolved"]))
    )
    if open_count:
        raise HTTPException(
            409,
            f'"{c.name}" has {open_count} open ticket{"s" if open_count > 1 else ""}. '
            "Close or reassign them before deleting this category."
        )
    db.execute(delete(UserSubType).where(UserSubType.name == c.name))
    db.delete(c)
    db.commit()
