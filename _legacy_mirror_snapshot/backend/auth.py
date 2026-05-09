"""JWT authentication: bcrypt password hashing, token creation, FastAPI dependency."""
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from passlib.context import CryptContext
from pydantic import BaseModel

from db import get_db


ENV_PATH = Path(__file__).parent / ".env"
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_MINUTES = 60 * 12  # 12 hours

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
bearer_scheme = HTTPBearer(auto_error=False)


def _persist_env_var(name: str, value: str) -> None:
    if ENV_PATH.exists():
        content = ENV_PATH.read_text()
        if any(line.startswith(f"{name}=") for line in content.splitlines()):
            return
        if not content.endswith("\n"):
            content += "\n"
        content += f'{name}="{value}"\n'
        ENV_PATH.write_text(content)
    else:
        ENV_PATH.write_text(f'{name}="{value}"\n')


def _get_jwt_secret() -> str:
    secret = os.environ.get("JWT_SECRET")
    if not secret:
        secret = secrets.token_hex(32)
        os.environ["JWT_SECRET"] = secret
        _persist_env_var("JWT_SECRET", secret)
    return secret


# --------- models ---------
class AdminPublic(BaseModel):
    username: str


class LoginRequest(BaseModel):
    username: str
    password: str


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: AdminPublic


# --------- helpers ---------
def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        return pwd_context.verify(password, hashed)
    except Exception:
        return False


def create_access_token(username: str, expires_minutes: Optional[int] = None) -> str:
    expire = datetime.now(timezone.utc) + timedelta(
        minutes=expires_minutes if expires_minutes is not None else JWT_EXPIRE_MINUTES
    )
    payload = {
        "sub": username,
        "iat": datetime.now(timezone.utc),
        "exp": expire,
    }
    return jwt.encode(payload, _get_jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_token(token: str) -> dict:
    return jwt.decode(token, _get_jwt_secret(), algorithms=[JWT_ALGORITHM])


# --------- seeding ---------
async def ensure_admin_seeded() -> None:
    """Create the default admin/admin123 if no admin exists."""
    db = get_db()
    existing = await db.admins.find_one({"username": "admin"}, {"_id": 0})
    if existing:
        return
    await db.admins.insert_one(
        {
            "username": "admin",
            "hashed_password": hash_password("admin123"),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
    )


# --------- dependency ---------
async def get_current_admin(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> AdminPublic:
    if creds is None or creds.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_token(creds.credentials)
        username = payload.get("sub")
        if not username:
            raise ValueError("no sub")
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    db = get_db()
    admin = await db.admins.find_one({"username": username}, {"_id": 0})
    if not admin:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Admin not found",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return AdminPublic(username=admin["username"])
