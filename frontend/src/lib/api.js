import axios from "axios";
import { toast } from "sonner";

const DEFAULT_DEV_BACKEND_URL = "http://localhost:8000";

function resolveBackendUrl() {
  const configured = (process.env.REACT_APP_BACKEND_URL || "").trim();
  if (configured) return configured.replace(/\/+$/, "");

  if (typeof window !== "undefined") {
    if (
      ["localhost", "127.0.0.1", "0.0.0.0"].includes(window.location.hostname)
    ) {
      return DEFAULT_DEV_BACKEND_URL;
    }
    return window.location.origin.replace(/\/+$/, "");
  }

  return DEFAULT_DEV_BACKEND_URL;
}

export const BACKEND_URL = resolveBackendUrl();
export const API_BASE = `${BACKEND_URL}/api`;

export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
});

// Build a WebSocket URL from REACT_APP_BACKEND_URL.
export function wsUrl(path = "/ws") {
  const base = BACKEND_URL.replace(/^http/i, "ws").replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${base}/api${cleanPath}`;
}

export function assetUrl(path) {
  if (!path) return null;
  if (/^https?:\/\//i.test(path) || path.startsWith("data:")) return path;
  if (path.startsWith("/api/")) return `${BACKEND_URL}${path}`;
  return path;
}

let interceptorInstalled = false;

/**
 * Install global axios response interceptor exactly once.
 * Owns two cross-cutting concerns:
 *
 *   1. Banned redirect — any API call that returns 403 with a "banned"
 *      message routes the user to /banned. Skipped while already on /banned
 *      or /login so we don't loop.
 *
 *   2. Generic error toast — uncaught network errors and 5xx surface as a
 *      single neutral toast. Callers that want to handle errors themselves
 *      can opt out per-request via `{ skipErrorToast: true }` on the config
 *      (or use a non-axios `fetch`, e.g. multipart uploads).
 */
export function installAxiosErrorInterceptor() {
  if (interceptorInstalled) return;
  interceptorInstalled = true;

  api.interceptors.response.use(
    (resp) => resp,
    (err) => {
      const status = err?.response?.status;
      const detail =
        err?.response?.data?.detail || err?.response?.data?.message || "";
      const cfg = err?.config || {};

      // Banned: 403 + "banned" in detail. Use hard navigation so the page
      // remounts on /banned and clears in-memory auth state.
      if (status === 403 && /ban/i.test(String(detail))) {
        const path = window.location.pathname;
        if (path !== "/banned" && path !== "/login" && path !== "/") {
          window.location.replace("/banned");
        }
      }

      // Surface 5xx + network failures as a single neutral toast. Don't
      // double-toast for 4xx (those usually have a useful detail the
      // calling component will show via its own catch).
      const skip = cfg.skipErrorToast === true;
      const isNetwork = !err?.response;
      const isServer = typeof status === "number" && status >= 500;
      if (!skip && (isNetwork || isServer)) {
        toast.error("Something went wrong, please try again");
      }
      return Promise.reject(err);
    },
  );
}
