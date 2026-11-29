from __future__ import annotations

import re
import time
from collections import defaultdict, deque

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..ai.embeddings import get_embedder
from ..ai.provider import ai_status
from ..auth import create_token, current_user, hash_password, verify_password
from ..config import get_settings
from ..db import User, get_db
from ..errors import AppError

router = APIRouter(prefix="/api", tags=["core"])


@router.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False
    s = get_settings()
    return {"status": "ok" if db_ok else "degraded", "database": "up" if db_ok else "down", "ai": ai_status(),
            "embedding_model": get_embedder().name, "vector_store": s.vector_store, "version": "1.0.0"}


_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$")
_fails: dict[str, deque] = defaultdict(deque)


class Credentials(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(min_length=1, max_length=200)
    name: str = Field("", max_length=120)


def _clean_email(email: str) -> str:
    e = email.strip().lower()
    if not _EMAIL.match(e):
        raise AppError(422, "invalid_email", "Enter a valid email address.")
    return e


def _auth_response(u: User) -> dict:
    return {"token": create_token(u.id), "user": {"id": u.id, "email": u.email, "name": u.name}}


@router.post("/auth/signup", status_code=201)
def signup(body: Credentials, db: Session = Depends(get_db)):
    if not get_settings().signups_open:
        raise AppError(403, "signups_closed", "New registrations are currently closed.")
    email = _clean_email(body.email)
    if len(body.password) < 8:
        raise AppError(422, "weak_password", "Password must be at least 8 characters.")
    if db.scalar(select(User).where(User.email == email)):
        raise AppError(409, "email_taken", "An account with this email already exists. Sign in instead.")
    u = User(email=email, name=body.name.strip() or email.split("@")[0], password_hash=hash_password(body.password), is_guest=False)
    db.add(u)
    db.commit()
    return _auth_response(u)


@router.post("/auth/login")
def login(body: Credentials, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    q = _fails[email]
    now = time.monotonic()
    while q and now - q[0] > 600:
        q.popleft()
    if len(q) >= 5:  # brute-force throttle: 5 failures per 10 minutes per email
        raise AppError(429, "too_many_attempts", "Too many failed sign-in attempts. Try again in a few minutes.")
    u = db.scalar(select(User).where(User.email == email))
    ok = verify_password(body.password, u.password_hash if u else None)
    if not u:  # comparable work for unknown emails, so timing does not reveal which emails exist
        verify_password(body.password, hash_password("x"))
    if not ok:
        q.append(now)
        raise AppError(401, "invalid_credentials", "Invalid email or password.")
    q.clear()
    return _auth_response(u)


@router.get("/auth/me")
def me(user: User = Depends(current_user)):
    return {"user_id": user.id, "email": user.email, "name": user.name, "created_at": user.created_at.isoformat()}
