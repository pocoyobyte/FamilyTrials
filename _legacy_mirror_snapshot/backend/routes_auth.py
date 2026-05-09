"""Auth routes: login + me."""
from fastapi import APIRouter, Depends, HTTPException, status

from auth import (
    AdminPublic,
    LoginRequest,
    LoginResponse,
    create_access_token,
    get_current_admin,
    verify_password,
)
from db import get_db


router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/login", response_model=LoginResponse)
async def login(body: LoginRequest):
    db = get_db()
    admin = await db.admins.find_one({"username": body.username}, {"_id": 0})
    if not admin or not verify_password(body.password, admin["hashed_password"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )
    token = create_access_token(admin["username"])
    return LoginResponse(
        access_token=token,
        user=AdminPublic(username=admin["username"]),
    )


@router.get("/me", response_model=AdminPublic)
async def me(current: AdminPublic = Depends(get_current_admin)):
    return current
