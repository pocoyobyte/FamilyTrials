import React, { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { toast } from "sonner";

const URL_RE = /^(https?:\/\/|data:image\/(png|jpe?g|gif|webp);)/i;

/**
 * Parse one CSV-ish line into {username, password, avatar_url, bio}.
 * Bio may be quoted to contain commas. We only honor double-quotes for bio.
 */
function parseLine(line) {
  const raw = line.trim();
  if (!raw) return null;
  // Special-case: extract a quoted bio at the end if present.
  let bioMatch = raw.match(/,\s*"([^"]*)"\s*$/);
  let head = raw;
  let bio = null;
  if (bioMatch) {
    bio = bioMatch[1];
    head = raw.slice(0, bioMatch.index);
  }
  const parts = head.split(",").map((p) => p.trim());
  const [username = "", password = "", avatar_url = "", bioFallback = ""] = parts;
  if (!bio && bioFallback) bio = bioFallback;
  return { username, password, avatar_url: avatar_url || null, bio: bio || null };
}

function validate(row, existingNames, seenInBatch) {
  const issues = [];
  const u = (row.username || "").trim();
  if (u.length < 2 || u.length > 24) issues.push("username 2-24 chars");
  if (u && !/^[A-Za-z0-9_.\-]+$/.test(u)) issues.push("invalid chars");
  if (existingNames.has(u.toLowerCase())) issues.push("duplicate");
  if (seenInBatch.has(u.toLowerCase())) issues.push("duplicate in batch");
  if (!row.password || row.password.length < 6) issues.push("password ≥ 6");
  if (row.avatar_url && !URL_RE.test(row.avatar_url)) issues.push("bad avatar_url");
  if (row.bio && row.bio.length > 280) issues.push("bio > 280");
  return issues;
}

export default function BulkCreate({ existingUsernames = [], onCreated, onCancel }) {
  const [text, setText] = useState(
    "alex,alexpass,https://i.pravatar.cc/100?u=alex,\"loves rust\"\nbailey,baileypass\n",
  );
  const [busy, setBusy] = useState(false);

  const existingSet = useMemo(
    () => new Set(existingUsernames.map((s) => s.toLowerCase())),
    [existingUsernames],
  );

  const rows = useMemo(() => {
    const lines = text.split(/\r?\n/);
    const seen = new Set();
    const out = [];
    for (const line of lines) {
      const parsed = parseLine(line);
      if (!parsed) {
        out.push(null);
        continue;
      }
      const issues = validate(parsed, existingSet, seen);
      if (issues.length === 0 && parsed.username) seen.add(parsed.username.toLowerCase());
      out.push({ ...parsed, issues });
    }
    return out;
  }, [text, existingSet]);

  const validRows = rows.filter((r) => r && r.issues.length === 0);

  const submit = async () => {
    if (!validRows.length) {
      toast.error("No valid rows to submit");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        users: validRows.map((r) => ({
          username: r.username,
          password: r.password,
          avatar_url: r.avatar_url || undefined,
          bio: r.bio || undefined,
        })),
      };
      const { data } = await api.post("/users/bulk", payload);
      const created = data.created?.length || 0;
      const errs = data.errors?.length || 0;
      if (created) toast.success(`Created ${created}${errs ? `, ${errs} skipped` : ""}`);
      if (errs && !created) toast.error(`Failed: ${data.errors.map((e) => e.reason).join(", ")}`);
      onCreated?.(data.created || [], data.errors || []);
      if (created) setText("");
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Bulk create failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="admin-users-bulk-form"
      className="mb-3 flex flex-col gap-2 rounded-lg border border-neutral-800 bg-neutral-900 p-3"
    >
      <div className="flex items-center justify-between">
        <div className="text-xs text-neutral-400">
          One user per line. Format: <span className="font-mono text-neutral-200">username,password,avatar_url,"bio"</span>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={onCancel}
          className="cursor-pointer h-7 text-xs text-neutral-400 hover:text-neutral-100"
        >
          Cancel
        </Button>
      </div>
      <textarea
        data-testid="admin-users-bulk-textarea"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={6}
        className="w-full rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 font-mono text-xs text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:outline-none"
        placeholder="alice,alicepass&#10;bob,bobpass,https://example.com/bob.png,&quot;loves SQL&quot;"
      />

      <div className="overflow-x-auto rounded-md border border-neutral-800">
        <table className="w-full min-w-[640px] text-xs">
          <thead className="border-b border-neutral-800 text-[10px] uppercase tracking-wider text-neutral-500">
            <tr>
              <th className="px-2 py-1.5 text-left">#</th>
              <th className="px-2 py-1.5 text-left">Username</th>
              <th className="px-2 py-1.5 text-left">Password</th>
              <th className="px-2 py-1.5 text-left">Avatar URL</th>
              <th className="px-2 py-1.5 text-left">Bio</th>
              <th className="px-2 py-1.5 text-left">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              if (!r) return null;
              const ok = r.issues.length === 0;
              return (
                <tr
                  key={i}
                  data-testid="admin-users-bulk-row"
                  data-row-status={ok ? "valid" : "invalid"}
                  className="border-t border-neutral-800/60"
                >
                  <td className="px-2 py-1 text-neutral-500">{i + 1}</td>
                  <td className="px-2 py-1 text-neutral-100">{r.username || "—"}</td>
                  <td className="px-2 py-1 font-mono text-neutral-500">
                    {r.password ? "•".repeat(Math.min(r.password.length, 8)) : "—"}
                  </td>
                  <td className="px-2 py-1">
                    {r.avatar_url ? (
                      <span className="block max-w-[200px] truncate text-indigo-300">{r.avatar_url}</span>
                    ) : (
                      <span className="text-neutral-600">—</span>
                    )}
                  </td>
                  <td className="px-2 py-1">
                    {r.bio ? (
                      <span className="block max-w-[140px] truncate text-neutral-300">{r.bio}</span>
                    ) : (
                      <span className="text-neutral-600">—</span>
                    )}
                  </td>
                  <td className="px-2 py-1">
                    {ok ? (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                        ✓ valid
                      </span>
                    ) : (
                      <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                        ✗ {r.issues.join(", ")}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between">
        <span className="text-xs text-neutral-500">
          {validRows.length} valid · {rows.filter((r) => r && r.issues.length).length} invalid
        </span>
        <Button
          type="button"
          size="sm"
          data-testid="admin-users-bulk-submit"
          onClick={submit}
          disabled={busy || !validRows.length}
          className="cursor-pointer h-9 bg-indigo-500 text-xs hover:bg-indigo-400 disabled:cursor-default"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : `Create ${validRows.length}`}
        </Button>
      </div>
    </div>
  );
}
