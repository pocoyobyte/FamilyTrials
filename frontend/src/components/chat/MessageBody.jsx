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
 *    a refresh.
 *  • `@username` matched against `mentionLookup` (FT-native mentions).
 *  • Both kinds of mention render IDENTICALLY — emerald pill, mono font,
 *    no source-distinguishing styling. The owner explicitly wants the
 *    ghost illusion: a reader can't tell which messages came from Discord.
 *  • Discord placeholders are still processed FIRST so they don't fall
 *    through to the plain-text `@username` regex (which would match
 *    `@MENTION_xxx`).
 *  • The `data-testid="chat-mirror-mention-pill"` attribute is preserved
 *    for the test suite, but no visual difference exists.
 */

const MIRROR_PLACEHOLDER_RE = /@@MENTION_(\d+)@@/g;
// Mirrors the canonical backend regex `MENTION_RE` in /app/backend/server.py
const MENTION_RE = /@([A-Za-z0-9][A-Za-z0-9_.\-]{1,23})/g;
const BOLD_OR_ITALIC = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g;

// Single source of truth for mention-pill styling. Used by both native
// `@username` and Discord-mirror `@@MENTION_id@@` so they're indistinguishable.
// Uses the secondary indigo accent so mentions read as a distinct pill but
// don't compete visually with the emerald primary CTA / focus rings.
const MENTION_PILL_CLS =
  "cursor-pointer inline rounded-md px-1.5 py-px text-[14px] font-medium bg-accent2-soft text-indigo-300 transition-colors hover:bg-indigo-500/25 hover:text-indigo-200";
const MENTION_PILL_UNRESOLVED_CLS =
  "inline rounded-md px-1.5 py-px text-[14px] font-medium bg-white/[0.04] text-text-muted";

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
        <strong key={`${keyBase}-b-${idx}`} className="font-semibold text-zinc-50">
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
      nodes.push(
        <UserPopover key={`${keyBase}-m-${mIdx}`} user={resolved}>
          <button
            type="button"
            data-testid="chat-mention-pill"
            data-mention-username={resolved.username}
            data-mention-self={isMe ? "true" : "false"}
            className={MENTION_PILL_CLS}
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
  // becomes an emerald pill resolved via the live mirror_ghosts cache —
  // visually IDENTICAL to a native FT @-mention pill so the ghost illusion
  // holds. Each surrounding chunk is then handed to the FT-native mention
  // renderer.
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
        title={ghost ? `@${ghost.username}` : "user"}
        className={ghost ? MENTION_PILL_CLS : MENTION_PILL_UNRESOLVED_CLS}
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
    <div data-testid="message-body" className="text-[15px] leading-relaxed text-text-primary">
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
