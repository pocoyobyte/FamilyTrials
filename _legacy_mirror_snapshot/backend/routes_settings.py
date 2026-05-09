"""Settings routes."""
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from auth import AdminPublic, get_current_admin
from db import get_db
from mirror import get_settings


router = APIRouter(prefix="/settings", tags=["settings"])


class SettingsOut(BaseModel):
    auto_create_ghosts: bool


class SettingsPatch(BaseModel):
    auto_create_ghosts: bool


@router.get("", response_model=SettingsOut)
async def get_settings_route(_: AdminPublic = Depends(get_current_admin)):
    db = get_db()
    s = await get_settings(db)
    return SettingsOut(auto_create_ghosts=bool(s.get("auto_create_ghosts", True)))


@router.patch("", response_model=SettingsOut)
async def patch_settings(body: SettingsPatch, _: AdminPublic = Depends(get_current_admin)):
    db = get_db()
    await db.settings.update_one(
        {"_id": "global"},
        {"$set": {"auto_create_ghosts": body.auto_create_ghosts}},
        upsert=True,
    )
    return SettingsOut(auto_create_ghosts=body.auto_create_ghosts)
