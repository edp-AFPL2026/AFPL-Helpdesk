"""
Shared pytest setup for the whole test suite.

The env vars and the `client` fixture used to live at the top of test_flow.py. Once a second test
file (test_amc_assets.py) started importing that fixture, pytest's module-scoped caching created a
SECOND, independent instance of it for the new file - and the fixture's one-time department seeding
isn't written to be run twice against the same database, so the second instance blew up with
"UNIQUE constraint failed: departments.name".

Moving the setup here and making the fixture session-scoped means pytest creates it exactly once
for the entire test run, and every test file picks it up automatically (conftest.py fixtures need
no import) - so there is only ever one app/database per `pytest` invocation, however many test
files ask for `client`.
"""
import os
import tempfile

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/test.db"
os.environ["STORAGE_BACKEND"] = "local"
os.environ["RATE_LIMIT_ENABLED"] = "false"  # the rate-limit test switches it on for itself
os.environ["LOCAL_UPLOAD_DIR"] = f"{_tmp}/uploads"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.scripts.seed_admin import create_admin  # noqa: E402

MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:  # runs lifespan -> creates tables
        # most tests act as a phone, where computer name / Windows user are optional (PC rules have their own test)
        c.headers["user-agent"] = MOBILE_UA
        with SessionLocal() as db:
            create_admin(db, "Admin", "admin@aakarfoundry.com", "Admin@12345")
            from app.models import Department  # departments some tests use besides the defaults
            for name in ("Admin", "Admin Office", "IT Department"):
                db.add(Department(name=name))
            from app.services.app_settings import HALL_MANAGEMENT, set_flag
            set_flag(db, HALL_MANAGEMENT, True)  # the approval flow is what most hall tests exercise; one test flips it
            db.commit()
        yield c
