"""Stateless signed-token authentication.

Email + password accounts (scrypt-hashed). POST /api/auth/signup and /api/auth/login return an
HMAC-signed bearer token. Every data route resolves the user from that token and
scopes queries by user_id, so users can only see their own data. The `users.email`
column is reserved for a future email/OAuth provider.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time

from fastapi import Depends, Header
from sqlalchemy.orm import Session

from .config import get_settings
from .db import User, get_db
from .errors import AppError


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _sign(msg: str) -> str:
    key = get_settings().auth_secret.encode()
    return _b64(hmac.new(key, msg.encode(), hashlib.sha256).digest())


def create_token(user_id: str, ttl_days: int | None = None) -> str:
    ttl = (ttl_days or get_settings().token_ttl_days) * 86400
    body = _b64(json.dumps({"uid": user_id, "exp": int(time.time()) + ttl}).encode())
    return f"{body}.{_sign(body)}"


def verify_token(token: str) -> str | None:
    try:
        body, sig = token.split(".", 1)
        if not hmac.compare_digest(sig, _sign(body)):
            return None
        data = json.loads(_unb64(body))
        if data["exp"] < time.time():
            return None
        return str(data["uid"])
    except Exception:  # malformed token
        return None


def hash_password(password: str) -> str:
    """scrypt (memory-hard, stdlib). Format: scrypt$N$r$p$salt$hash."""
    import os
    salt = os.urandom(16)
    n, r, p = 2**14, 8, 1
    h = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=32)
    return f"scrypt${n}${r}${p}${_b64(salt)}${_b64(h)}"


def verify_password(password: str, stored: str | None) -> bool:
    try:
        _, n, r, p, salt, h = (stored or "").split("$")
        calc = hashlib.scrypt(password.encode(), salt=_unb64(salt), n=int(n), r=int(r), p=int(p), dklen=32)
        return hmac.compare_digest(calc, _unb64(h))
    except Exception:  # malformed hash or no password set
        return False


def current_user(authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AppError(401, "unauthorized", "Sign in to continue.")
    uid = verify_token(authorization[7:].strip())
    user = db.get(User, uid) if uid else None
    if not user:
        raise AppError(401, "unauthorized", "Invalid or expired token.")
    return user
