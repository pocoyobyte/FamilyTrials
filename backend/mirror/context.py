"""Shared dependency holder for the mirror package.

Populated by `mirror.register(...)` BEFORE any route module is imported,
then read by every submodule. Centralising this avoids circular imports
back into FT's `server.py`.
"""
from __future__ import annotations

from types import SimpleNamespace
from typing import Any


# A single mutable namespace. Submodules do `from mirror.context import deps`
# and reference `deps.db`, `deps.ws_manager`, etc. at call time (not at
# import time) so late-binding works after register() is invoked.
deps = SimpleNamespace(
    db=None,
    ws_manager=None,
    require_admin=None,
    MessageAttachment=None,
    avatar_color_for=None,
    avatar_letter_for=None,
    now_utc=None,
    discord=None,
)


def admin_dep() -> Any:
    """Forward to FT's require_admin. Late-binds via `deps.require_admin`
    so FastAPI can introspect this concrete coroutine at decoration time."""
    return deps.require_admin


__all__ = ["deps", "admin_dep"]
