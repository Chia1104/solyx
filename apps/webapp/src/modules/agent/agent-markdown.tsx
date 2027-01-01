import { useState } from "react";
import type { ComponentProps } from "react";

import { Markdown } from "@deltadown/react";
import type { Components, DrawToken } from "@deltadown/react";
import { html } from "@deltadown/react/html";
import { ScrollShadow, cn } from "@heroui/react";
import { tableVariants } from "@heroui/styles";
import { captureException } from "@sentry/electron/renderer";
import { CatchBoundary, useNavigate } from "@tanstack/react-router";
import { isFootnote } from "deltadown";
import type { MarkdownOptions } from "deltadown";
import type { Token } from "marked";

import { AgentCanvas } from "./agent-canvas.tsx";
import { AgentLinkDialog } from "./agent-link-dialog.tsx";
import { ReplyStreaming, ReplyText } from "./reply-text.tsx";

function MarkdownLink({ children, href }: ComponentProps<"a">) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const linkClass = "text-accent underline underline-offset-2";

  // A link into the app, such as a settings tab get_setup names, opens its page in place.
  if (href?.startsWith("#/")) {
    return (
      <button
        type="button"
        className={cn("text-left", linkClass)}
        onClick={() => void navigate({ href: href.slice(1) })}>
        {children}
      </button>
    );
  }

  if (!href?.startsWith("https://")) {
    return <span className={linkClass}>{children}</span>;
  }

  return (
    <>
      <button
        type="button"
        className={cn("text-left", linkClass)}
        onClick={() => setOpen(true)}>
        {children}
      </button>
      <AgentLinkDialog href={href} isOpen={open} onOpenChange={setOpen} />
    </>
  );
}

// Chinese puts no spaces around emphasis or after an address, and a tilde there marks a range.
const options: MarkdownOptions = {
  cjkEmphasis: true,
  cjkUrlBoundary: true,
  singleTilde: false,
  footnotes: true,
};

const PROSE = cn(
  "space-y-4 text-sm leading-6 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
  "[&_:is(h1,h2)]:text-base [&_:is(h1,h2,h3,h4,h5,h6)]:mt-6 [&_:is(h1,h2,h3,h4,h5,h6)]:mb-2 [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold",
  "[&_:is(ol,ul)]:list-inside [&_li_:is(ol,ul)]:ps-6 [&_ol]:list-decimal [&_ul]:list-disc",
  "[&_li]:py-1 [&_li>p:first-of-type]:inline [&_strong]:font-semibold"
);

const table = tableVariants({ variant: "secondary" });

const languages = { html: AgentCanvas };

const components: Components = {
  text: ReplyText,
  codeBlock: ({ code }) => (
    <pre className="my-3 overflow-x-auto rounded-sm bg-surface-secondary p-3 font-mono text-xs leading-relaxed">
      {code}
    </pre>
  ),
  code: ({ children }) => (
    <code className="rounded-sm bg-surface-secondary px-1 py-0.5 font-mono text-[0.875em]">
      {children}
    </code>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-separator pl-3 text-muted">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-4 border-separator" />,
  // HeroUI's Table is a React Aria grid; a reply's table is prose, so it borrows only the styles.
  table: ({ children }) => (
    <div className={cn(table.base(), "my-3")}>
      <ScrollShadow orientation="horizontal">
        <table className={table.content({ className: "tabular-nums" })}>
          {children}
        </table>
      </ScrollShadow>
    </div>
  ),
  thead: ({ children }) => <thead className={table.header()}>{children}</thead>,
  tbody: ({ children }) => <tbody className={table.body()}>{children}</tbody>,
  tr: ({ children }) => <tr className={table.row()}>{children}</tr>,
  // `style` carries the alignment a delimiter row sets. A reply's cells hold prose, so its columns
  // keep more width than the app's figures do; a wide table fades at the edge that has more.
  th: ({ children, style }) => (
    <th className={table.column({ className: "min-w-32" })} style={style}>
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td className={table.cell()} style={style}>
      {children}
    </td>
  ),
  a: MarkdownLink,
  // An image would load from wherever the model pointed it, so it is shown as its link.
  img: ({ alt, src }) => {
    const url = src ? URL.parse(String(src)) : null;

    return url ? (
      <MarkdownLink href={url.href}>{alt || url.href}</MarkdownLink>
    ) : null;
  },
};

/** Markdown that cannot be drawn, as the agent wrote it. */
function PlainMarkdown({ text }: { text: string }) {
  return <p className="wrap-anywhere whitespace-pre-wrap">{text}</p>;
}

// Far past what a reply needs, and far short of where React runs out of stack.
const MAX_NESTING = 100;

/** The lists of tokens directly inside one. */
function insideOf(token: Token): Token[][] {
  if (token.type === "list") return [token.items];

  if (token.type === "table") {
    return [token.header, ...token.rows].flat().map(({ tokens }) => tokens);
  }

  return "tokens" in token && token.tokens ? [token.tokens] : [];
}

function nestsPast(levels: number, tokens: Token[]): boolean {
  return (
    levels === 0 ||
    // Tags are flat until `html` nests them.
    html(tokens).some((token) =>
      insideOf(token).some((inside) => nestsPast(levels - 1, inside))
    )
  );
}

/**
 * Shows a block nested too deep as plain text. React runs out of stack as it finishes drawing one,
 * where no boundary catches the error, and the window never updates again.
 */
const drawDeepBlock = (token: Token) =>
  nestsPast(MAX_NESTING, [token]) ? (
    <PlainMarkdown text={token.raw} />
  ) : undefined;

/** The same for a footnote, which is drawn apart from the blocks. */
const drawDeepFootnote: DrawToken = (token) =>
  isFootnote(token) && nestsPast(MAX_NESTING, [token]) ? (
    <li value={token.number}>
      <PlainMarkdown text={token.raw} />
    </li>
  ) : undefined;

export function AgentMarkdown({
  text,
  streaming,
}: {
  text: string;
  /** Closes half-written marks and fades in what arrives while the reply streams. */
  streaming: boolean;
}) {
  return (
    <ReplyStreaming value={streaming}>
      <div className={PROSE}>
        {/* Parsing text nested deeper still throws, and a conversation keeps its replies. */}
        <CatchBoundary
          getResetKey={() => streaming}
          errorComponent={() => <PlainMarkdown text={text} />}
          onCatch={(error) => captureException(error)}>
          <Markdown
            block={drawDeepBlock}
            components={components}
            html={html}
            languages={languages}
            options={options}
            parseIncompleteMarkdown={streaming}
            token={drawDeepFootnote}>
            {text}
          </Markdown>
        </CatchBoundary>
      </div>
    </ReplyStreaming>
  );
}
