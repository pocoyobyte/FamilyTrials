import axios from "axios";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
export const API_BASE = `${BACKEND_URL}/api`;

export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
});

// Build a WebSocket URL from REACT_APP_BACKEND_URL.
export function wsUrl(path = "/ws") {
  const base = BACKEND_URL.replace(/^http/, "ws");
  return `${base}/api${path}`;
}
