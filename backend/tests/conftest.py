import os
import tempfile

import pytest

_tmp = tempfile.mkdtemp(prefix="imtest_")
os.environ["FORCE_MOCK_AI"] = "true"
os.environ["AUTH_SECRET"] = "test-secret"
os.environ["RATE_LIMIT_PER_MINUTE"] = "100000"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 't.db'}")
    from app import config, db
    from app.rag import vectorstore
    config.get_settings.cache_clear()
    db.reset_engine()
    vectorstore.reset_vector_store()
    from fastapi.testclient import TestClient
    from app.main import create_app
    with TestClient(create_app()) as c:
        yield c
    db.reset_engine()
    config.get_settings.cache_clear()


def _guest(client):
    r = client.post("/api/auth/guest")
    assert r.status_code == 201
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture()
def auth(client):
    return _guest(client)


@pytest.fixture()
def auth2(client):
    return _guest(client)


@pytest.fixture()
def dbs(client):
    from app.db import session_factory
    s = session_factory()()
    yield s
    s.close()
