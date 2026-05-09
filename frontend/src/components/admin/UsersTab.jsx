import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Search, Users as UsersIcon, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { toast } from "sonner";
import UserRow from "@/components/admin/UserRow";
import BatchActionBar from "@/components/admin/BatchActionBar";
import BulkCreate from "@/components/admin/BulkCreate";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "online", label: "Online" },
  { id: "banned", label: "Banned" },
  { id: "muted", label: "Muted" },
];

function CreateUserForm({ onCreated, onCancel }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [tag, setTag] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await api.post("/users", {
        username: username.trim(),
        password,
        tag: tag.trim() || undefined,
      });
      toast.success(`Created ${data.username}`);
      setUsername("");
      setPassword("");
      setTag("");
      onCreated(data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not create user");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      data-testid="admin-users-create-form"
      className="mb-3 grid gap-2 rounded-lg border border-neutral-800 bg-neutral-900 p-3 sm:grid-cols-[1fr,1fr,140px,auto,auto]"
    >
      <Input
        data-testid="admin-users-create-username"
        placeholder="username"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        required
        minLength={2}
        maxLength={24}
        className="h-9 border-neutral-800 bg-neutral-950 text-sm text-neutral-50"
      />
      <Input
        data-testid="admin-users-create-password"
        type="password"
        placeholder="password (min 6)"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        minLength={6}
        className="h-9 border-neutral-800 bg-neutral-950 text-sm text-neutral-50"
      />
      <Input
        data-testid="admin-users-create-tag"
        placeholder="tag (optional)"
        value={tag}
        onChange={(e) => setTag(e.target.value)}
        maxLength={8}
        className="h-9 border-neutral-800 bg-neutral-950 text-sm text-neutral-50"
      />
      <Button
        type="submit"
        size="sm"
        data-testid="admin-users-create-submit"
        disabled={busy}
        className="h-9 bg-indigo-500 text-xs hover:bg-indigo-400"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Create"}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={onCancel}
        className="h-9 text-xs text-neutral-400 hover:text-neutral-100"
      >
        Cancel
      </Button>
    </form>
  );
}

export default function UsersTab() {
  const [users, setUsers] = useState([]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(new Set());
  const [creating, setCreating] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (filter === "banned") params.set("banned", "true");
      else if (filter === "muted") params.set("muted", "true");
      else if (filter === "online") params.set("online", "true");
      const { data } = await api.get(`/users?${params}`);
      setUsers(data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not load users");
    } finally {
      setLoading(false);
    }
  }, [q, filter]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const visibleIds = useMemo(() => users.map((u) => u.id), [users]);

  const toggleSelect = useCallback((id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelected((prev) => {
      if (visibleIds.every((id) => prev.has(id))) return new Set();
      return new Set(visibleIds);
    });
  }, [visibleIds]);

  const handleUserUpdate = useCallback((updated) => {
    setUsers((prev) =>
      prev.map((u) => (u.id === updated.id ? { ...u, ...updated } : u)),
    );
  }, []);

  const handleUserRemoved = useCallback((id) => {
    setUsers((prev) => prev.filter((u) => u.id !== id));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const allSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  return (
    <div data-testid="admin-users-tab" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
          <Input
            data-testid="admin-users-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by username…"
            className="h-9 border-neutral-800 bg-neutral-900 pl-9 text-sm text-neutral-50 placeholder:text-neutral-500"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-1 rounded-md border border-neutral-800 bg-neutral-900 p-0.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              data-testid={`admin-users-filter-${f.id}`}
              onClick={() => setFilter(f.id)}
              className={`rounded-[5px] px-3 py-1 text-xs font-medium transition-colors ${
                filter === f.id
                  ? "bg-indigo-500 text-white"
                  : "text-neutral-400 hover:text-neutral-200"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <Button
          data-testid="admin-users-create-btn"
          size="sm"
          onClick={() => {
            setCreating((v) => !v);
            setBulkMode(false);
          }}
          className="cursor-pointer h-9 gap-1 bg-indigo-500 text-xs hover:bg-indigo-400"
        >
          <Plus className="h-3.5 w-3.5" />
          Create User
        </Button>
        <Button
          data-testid="admin-users-bulk-btn"
          size="sm"
          variant="outline"
          onClick={() => {
            setBulkMode((v) => !v);
            setCreating(false);
          }}
          className="cursor-pointer h-9 gap-1 border-neutral-800 bg-neutral-900 text-xs text-neutral-200 hover:bg-neutral-800"
        >
          <UsersIcon className="h-3.5 w-3.5" />
          Bulk create
        </Button>
      </div>

      {creating && (
        <CreateUserForm
          onCreated={(u) => {
            setUsers((prev) => [u, ...prev]);
            setCreating(false);
          }}
          onCancel={() => setCreating(false)}
        />
      )}

      {bulkMode && (
        <BulkCreate
          existingUsernames={users.map((u) => u.username)}
          onCreated={(created) => {
            if (created.length) {
              setUsers((prev) => [...created, ...prev]);
            }
            setBulkMode(false);
          }}
          onCancel={() => setBulkMode(false)}
        />
      )}

      <div className="overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-900">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-neutral-800 text-xs uppercase tracking-wider text-neutral-500">
            <tr>
              <th className="w-10 px-3 py-2.5 text-left">
                <input
                  type="checkbox"
                  data-testid="admin-users-select-all"
                  checked={allSelected}
                  onChange={toggleSelectAll}
                  className="h-4 w-4 cursor-pointer rounded border-neutral-700 bg-neutral-900 accent-indigo-500"
                />
              </th>
              <th className="px-3 py-2.5 text-left">User</th>
              <th className="px-3 py-2.5 text-left">Role</th>
              <th className="px-3 py-2.5 text-left">Status</th>
              <th className="px-3 py-2.5 text-left">Flags</th>
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-neutral-500">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </td>
              </tr>
            )}
            {!loading && users.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-neutral-500">
                  No users match these filters.
                </td>
              </tr>
            )}
            {!loading &&
              users.map((u) => (
                <UserRow
                  key={u.id}
                  user={u}
                  selected={selected.has(u.id)}
                  onToggleSelect={() => toggleSelect(u.id)}
                  onUpdated={handleUserUpdate}
                  onRemoved={handleUserRemoved}
                />
              ))}
          </tbody>
        </table>
      </div>

      <BatchActionBar
        selectedIds={Array.from(selected)}
        onClear={() => setSelected(new Set())}
        onApplied={(results) => {
          if (results?.length) {
            setUsers((prev) => {
              const map = new Map(prev.map((u) => [u.id, u]));
              for (const r of results) map.set(r.id, { ...map.get(r.id), ...r });
              return Array.from(map.values());
            });
          }
          setSelected(new Set());
        }}
        onRemoved={(ids) => {
          setUsers((prev) => prev.filter((u) => !ids.includes(u.id)));
          setSelected(new Set());
        }}
      />
    </div>
  );
}
