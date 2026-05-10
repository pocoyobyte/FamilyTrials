import React, { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";

// Restrict to a small allowed-elements list. No raw HTML, no images.
const SCHEMA = {
  ...defaultSchema,
  tagNames: [
    "a", "p", "br",
    "strong", "em", "del", "code", "pre",
    "ul", "ol", "li",
    "blockquote",
    "h1", "h2", "h3",
    "span",
  ],
  attributes: {
    ...defaultSchema.attributes,
    a: [["href"], ["target"], ["rel"]],
    code: [["className"]],
    span: [["className"]],
  },
  protocols: {
    href: ["http", "https", "mailto"],
  },
};

const components = {
  a: ({ children, ...props }) => (
    <a
      {...props}
      target="_blank"
      rel="noopener noreferrer"
      className="text-emerald-300 underline decoration-emerald-500/40 underline-offset-2 hover:text-emerald-200"
    >
      {children}
    </a>
  ),
  code: ({ inline, children, ...props }) => {
    if (inline) {
      return (
        <code
          {...props}
          className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[0.9em] text-amber-300"
        >
          {children}
        </code>
      );
    }
    return <code {...props}>{children}</code>;
  },
  pre: ({ children, ...props }) => (
    <pre
      {...props}
      className="my-1 overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-zinc-100"
    >
      {children}
    </pre>
  ),
  ul: ({ children }) => (
    <ul className="my-1 list-disc space-y-0.5 pl-5 marker:text-zinc-500">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1 list-decimal space-y-0.5 pl-5 marker:text-zinc-500">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-1 border-l-2 border-emerald-500/50 pl-3 text-zinc-300">
      {children}
    </blockquote>
  ),
  h1: ({ children }) => (
    <h3 className="mt-1 text-base font-bold text-zinc-50">{children}</h3>
  ),
  h2: ({ children }) => (
    <h3 className="mt-1 text-base font-bold text-zinc-50">{children}</h3>
  ),
  h3: ({ children }) => (
    <h3 className="mt-1 text-sm font-bold text-zinc-50">{children}</h3>
  ),
  p: ({ children }) => <p className="leading-relaxed">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-zinc-50">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => <del className="text-zinc-400 line-through">{children}</del>,
};

// Highlight @mentions in raw text; mark currentUserId mentions specially.
function highlightMentions(text, currentUsername) {
  if (!text) return text;
  const parts = text.split(/(@[A-Za-z0-9_.]{2,24})/g);
  return parts
    .map((p, i) => {
      if (i % 2 === 0) return p;
      const name = p.slice(1);
      const isMe = currentUsername && name.toLowerCase() === currentUsername.toLowerCase();
      const cls = isMe
        ? "rounded bg-amber-500/20 px-1 font-medium text-amber-200"
        : "rounded bg-emerald-500/15 px-1 font-medium text-emerald-200";
      return `<span class="${cls}">${p}</span>`;
    })
    .join("");
}

export default function MarkdownText({ text, currentUsername = null }) {
  // Pre-process @mentions so the markdown pipeline sees them as styled spans.
  // Sanitizer allows <span className=…>.
  const processed = useMemo(() => highlightMentions(text || "", currentUsername), [text, currentUsername]);

  return (
    <div data-testid="markdown-text" className="text-[15px] text-zinc-200 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, SCHEMA]]}
        components={components}
        skipHtml={false}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}
