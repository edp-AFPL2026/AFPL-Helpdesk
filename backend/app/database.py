import logging

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.config import settings

engine = create_engine(settings.database_url, pool_pre_ping=True, pool_recycle=3600)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def add_missing_columns() -> None:
    """
    Adds new nullable columns to existing tables without touching existing data.
    Runs on every startup — safe to re-run; skips columns that already exist.
    """
    import app.models  # noqa: F401

    insp = inspect(engine)
    existing_tables = set(insp.get_table_names())
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue
            have = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in have:
                    continue
                if not col.nullable and col.default is None:
                    raise RuntimeError(
                        f"Table {table.name} is missing required column {col.name}; a migration is needed"
                    )
                ddl_type = col.type.compile(dialect=engine.dialect)
                default_clause = ""
                if col.server_default is not None:
                    # include the SQL-level default so MySQL can fill existing rows
                    sd = col.server_default
                    default_clause = f" DEFAULT {sd.arg}" if hasattr(sd, 'arg') else ""
                conn.execute(text(f"ALTER TABLE `{table.name}` ADD COLUMN `{col.name}` {ddl_type}{default_clause}"))


def backfill_hod_actions() -> None:
    """
    One-time backfill: marks existing HOD approval/rejection history entries with is_hod_action=1.
    For each ticket that passed through 'Pending Approval', finds the first 'Open' or 'Rejected'
    entry that follows a 'Pending Approval' entry (by id) and flags it.
    Safe to re-run — only touches rows where is_hod_action is still 0.
    """
    insp = inspect(engine)
    if "ticket_status_history" not in insp.get_table_names():
        return
    have = {c["name"] for c in insp.get_columns("ticket_status_history")}
    if "is_hod_action" not in have:
        return
    with engine.begin() as conn:
        rows = conn.execute(text(
            "SELECT id, ticket_id, status FROM ticket_status_history "
            "WHERE is_hod_action = 0 ORDER BY ticket_id, id"
        )).all()
    # Group by ticket, then find the first Open/Rejected that follows a Pending Approval
    from collections import defaultdict
    by_ticket = defaultdict(list)
    for r in rows:
        by_ticket[r.ticket_id].append(r)
    to_flag = []
    for entries in by_ticket.values():
        seen_pending = False
        for e in entries:  # already ordered by id asc
            if e.status == "Pending Approval":
                seen_pending = True
            elif e.status in ("Open", "Rejected") and seen_pending:
                to_flag.append(e.id)
                break  # only the first one is the HOD action
    if to_flag:
        with engine.begin() as conn:
            conn.execute(text(  # nosec B608 — IDs are integers from a prior DB query, not user input
                f"UPDATE ticket_status_history SET is_hod_action = 1 WHERE id IN ({','.join(str(i) for i in to_flag)})"
            ))


def unarchive_everything() -> None:
    """
    The 'Archived' concept has been removed from Tickets and Assets.
    Restores anything a previous version had archived so it isn't stranded.
    """
    import app.models  # noqa: F401

    insp = inspect(engine)
    existing_tables = set(insp.get_table_names())
    with engine.begin() as conn:
        for table_name in ("tickets", "assets"):
            if table_name not in existing_tables:
                continue
            have = {c["name"] for c in insp.get_columns(table_name)}
            if "is_archived" not in have:
                continue
            conn.execute(text(f"UPDATE `{table_name}` SET is_archived = 0 WHERE is_archived = 1"))  # nosec B608 — table_name is hardcoded "tickets"/"assets"


def upgrade_users() -> None:
    """
    Shared-email upgrade: removes the unique constraint on email (if still present),
    backfills missing usernames, and ensures the username unique index exists.
    Safe to re-run on every start.
    """
    import app.models  # noqa: F401
    from app.services.usernames import clean_username

    log = logging.getLogger("helpdesk.database")
    insp = inspect(engine)
    if "users" not in insp.get_table_names():
        return

    # 1. Drop the unique constraint/index on email if still present
    email_unique = any(u["column_names"] == ["email"] for u in insp.get_unique_constraints("users")) or any(
        i.get("unique") and i["column_names"] == ["email"] for i in insp.get_indexes("users")
    )
    if email_unique:
        # MySQL: drop the index by name; constraint names vary, so try common names
        for idx_name in ("email", "ix_users_email", "uq_users_email"):
            try:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE `users` DROP INDEX `{idx_name}`"))
                log.info("Dropped unique index '%s' on users.email", idx_name)
                break
            except Exception:
                pass

    # 2. Backfill usernames
    with engine.begin() as conn:
        rows = conn.execute(text("SELECT id, email, username FROM users ORDER BY id")).all()
        used = {r.username for r in rows if r.username}
        for r in rows:
            if r.username:
                continue
            root = clean_username((r.email or "").split("@")[0])
            name, n = root, 1
            while name in used:
                n += 1
                name = f"{root[: 40 - len(str(n))]}{n}"
            used.add(name)
            conn.execute(text("UPDATE users SET username = :u WHERE id = :i"), {"u": name, "i": r.id})

    # 3. Ensure unique username index (MySQL 8.0+ supports IF NOT EXISTS; fall back gracefully)
    try:
        with engine.begin() as conn:
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username ON users (username)"))
    except Exception:
        try:
            with engine.begin() as conn:
                conn.execute(text("CREATE UNIQUE INDEX ix_users_username ON users (username)"))
        except Exception:
            pass  # index already exists
