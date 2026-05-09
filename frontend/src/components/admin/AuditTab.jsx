import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, MessagesSquare, Ghost, ArrowRight, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import Avatar from "@/components/chat/Avatar";
import EmptyState from "@/components/EmptyState";
import { useNavigate } from "react-router-dom";

function formatDateTime(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function truncate(s, n = 120) {
  if (!s) return "";
  if (s.length <= n) return s;
  return s.slice(0, n).trimEnd() + "…";
}

/**
 * Phase-4 Admin → Audit tab. Lists every message ever posted via the
 * type-as-user impersonation pipeline, joined with the real sender (admin)
 * and the posted-as identity. Filters mirror the spec: real sender, posted
 * as, channel, date range, free-text search.
 */
export default function AuditTab() {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 50;
  const [loading, setLoading] = useState(true);
  const [admins, setAdmins] = useState([]);
  const [users, setUsers] = useState([]);
  const [channels, setChannels] = useState([]);
  // Filter state
  const [senderId, setSenderId] = useState("");
  const [postedAsId, setPostedAsId] = useState("");
  const [channelId, setChannelId] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const debounceRef = useRef(null);
  const navigate = useNavigate();

  // Load filter options once
  useEffect(() => {
    (async () => {
      try {
        const [u, c] = await Promise.all([
          api.get("/users?include_ghosts=true"),
          api.get("/channels"),
        ]);
        setUsers(u.data || []);
        setAdmins((u.data || []).filter((x) => x.role === "admin"));
        setChannels(c.data || []);
      } catch (err) {
        toast.error(err?.response?.data?.detail || "Could not load filter data");
      }
    })();
  }, []);

  // Debounce search input → search
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(debounceRef.current);
  }, [searchInput]);

  const load = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("page_size", String(pageSize));
      if (senderId) params.set("sender_id", senderId);
      if (postedAsId) params.set("posted_as_id", postedAsId);
      if (channelId) params.set("channel_id", channelId);
      if (search) params.set("q", search);
      if (since) params.set("since", since);
      if (until) params.set("until", until);
      const { data } = await api.get(`/admin/audit/impersonations?${params}`);
      setItems(data.items || []);
      setTotal(data.total || 0);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not load audit log");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, senderId, postedAsId, channelId, search, since, until]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const resetFilters = () => {
    setSenderId("");
    setPostedAsId("");
    setChannelId("");
    setSince("");
    setUntil("");
    setSearchInput("");
    setSearch("");
    setPage(1);
  };

  const jumpToMessage = (row) => {
    if (!row?.channel_id || !row?.id) return;
    // Reuse the existing notification-jump path: query params handled in Chat.jsx
    navigate(`/chat?channel=${row.channel_id}&jump=${row.id}`);
  };

  const filterActive =
    senderId || postedAsId || channelId || since || until || search;

  return (
    <div data-testid="audit-tab" className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <MessagesSquare className="h-5 w-5 text-indigo-300" />
        <h2
          className="text-lg font-bold text-neutral-100"
          style={{ fontFamily: "'Manrope', sans-serif" }}
        >
          Impersonation audit
        </h2>
        <span className="text-xs text-neutral-500" data-testid="audit-total">
          {total} message{total === 1 ? "" : "s"}
        </span>
      </div>

      <section className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-12">
          <div className="lg:col-span-3">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Real sender
            </label>
            <select
              data-testid="audit-filter-sender"
              value={senderId}
              onChange={(e) => {
                setSenderId(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full cursor-pointer rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
            >
              <option value="">All admins</option>
              {admins.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.username}
                </option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-3">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Posted as
            </label>
            <select
              data-testid="audit-filter-posted-as"
              value={postedAsId}
              onChange={(e) => {
                setPostedAsId(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full cursor-pointer rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
            >
              <option value="">Anyone</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username}
                  {u.is_ghost ? "  (ghost)" : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-2">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Channel
            </label>
            <select
              data-testid="audit-filter-channel"
              value={channelId}
              onChange={(e) => {
                setChannelId(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full cursor-pointer rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
            >
              <option value="">All</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-2">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Since
            </label>
            <input
              data-testid="audit-filter-since"
              type="date"
              value={since}
              onChange={(e) => {
                setSince(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full cursor-pointer rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
            />
          </div>
          <div className="lg:col-span-2">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Until
            </label>
            <input
              data-testid="audit-filter-until"
              type="date"
              value={until}
              onChange={(e) => {
                setUntil(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full cursor-pointer rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
            />
          </div>
          <div className="lg:col-span-9">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Search message text
            </label>
            <div className="relative mt-1">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
              <input
                data-testid="audit-filter-search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Substring match…"
                className="w-full rounded-md border border-neutral-800 bg-neutral-950 py-1.5 pl-8 pr-3 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
              />
            </div>
          </div>
          <div className="lg:col-span-3 flex items-end">
            <button
              type="button"
              data-testid="audit-filter-reset"
              onClick={resetFilters}
              disabled={!filterActive}
              className="cursor-pointer w-full rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-neutral-300 transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Reset filters
            </button>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900/60">
        {loading ? (
          <div className="flex items-center justify-center px-6 py-16 text-neutral-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading audit log…
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            testid="audit-empty"
            icon={MessagesSquare}
            title="No impersonated messages yet"
            hint={
              filterActive
                ? "No rows match the current filters. Try resetting them."
                : "When admins post as another user from the chat composer, every message will show up here."
            }
            action={
              filterActive ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="cursor-pointer rounded-md border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-xs text-neutral-200 hover:bg-neutral-800"
                >
                  Reset filters
                </button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                <tr className="border-b border-neutral-800">
                  <th className="py-2 pl-4">When</th>
                  <th className="py-2 px-2">Real sender</th>
                  <th className="py-2 px-2">Posted as</th>
                  <th className="py-2 px-2">Channel</th>
                  <th className="py-2 px-2">Message</th>
                  <th className="py-2 pr-4 text-right">Jump</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr
                    key={row.id}
                    data-testid="audit-row"
                    data-row-id={row.id}
                    className="border-b border-neutral-800 last:border-b-0 transition-colors hover:bg-neutral-800/40"
                  >
                    <td className="py-2 pl-4 align-top whitespace-nowrap text-xs text-neutral-400">
                      {formatDateTime(row.created_at)}
                    </td>
                    <td className="py-2 px-2 align-top">
                      <div className="flex items-center gap-2">
                        <Avatar
                          letter={row.sender?.avatar_letter}
                          color={row.sender?.avatar_color}
                          url={row.sender?.avatar_url}
                          size="xs"
                        />
                        <span className="truncate text-xs text-neutral-100">
                          {row.sender?.username}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 px-2 align-top">
                      <div className="flex items-center gap-2">
                        <Avatar
                          letter={row.posted_as?.avatar_letter}
                          color={row.posted_as?.avatar_color}
                          url={row.posted_as?.avatar_url}
                          size="xs"
                        />
                        <span className="truncate text-xs text-neutral-100">
                          {row.posted_as?.username}
                        </span>
                        {row.posted_as?.is_ghost && (
                          <Ghost
                            className="h-3 w-3 shrink-0 text-fuchsia-300"
                            aria-label="ghost"
                          />
                        )}
                      </div>
                    </td>
                    <td className="py-2 px-2 align-top whitespace-nowrap">
                      <span className="text-xs text-neutral-300">
                        #{row.channel?.name}
                      </span>
                    </td>
                    <td className="py-2 px-2 align-top">
                      <span
                        title={row.text}
                        className="line-clamp-2 max-w-[36ch] text-xs text-neutral-300"
                      >
                        {truncate(row.text, 120)}
                      </span>
                    </td>
                    <td className="py-2 pr-4 text-right align-top">
                      <button
                        type="button"
                        data-testid="audit-jump-btn"
                        onClick={() => jumpToMessage(row)}
                        className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1 text-[11px] text-neutral-300 transition-colors hover:bg-neutral-800"
                      >
                        Jump <ArrowRight className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {items.length > 0 && totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-neutral-800 px-4 py-3 text-xs text-neutral-400">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                data-testid="audit-prev"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="cursor-pointer rounded-md border border-neutral-800 bg-neutral-950 px-3 py-1 text-neutral-200 transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                data-testid="audit-next"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="cursor-pointer rounded-md border border-neutral-800 bg-neutral-950 px-3 py-1 text-neutral-200 transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
