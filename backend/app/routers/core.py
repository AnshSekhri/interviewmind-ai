from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..ai.embeddings import get_embedder
from ..ai.provider import ai_status
from ..auth import create_token, current_user
from ..config import get_settings
from ..db import User, get_db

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


@router.post("/auth/guest", status_code=201)
def guest(db: Session = Depends(get_db)):
    """Create an anonymous account and return a signed bearer token (no signup friction for demos)."""
    u = User(is_guest=True)
    db.add(u)
    db.commit()
    return {"token": create_token(u.id), "user_id": u.id}


@router.get("/auth/me")
def me(user: User = Depends(current_user)):
    return {"user_id": user.id, "is_guest": user.is_guest, "created_at": user.created_at.isoformat()}
