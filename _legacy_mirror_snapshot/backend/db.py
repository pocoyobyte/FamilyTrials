"""MongoDB connection and collection accessors."""
import os
from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase


_client: AsyncIOMotorClient | None = None
_db: AsyncIOMotorDatabase | None = None


def init_db() -> AsyncIOMotorDatabase:
    """Initialize the global Mongo client. Idempotent."""
    global _client, _db
    if _db is not None:
        return _db
    mongo_url = os.environ["MONGO_URL"]
    db_name = os.environ["DB_NAME"]
    _client = AsyncIOMotorClient(mongo_url)
    _db = _client[db_name]
    return _db


def get_db() -> AsyncIOMotorDatabase:
    if _db is None:
        return init_db()
    return _db


def close_db() -> None:
    global _client, _db
    if _client is not None:
        _client.close()
    _client = None
    _db = None
