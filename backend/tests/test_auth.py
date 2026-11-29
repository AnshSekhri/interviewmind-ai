"""Account sign-up / sign-in, token handling and abuse limits."""
from app.auth import create_token, hash_password, verify_password

OK = {"email": "Ada@Example.com", "password": "correct horse battery", "name": "Ada"}


def test_password_hash_roundtrip_and_salting():
    h1, h2 = hash_password("secret-password"), hash_password("secret-password")
    assert h1 != h2 and h1.startswith("scrypt$")
    assert verify_password("secret-password", h1) and not verify_password("wrong", h1)
    assert not verify_password("x", None) and not verify_password("x", "garbage")


def test_signup_login_me_flow(client):
    r = client.post("/api/auth/signup", json=OK)
    assert r.status_code == 201 and r.json()["user"]["email"] == "ada@example.com"
    assert "password" not in r.text and "hash" not in r.text
    tok = {"Authorization": f"Bearer {r.json()['token']}"}
    assert client.get("/api/auth/me", headers=tok).json()["name"] == "Ada"
    login = client.post("/api/auth/login", json={"email": "ADA@example.com", "password": OK["password"]})
    assert login.status_code == 200
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {login.json()['token']}"})
    assert me.json()["email"] == "ada@example.com"


def test_signup_validation(client):
    assert client.post("/api/auth/signup", json={**OK, "email": "not-an-email"}).json()["error"]["code"] == "invalid_email"
    assert client.post("/api/auth/signup", json={**OK, "password": "short"}).json()["error"]["code"] == "weak_password"
    assert client.post("/api/auth/signup", json=OK).status_code == 201
    dup = client.post("/api/auth/signup", json={**OK, "email": "ada@example.com"})
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "email_taken"


def test_login_failures_are_generic_and_throttled(client):
    client.post("/api/auth/signup", json=OK)
    bad = client.post("/api/auth/login", json={"email": "ada@example.com", "password": "nope-nope"})
    unknown = client.post("/api/auth/login", json={"email": "ghost@example.com", "password": "nope-nope"})
    assert bad.status_code == unknown.status_code == 401 and bad.json()["error"]["message"] == unknown.json()["error"]["message"]
    for _ in range(5):
        client.post("/api/auth/login", json={"email": "ada@example.com", "password": "nope-nope"})
    locked = client.post("/api/auth/login", json={"email": "ada@example.com", "password": OK["password"]})
    assert locked.status_code == 429  # even the right password is refused while throttled


def test_anonymous_access_is_gone(client):
    assert client.post("/api/auth/guest").status_code in (404, 405)
    for path in ("/api/interviews", "/api/dashboard", "/api/knowledge/collections", "/api/questions", "/api/auth/me"):
        assert client.get(path).status_code == 401, path
    assert client.post("/api/demo/bootstrap").status_code == 401
    assert client.get("/api/health").status_code == 200  # only health is public


def test_tampered_and_expired_tokens_rejected(client):
    tok = client.post("/api/auth/signup", json=OK).json()["token"]
    body, sig = tok.split(".")
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {body}.{sig[::-1]}"}).status_code == 401
    expired = create_token("someone", ttl_days=-1)
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401


def test_signups_can_be_closed(client, monkeypatch):
    monkeypatch.setenv("SIGNUPS_OPEN", "false")
    from app import config
    config.get_settings.cache_clear()
    r = client.post("/api/auth/signup", json=OK)
    assert r.status_code == 403 and r.json()["error"]["code"] == "signups_closed"


def test_daily_interview_cap(client, auth, monkeypatch):
    monkeypatch.setenv("MAX_INTERVIEWS_PER_DAY", "2")
    from app import config
    config.get_settings.cache_clear()
    cfg = {"role": "AI Engineer", "topics": ["Embeddings"], "duration_minutes": 10}
    assert [client.post("/api/interviews", json=cfg, headers=auth).status_code for _ in range(3)] == [201, 201, 429]
