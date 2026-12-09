from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin
from app.models import Department, Ticket, User
from app.schemas import DepartmentIn, DepartmentOut, DepartmentUpdate
from app.services.departments import user_counts

router = APIRouter(prefix="/api/departments", tags=["Departments"])


def _taken(db: Session, name: str, exclude_id: int | None = None) -> Department | None:
    stmt = select(Department).where(func.lower(Department.name) == name.lower())
    if exclude_id:
        stmt = stmt.where(Department.id != exclude_id)
    return db.scalar(stmt)


@router.get("", response_model=list[DepartmentOut])
def list_departments(db: Session = Depends(get_db)):
    """Enabled departments. Public on purpose: the sign-up form needs it before anyone has an account."""
    rows = db.scalars(select(Department).where(Department.is_active.is_(True)).order_by(Department.name)).all()
    return [DepartmentOut(id=d.id, name=d.name, is_active=True) for d in rows]


@router.get("/manage", response_model=list[DepartmentOut])
def manage_departments(db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Admin: every department, including disabled ones, with the number of people in each."""
    counts = user_counts(db)
    rows = db.scalars(select(Department).order_by(Department.name)).all()
    return [DepartmentOut(id=d.id, name=d.name, is_active=d.is_active, user_count=counts.get(d.name, 0)) for d in rows]


@router.post("", response_model=DepartmentOut, status_code=201)
def create_department(data: DepartmentIn, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    name = " ".join(data.name.split())
    existing = _taken(db, name)
    if existing:
        raise HTTPException(409, f"'{existing.name}' already exists" + ("" if existing.is_active else " but is disabled. Enable it instead."))
    d = Department(name=name)
    db.add(d)
    db.commit()
    return DepartmentOut(id=d.id, name=d.name, is_active=True)


@router.patch("/{department_id}", response_model=DepartmentOut)
def update_department(department_id: int, data: DepartmentUpdate, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Rename (people and tickets follow the new name) or disable / enable."""
    d = db.get(Department, department_id)
    if not d:
        raise HTTPException(404, "Department not found")
    if data.name is not None:
        new = " ".join(data.name.split())
        if _taken(db, new, exclude_id=d.id):
            raise HTTPException(409, f"'{new}' already exists")
        if new != d.name:
            db.execute(update(User).where(User.department == d.name).values(department=new))
            db.execute(update(Ticket).where(Ticket.department == d.name).values(department=new))
            d.name = new
    if data.is_active is not None:
        d.is_active = data.is_active
    db.commit()
    return DepartmentOut(id=d.id, name=d.name, is_active=d.is_active, user_count=user_counts(db).get(d.name, 0))
