from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_asset_creator, require_asset_manager
from app.models import AssetSpecOption, User
from app.schemas import ASSET_SPEC_KINDS, AssetSpecOptionIn, AssetSpecOptionOut, AssetSpecOptionUpdate

router = APIRouter(prefix="/api/asset-specs", tags=["Asset Spec Master"])

# Default values seeded on first GET if the table is empty
_SEED: dict[str, list[str]] = {
    "os": [
        # Windows
        "Windows 11 Pro", "Windows 11 Home", "Windows 10 Pro", "Windows 10 Home",
        "Windows Server 2022", "Windows Server 2019", "Windows Server 2016",
        # Linux / General
        "Ubuntu 22.04 LTS", "Ubuntu 20.04 LTS", "Debian 12",
        "Red Hat Enterprise Linux 9", "CentOS 7",
        # Mac / Apple
        "macOS Sequoia 15", "macOS Sonoma 14", "macOS Ventura 13",
        "macOS Monterey 12", "macOS Big Sur 11",
        # iOS
        "iOS 18", "iOS 17", "iOS 16", "iOS 15", "iOS 14",
        # iPadOS
        "iPadOS 18", "iPadOS 17", "iPadOS 16", "iPadOS 15",
        # Android
        "Android 15", "Android 14", "Android 13", "Android 12", "Android 11",
    ],
    "processor": [
        # Intel — Windows / General
        "Intel Core i3-12100", "Intel Core i5-12400", "Intel Core i5-12600K",
        "Intel Core i7-12700", "Intel Core i7-13700K", "Intel Core i9-12900K",
        "Intel Core Ultra 5 125H", "Intel Core Ultra 7 155H", "Intel Core Ultra 9 185H",
        "Intel Xeon Silver 4214R", "Intel Xeon Gold 5218R",
        # AMD — Windows / General
        "AMD Ryzen 3 3200G", "AMD Ryzen 5 5600X", "AMD Ryzen 5 7600X",
        "AMD Ryzen 7 5800X", "AMD Ryzen 7 7700X", "AMD Ryzen 9 5900X",
        "AMD Ryzen AI 9 HX 370",
        # Apple Silicon — Mac
        "Apple M1", "Apple M2", "Apple M3", "Apple M4",
        "Apple M1 Pro", "Apple M2 Pro", "Apple M3 Pro", "Apple M4 Pro",
        "Apple M1 Max", "Apple M2 Max", "Apple M3 Max", "Apple M4 Max",
        "Apple M1 Ultra", "Apple M2 Ultra", "Apple M4 Ultra",
        # Apple mobile — Mac
        "Apple A13 Bionic", "Apple A14 Bionic", "Apple A15 Bionic",
        "Apple A16 Bionic", "Apple A17 Pro", "Apple A18", "Apple A18 Pro",
        # Android SoCs
        "Snapdragon 8 Gen 3", "Snapdragon 8 Gen 2", "Snapdragon 888",
        "MediaTek Dimensity 9300", "MediaTek Dimensity 9200", "MediaTek Helio G99",
        "Exynos 2400", "Exynos 1380",
    ],
    "ram_type": [
        # DDR4
        "4 GB DDR4", "8 GB DDR4", "16 GB DDR4", "32 GB DDR4", "64 GB DDR4",
        # DDR5
        "8 GB DDR5", "16 GB DDR5", "32 GB DDR5", "64 GB DDR5", "128 GB DDR5",
        # LPDDR5 (laptops)
        "8 GB LPDDR5", "16 GB LPDDR5", "32 GB LPDDR5", "64 GB LPDDR5",
        # Apple Unified Memory
        "8 GB (Apple Unified)", "16 GB (Apple Unified)", "24 GB (Apple Unified)",
        "32 GB (Apple Unified)", "36 GB (Apple Unified)", "48 GB (Apple Unified)",
        "64 GB (Apple Unified)", "96 GB (Apple Unified)", "128 GB (Apple Unified)",
        "192 GB (Apple Unified)",
        # ECC (servers)
        "32 GB ECC DDR4", "64 GB ECC DDR4", "128 GB ECC DDR4", "256 GB ECC DDR4",
    ],
    "storage": [
        # SSD
        "128 GB SSD", "256 GB SSD", "512 GB SSD",
        "1 TB SSD", "2 TB SSD", "4 TB SSD", "8 TB SSD",
        # HDD
        "500 GB HDD", "1 TB HDD", "2 TB HDD", "4 TB HDD",
        # NVMe
        "256 GB NVMe SSD", "512 GB NVMe SSD",
        "1 TB NVMe SSD", "2 TB NVMe SSD",
        # Mobile flash
        "64 GB", "128 GB", "256 GB", "512 GB", "1 TB",
    ],
    "graphics": [
        # NVIDIA
        "NVIDIA GeForce GTX 1650", "NVIDIA GeForce RTX 3060",
        "NVIDIA GeForce RTX 3070", "NVIDIA GeForce RTX 4060",
        "NVIDIA GeForce RTX 4070", "NVIDIA Tesla T4",
        # AMD
        "AMD Radeon RX 6600", "AMD Radeon RX 7600", "AMD Radeon Pro W6800",
        # Intel
        "Intel UHD Graphics 630", "Intel Iris Xe Graphics",
        # Apple GPU (integrated)
        "Apple GPU 7-core", "Apple GPU 8-core", "Apple GPU 10-core",
        "Apple GPU 16-core", "Apple GPU 18-core", "Apple GPU 30-core",
        "Apple GPU 38-core", "Apple GPU 40-core", "Apple GPU 60-core",
        "Apple GPU 76-core",
        # Generic
        "Integrated Graphics",
    ],
    "motherboard": [
        "Asus Prime B660M-A", "Asus ROG Strix Z690-E",
        "Gigabyte Z690 UD", "Gigabyte B550M DS3H",
        "MSI PRO Z690-A", "MSI MAG B660M Mortar",
    ],
    "panel_type": ["IPS", "VA", "TN", "OLED", "QLED", "Mini-LED"],
}


def _seed_if_empty(db: Session) -> None:
    """Upsert seed values — adds any missing entries, never touches existing ones."""
    for kind, values in _SEED.items():
        # Fetch all existing values for this kind (lowercase) in one query
        existing_lower = {
            r.lower()
            for r in db.scalars(
                select(AssetSpecOption.value).where(AssetSpecOption.kind == kind)
            ).all()
        }
        new_rows = [
            AssetSpecOption(kind=kind, value=v)
            for v in values
            if v.lower() not in existing_lower
        ]
        if new_rows:
            db.add_all(new_rows)
    db.commit()


def _out(o: AssetSpecOption) -> AssetSpecOptionOut:
    return AssetSpecOptionOut(id=o.id, kind=o.kind, value=o.value, is_active=o.is_active)


@router.get("", response_model=list[AssetSpecOptionOut])
def list_spec_options(
    kind: str | None = None,
    include_inactive: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(require_asset_creator),
):
    """The master pick-lists behind the asset Specifications form. Anyone who can add/edit assets can
    both read and maintain these (same permission that lets them create assets in the first place)."""
    _seed_if_empty(db)
    stmt = select(AssetSpecOption)
    if kind:
        if kind not in ASSET_SPEC_KINDS:
            raise HTTPException(400, f"kind must be one of {', '.join(ASSET_SPEC_KINDS)}")
        stmt = stmt.where(AssetSpecOption.kind == kind)
    if not include_inactive:
        stmt = stmt.where(AssetSpecOption.is_active.is_(True))
    rows = db.scalars(stmt.order_by(AssetSpecOption.kind, AssetSpecOption.value)).all()
    return [_out(o) for o in rows]


@router.post("", response_model=AssetSpecOptionOut, status_code=201)
def create_spec_option(data: AssetSpecOptionIn, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    value = " ".join(data.value.split())
    existing = db.scalar(
        select(AssetSpecOption).where(AssetSpecOption.kind == data.kind, func.lower(AssetSpecOption.value) == value.lower())
    )
    if existing:
        if existing.is_active:
            raise HTTPException(409, f"'{existing.value}' already exists")
        existing.is_active = True
        db.commit()
        return _out(existing)
    o = AssetSpecOption(kind=data.kind, value=value)
    db.add(o)
    db.commit()
    return _out(o)


@router.patch("/{option_id}", response_model=AssetSpecOptionOut)
def update_spec_option(option_id: int, data: AssetSpecOptionUpdate, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    o = db.get(AssetSpecOption, option_id)
    if not o:
        raise HTTPException(404, "Option not found")
    if data.value is not None:
        value = " ".join(data.value.split())
        existing = db.scalar(
            select(AssetSpecOption).where(
                AssetSpecOption.kind == o.kind, func.lower(AssetSpecOption.value) == value.lower(), AssetSpecOption.id != o.id,
            )
        )
        if existing:
            raise HTTPException(409, f"'{existing.value}' already exists")
        o.value = value
    if data.is_active is not None:
        o.is_active = data.is_active
    db.commit()
    return _out(o)


@router.delete("/{option_id}", status_code=204)
def delete_spec_option(option_id: int, db: Session = Depends(get_db), _: User = Depends(require_asset_manager)):
    o = db.get(AssetSpecOption, option_id)
    if not o:
        raise HTTPException(404, "Option not found")
    db.delete(o)
    db.commit()
