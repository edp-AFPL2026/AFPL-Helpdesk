from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_asset_creator, require_asset_manager
from app.models import AssetBrandOption, User
from app.schemas import ASSET_BRAND_CATEGORIES, AssetBrandOptionIn, AssetBrandOptionOut, AssetBrandOptionUpdate

router = APIRouter(prefix="/api/asset-brands", tags=["Asset Brand Master"])

# Default brands seeded on first GET if the table is empty for that category
_SEED_IT = [
    # Desktop / Laptop / Server
    "Acer", "Apple", "Asus", "Dell", "HP", "HCL", "Lenovo",
    "Microsoft", "Samsung", "Sony", "Toshiba",
    # Phone / Tablet
    "Google", "Motorola", "Nokia", "OnePlus", "Oppo",
    "Realme", "Vivo", "Xiaomi", "Nothing", "iQOO",
    "Poco", "Huawei", "LG", "BlackBerry",
]
_SEED_NON_IT = [
    "ABB", "Bosch", "Fanuc", "Havells", "Mitsubishi",
    "Panasonic", "Siemens", "Tata", "Voltas",
]


def _seed_if_empty(db: Session) -> None:
    """Upsert seed brands — adds any missing entries, never touches existing ones."""
    for cat, brands in (("it", _SEED_IT), ("non_it", _SEED_NON_IT)):
        existing_lower = {
            r.lower()
            for r in db.scalars(
                select(AssetBrandOption.value).where(AssetBrandOption.asset_category == cat)
            ).all()
        }
        new_rows = [
            AssetBrandOption(asset_category=cat, value=v)
            for v in brands
            if v.lower() not in existing_lower
        ]
        if new_rows:
            db.add_all(new_rows)
    db.commit()


def _out(o: AssetBrandOption) -> AssetBrandOptionOut:
    return AssetBrandOptionOut(id=o.id, asset_category=o.asset_category, value=o.value, is_active=o.is_active)


@router.get("", response_model=list[AssetBrandOptionOut])
def list_brands(
    asset_category: str | None = None,
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_creator),
):
    _seed_if_empty(db)
    stmt = select(AssetBrandOption)
    if asset_category:
        if asset_category not in ASSET_BRAND_CATEGORIES:
            raise HTTPException(400, f"asset_category must be one of {', '.join(ASSET_BRAND_CATEGORIES)}")
        stmt = stmt.where(AssetBrandOption.asset_category == asset_category)
    if not include_inactive:
        stmt = stmt.where(AssetBrandOption.is_active.is_(True))
    rows = db.scalars(stmt.order_by(AssetBrandOption.asset_category, AssetBrandOption.value)).all()
    return [_out(o) for o in rows]


@router.post("", response_model=AssetBrandOptionOut, status_code=201)
def create_brand(data: AssetBrandOptionIn, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    value = " ".join(data.value.split())
    existing = db.scalar(
        select(AssetBrandOption).where(
            AssetBrandOption.asset_category == data.asset_category,
            func.lower(AssetBrandOption.value) == value.lower(),
        )
    )
    if existing:
        if existing.is_active:
            raise HTTPException(409, f"'{existing.value}' already exists")
        existing.is_active = True
        db.commit()
        return _out(existing)
    o = AssetBrandOption(asset_category=data.asset_category, value=value)
    db.add(o)
    db.commit()
    return _out(o)


@router.patch("/{brand_id}", response_model=AssetBrandOptionOut)
def update_brand(brand_id: int, data: AssetBrandOptionUpdate, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    o = db.get(AssetBrandOption, brand_id)
    if not o:
        raise HTTPException(404, "Brand not found")
    if data.value is not None:
        value = " ".join(data.value.split())
        clash = db.scalar(
            select(AssetBrandOption).where(
                AssetBrandOption.asset_category == o.asset_category,
                func.lower(AssetBrandOption.value) == value.lower(),
                AssetBrandOption.id != o.id,
            )
        )
        if clash:
            raise HTTPException(409, f"'{clash.value}' already exists")
        o.value = value
    if data.is_active is not None:
        o.is_active = data.is_active
    db.commit()
    return _out(o)


@router.delete("/{brand_id}", status_code=204)
def delete_brand(brand_id: int, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    o = db.get(AssetBrandOption, brand_id)
    if not o:
        raise HTTPException(404, "Brand not found")
    db.delete(o)
    db.commit()
