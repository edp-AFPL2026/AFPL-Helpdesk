from sqlalchemy.orm import Session

from app.models import AuditLog, User


def log(db: Session, actor: User | None, action: str, detail: str = "", ip: str | None = None, who: str = "") -> None:
    """Adds an audit row to the current transaction (it is saved together with the change it describes)."""
    db.add(AuditLog(
        actor_id=actor.id if actor else None,
        actor_name=(actor.name if actor else who)[:120],
        action=action[:60], detail=detail[:300], ip=(ip or None),
    ))
