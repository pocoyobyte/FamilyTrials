"""FastAPI app for the Discord Ghost Mirror Admin Panel (Phase 0)."""
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import APIRouter, FastAPI
from starlette.middleware.cors import CORSMiddleware


# Load .env BEFORE anything else reads env vars.
ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

from auth import ensure_admin_seeded  # noqa: E402
from crypto_utils import decrypt_token, get_or_create_fernet_key  # noqa: E402
from db import close_db, get_db, init_db  # noqa: E402
from discord_manager import manager  # noqa: E402
import mirror  # noqa: E402
from routes_admin import router as admin_router  # noqa: E402
from routes_auth import router as auth_router  # noqa: E402
from routes_discord import router as discord_router  # noqa: E402
from routes_ghosts import router as ghosts_router  # noqa: E402
from routes_messages import router as messages_router  # noqa: E402
from routes_settings import router as settings_router  # noqa: E402
from routes_subscriptions import router as subs_router  # noqa: E402
from routes_ws import router as ws_router  # noqa: E402


logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger("ghostmirror")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    init_db()
    # Bootstrap encryption key (writes to .env if missing)
    get_or_create_fernet_key()
    # Seed admin if collection empty
    await ensure_admin_seeded()

    # Phase 1: ensure indexes + load subscription cache
    try:
        db = get_db()
        await mirror.ensure_indexes(db)
        await mirror.refresh_subscriptions(db)
    except Exception as e:
        logger.exception("Lifespan index/subscription init error: %s", e)

    # Auto-connect Discord if a token exists
    try:
        db = get_db()
        doc = await db.discord_token.find_one({"_id": "singleton"}, {"_id": 0})
        if doc and doc.get("encrypted_token"):
            try:
                token = decrypt_token(doc["encrypted_token"])
                await manager.start(token)
                logger.info("Auto-started Discord client from stored token")
            except Exception as e:
                logger.exception("Failed to auto-start Discord client: %s", e)
    except Exception as e:
        logger.exception("Lifespan startup error: %s", e)

    yield

    # Shutdown
    try:
        await manager.stop()
    except Exception:
        logger.exception("Error stopping discord manager")
    close_db()


app = FastAPI(
    title="Discord Ghost Mirror Admin",
    version="0.1.0",
    openapi_url="/api/openapi.json",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    lifespan=lifespan,
)

api_router = APIRouter(prefix="/api")


@api_router.get("/")
async def root():
    return {"service": "ghost-mirror", "phase": 0, "status": "ok"}


@api_router.get("/health")
async def health():
    return {"ok": True, "discord_connected": manager.is_connected()}


api_router.include_router(auth_router)
api_router.include_router(discord_router)
api_router.include_router(ghosts_router)
api_router.include_router(subs_router)
api_router.include_router(messages_router)
api_router.include_router(settings_router)
api_router.include_router(admin_router)
api_router.include_router(ws_router)
app.include_router(api_router)


app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)
