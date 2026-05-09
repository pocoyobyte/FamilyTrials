"""Mirror settings routes (auto_create_ghosts toggle in db.mirror_settings)."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from . import pipeline
from .context import deps


class SettingsOut(BaseModel):
    auto_create_ghosts: bool


class SettingsPatch(BaseModel):
    auto_create_ghosts: bool


def build_router() -> APIRouter:
    router = APIRouter(prefix="/discord/settings", tags=["discord:settings"])
    require_admin = deps.require_admin

    @router.get("", response_model=SettingsOut)
    async def get_settings(_admin: dict = Depends(require_admin)):
        s = await pipeline.get_mirror_settings(deps.db)
        return SettingsOut(
            auto_create_ghosts=bool(s.get("auto_create_ghosts", True)),
        )

    @router.patch("", response_model=SettingsOut)
    async def patch_settings(
        body: SettingsPatch,
        _admin: dict = Depends(require_admin),
    ):
        await deps.db.mirror_settings.update_one(
            {"_id": "global"},
            {"$set": {"auto_create_ghosts": body.auto_create_ghosts}},
            upsert=True,
        )
        return SettingsOut(auto_create_ghosts=body.auto_create_ghosts)

    return router


__all__ = ["build_router"]
