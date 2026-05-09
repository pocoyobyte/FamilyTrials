"""WebSocket endpoint for real-time mirror events.

Auth via `?token=<jwt>` query string.
"""
import json
import logging

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from auth import decode_token
from db import get_db
from mirror import connection_manager


logger = logging.getLogger(__name__)
router = APIRouter()


@router.websocket("/ws")
async def ws_endpoint(websocket: WebSocket, token: str = Query(default="")):
    if not token:
        await websocket.close(code=1008)
        return
    try:
        payload = decode_token(token)
        username = payload.get("sub")
        if not username:
            raise ValueError("no sub")
    except Exception as e:
        logger.info("ws auth fail: %s", e)
        await websocket.close(code=1008)
        return

    await websocket.accept()
    await connection_manager.connect(websocket)
    logger.info(
        "WS connected: admin=%s total_sockets=%d",
        username, len(connection_manager.active),
    )

    try:
        db = get_db()
        subs = [s async for s in db.channel_subs.find({"active": True}, {"_id": 0})]
        await websocket.send_text(
            json.dumps(
                {"type": "hello", "user": username, "subscriptions": subs},
                default=str,
            )
        )

        while True:
            msg = await websocket.receive_text()
            if msg.strip().lower() == "ping":
                await websocket.send_text(json.dumps({"type": "pong"}))
    except WebSocketDisconnect:
        pass
    except Exception as e:
        logger.warning("ws error: %s", e)
    finally:
        await connection_manager.disconnect(websocket)
