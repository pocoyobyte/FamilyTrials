import { useEffect, useRef, useState, useCallback } from "react";
import { tokenStore, API_BASE } from "./api";

const WS_BASE = API_BASE.replace(/^http/, "ws");

export function useWebSocket(onMessage) {
  const wsRef = useRef(null);
  const reconnectTimer = useRef(null);
  const onMessageRef = useRef(onMessage);
  const [state, setState] = useState("disconnected");

  useEffect(() => {
    onMessageRef.current = onMessage;
  }, [onMessage]);

  const connect = useCallback(() => {
    const t = tokenStore.get();
    if (!t) {
      setState("disconnected");
      return;
    }
    setState("connecting");
    const url = `${WS_BASE}/ws?token=${encodeURIComponent(t)}`;
    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      setState("disconnected");
      reconnectTimer.current = setTimeout(connect, 2500);
      return;
    }
    wsRef.current = ws;
    ws.onopen = () => setState("connected");
    ws.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        onMessageRef.current?.(data);
      } catch {
        /* ignore */
      }
    };
    ws.onclose = () => {
      setState("disconnected");
      wsRef.current = null;
      reconnectTimer.current = setTimeout(connect, 2500);
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };
  }, []);

  useEffect(() => {
    connect();
    return () => {
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          /* ignore */
        }
      }
    };
  }, [connect]);

  return state;
}
