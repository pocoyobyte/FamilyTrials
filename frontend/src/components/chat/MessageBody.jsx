import React from "react";
import UserPopover from "@/components/chat/UserPopover";

/**
 * Lightweight message-body renderer.
 *
 * Markdown subset:
 *  • **bold**   → <strong>
 *  • *italic*   → <em>
 *  • newlines   → <br>
 *  Anything else (~~strike~~, `code`, # heading, > quote, lists, urls, …)
 *  is rendered LITERALLY.
 *
 * Mentions:
 *  • `@@MENTION_<discord_user_id>@@` placeholder (Discord-mirror only).
 *    Resolved live via `mirrorLookup(discord_user_id)` so when the matching
 *    mirror_ghost is renamed, the pill re-labels on the next render without
 *    a refresh. Renders an indigo pill (distinguishable from native FT
 *    `@user` pills, which stay yellow/blue per their existing scheme).
 *  • `@username` matched against `mentionLookup` (FT-native mentions).
 *    Self → yellow pill; other → blue pill; unresolved → plain text.
 *  Discord placeholders are processed FIRST so they don't fall through to
 *  the plain-text `@username` regex (which would match `@MENTION_xxx`).
 */

const MIRROR_PLACEHOLDER_RE = /@@MENTION_(\d+)@@/g;
// Mirrors the canonical backend regex `MENTION_RE` in /app/backend/server.py
const MENTION_RE = /@([A-Za-z0-9][A-Za-z0-9_.\-]{1,23})/g;
const BOLD_OR_ITALIC = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;

function applyBoldItalic(text, keyBase) {
  const out = [];
  let i = 0;
  let m;
  let idx = 0;
  BOLD_OR_ITALIC.lastIndex = 0;
  while ((m = BOLD_OR_ITALIC.exec(text)) !== null) {
    if (m.index > i) {
      out.push(text.slice(i, m.index));
    }
    const token = m[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      out.push(
        <strong key={`${keyBase}-b-${idx}`} className="font-semibold text-neutral-50">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      out.push(
        <em key={`${keyBase}-i-${idx}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else {
      out.push(token);
    }
    idx += 1;
    i = m.index + token.length;
  }
  if (i < text.length) out.push(text.slice(i));
  return out;
}

function renderNativeMentions(text, currentUserId, mentionLookup, keyBase) {
  const nodes = [];
  let lastIndex = 0;
  let mIdx = 0;
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(text)) !== null) {
    const before = text.slice(lastIndex, m.index);
    if (before) nodes.push(...applyBoldItalic(before, `${keyBase}-pre-${mIdx}`));
    const username = m[1];
    const resolved = mentionLookup ? mentionLookup(username) : null;
    if (resolved) {
      const isMe = currentUserId && resolved.id === currentUserId;
      const cls = isMe
        ? "bg-yellow-500/15 text-yellow-300 hover:bg-yellow-500/25"
        : "bg-blue-500/15 text-blue-300 hover:bg-blue-500/25";
      nodes.push(
        <UserPopover key={`${keyBase}-m-${mIdx}`} user={resolved}>
          <button
            type="button"
            data-testid="chat-mention-pill"
            data-mention-username={resolved.username}
            data-mention-self={isMe ? "true" : "false"}
            className={`cursor-pointer inline rounded px-1 font-medium transition-colors ${cls}`}
          >
            @{resolved.username}
          </button>
        </UserPopover>,
      );
    } else {
      nodes.push(...applyBoldItalic(m[0], `${keyBase}-mp-${mIdx}`));
    }
    lastIndex = m.index + m[0].length;
    mIdx += 1;
  }
  if (lastIndex < text.length) {
    nodes.push(...applyBoldItalic(text.slice(lastIndex), `${keyBase}-tail`));
  }
  return nodes;
}

function renderSegment(text, currentUserId, mentionLookup, mirrorLookup, keyBase) {
  // Pass 1: split by @@MENTION_<id>@@ placeholders. Each placeholder match
  // becomes an indigo pill resolved via the live mirror_ghosts cache. Each
  // surrounding chunk is then handed to the FT-native mention renderer.
  if (!text.includes("@@MENTION_")) {
    return renderNativeMentions(text, currentUserId, mentionLookup, keyBase);
  }
  const out = [];
  let lastIndex = 0;
  let i = 0;
  let m;
  MIRROR_PLACEHOLDER_RE.lastIndex = 0;
  while ((m = MIRROR_PLACEHOLDER_RE.exec(text)) !== null) {
    const before = text.slice(lastIndex, m.index);
    if (before) {
      out.push(
        ...renderNativeMentions(before, currentUserId, mentionLookup, `${keyBase}-pre-${i}`),
      );
    }
    const did = m[1];
    const ghost = mirrorLookup ? mirrorLookup(did) : null;
    const label = ghost?.label || ghost?.username || "unknown-user";
    out.push(
      <span
        key={`${keyBase}-mm-${i}`}
        data-testid="chat-mirror-mention-pill"
        data-mirror-discord-user-id={did}
        title={ghost ? `@${ghost.username}` : "Discord user not yet resolved"}
        className={`inline rounded px-1 font-medium transition-colors ${
          ghost
            ? "bg-indigo-500/15 text-indigo-300"
            : "bg-neutral-700/40 text-neutral-300"
        }`}
      >
        @{label}
      </span>,
    );
    lastIndex = m.index + m[0].length;
    i += 1;
  }
  if (lastIndex < text.length) {
    out.push(
      ...renderNativeMentions(
        text.slice(lastIndex),
        currentUserId,
        mentionLookup,
        `${keyBase}-tail`,
      ),
    );
  }
  return out;
}

export default function MessageBody({
  text,
  currentUserId = null,
  mentionLookup = null,
  mirrorLookup = null,
}) {
  if (!text) return null;
  const lines = text.split(/\r?\n/);
  return (
    <div data-testid="message-body" className="text-[15px] leading-relaxed text-neutral-200">
      {lines.map((line, i) => (
        <React.Fragment key={i}>
          {i > 0 && <br />}
          {line.length === 0
            ? null
            : renderSegment(line, currentUserId, mentionLookup, mirrorLookup, `l${i}`)}
        </React.Fragment>
      ))}
    </div>
  );
}
