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
 *  • @username matched against `mentionLookup`.
 *  • If the resolved user.id === currentUserId → yellow pill.
 *  • If resolved to another user             → blue pill.
 *  • Unresolved (no such user)               → plain text.
 *  Pills are clickable → opens UserPopover with the resolved user.
 */

// Mirrors the canonical backend regex `MENTION_RE` in /app/backend/server.py
// (must start with alnum, then alnum/`._-`, total 2–24 chars). Keeping the
// two in sync ensures the visual rendering of `@tokens` matches the tokens
// the server actually resolves into mentions/notifications.
const MENTION_RE = /@([A-Za-z0-9][A-Za-z0-9_.\-]{1,23})/g;
const BOLD_OR_ITALIC = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;

function applyBoldItalic(text, keyBase) {
  // Split text by **bold** and *italic*, returning a node list.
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

function renderSegment(text, currentUserId, mentionLookup, keyBase) {
  // First split by mentions, then apply bold/italic to non-mention parts.
  const nodes = [];
  let lastIndex = 0;
  let mIdx = 0;
  let m;
  MENTION_RE.lastIndex = 0;
  while ((m = MENTION_RE.exec(text)) !== null) {
    const before = text.slice(lastIndex, m.index);
    if (before) {
      nodes.push(...applyBoldItalic(before, `${keyBase}-pre-${mIdx}`));
    }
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
      // unresolved → plain text (still apply bold/italic)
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

export default function MessageBody({ text, currentUserId = null, mentionLookup = null }) {
  if (!text) return null;
  // Split by newlines and render each as a paragraph; empty lines become spacing.
  const lines = text.split(/\r?\n/);
  return (
    <div data-testid="message-body" className="text-[15px] leading-relaxed text-neutral-200">
      {lines.map((line, i) => (
        <React.Fragment key={i}>
          {i > 0 && <br />}
          {line.length === 0 ? null : renderSegment(line, currentUserId, mentionLookup, `l${i}`)}
        </React.Fragment>
      ))}
    </div>
  );
}
