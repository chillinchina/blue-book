import React, { useMemo } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import { cn } from "../lib/utils";

/**
 * Small, dependency-light Markdown renderer with KaTeX math.
 * Raw HTML is escaped, so AI output and notes cannot inject markup.
 */
function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderMath(expression: string, display: boolean): string {
  try {
    return katex.renderToString(expression.trim(), { displayMode: display, throwOnError: false, strict: false, output: "html" });
  } catch {
    return `<code>${escapeHtml(expression)}</code>`;
  }
}

function inlineFormat(text: string): string {
  let out = text;
  out = out.replace(/`([^`\n]+)`/g, (_m, code: string) => `<code>${code}</code>`);
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  out = out.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  out = out.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    if (/^(https?:|mailto:|tel:|#|\/)/i.test(href)) {
      const external = /^https?:/i.test(href);
      return `<a href="${href}"${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${label}</a>`;
    }
    return label;
  });
  out = out.replace(/\n/g, "<br/>");
  return out;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

export function markdownToHtml(markdown: string): string {
  if (!markdown) return "";
  const tokens: string[] = [];
  const stash = (html: string) => {
    const index = tokens.length;
    tokens.push(html);
    return `\u0000T${index}\u0000`;
  };

  let source = markdown.replace(/\r\n?/g, "\n");

  // 1. Fenced code blocks.
  source = source.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_m, lang: string, code: string) => {
    return `\n${stash(`<pre><code data-lang="${escapeHtml(lang)}">${escapeHtml(code.replace(/\n$/, ""))}</code></pre>`)}\n`;
  });

  // 2. Display math, then inline math.
  source = source.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => stash(renderMath(expr, true)));
  source = source.replace(/(^|[^\\$])\$([^$\n]+?)\$(?!\d)/g, (_m, lead: string, expr: string) => `${lead}${stash(renderMath(expr, false))}`);

  // 3. Escape everything else before turning Markdown into tags.
  source = escapeHtml(source);

  const lines = source.split("\n");
  const html: string[] = [];
  let paragraph: string[] = [];
  let list: { type: "ul" | "ol"; items: string[] } | null = null;
  let quote: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      html.push(`<p>${inlineFormat(paragraph.join("\n").trim())}</p>`);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      html.push(`<${list.type}>${list.items.map((item) => `<li>${inlineFormat(item)}</li>`).join("")}</${list.type}>`);
      list = null;
    }
  };
  const flushQuote = () => {
    if (quote.length > 0) {
      html.push(`<blockquote>${quote.map((line) => `<p>${inlineFormat(line)}</p>`).join("")}</blockquote>`);
      quote = [];
    }
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    const trimmedStart = rawLine.replace(/^\s+/, "");

    // Tokens on their own line (code blocks, display math).
    if (/^\u0000T\d+\u0000$/.test(line)) {
      flushAll();
      html.push(line);
      continue;
    }
    if (!line) {
      flushAll();
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      html.push(`<h${level}>${inlineFormat(heading[2])}</h${level}>`);
      continue;
    }
    if (/^(?:---+|\*\*\*+|___+)$/.test(line)) {
      flushAll();
      html.push("<hr/>");
      continue;
    }
    if (/^&gt;\s?/.test(trimmedStart)) {
      flushParagraph();
      flushList();
      quote.push(trimmedStart.replace(/^&gt;\s?/, ""));
      continue;
    }
    if (quote.length > 0 && !trimmedStart.startsWith("&gt;")) flushQuote();

    // Tables: header row followed by a separator row.
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      flushAll();
      const header = splitTableRow(line);
      const aligns = splitTableRow(lines[i + 1]).map((cell) => (cell.endsWith(":") ? "right" : cell.startsWith(":") ? "left" : "center"));
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      i -= 1;
      html.push(
        `<table><thead><tr>${header.map((cell, index) => `<th style="text-align:${aligns[index] ?? "left"}">${inlineFormat(cell)}</th>`).join("")}</tr></thead><tbody>${rows
          .map((row) => `<tr>${header.map((_, index) => `<td style="text-align:${aligns[index] ?? "left"}">${inlineFormat(row[index] ?? "")}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`,
      );
      continue;
    }

    const unordered = trimmedStart.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = trimmedStart.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph();
      flushQuote();
      const type = unordered ? "ul" : "ol";
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [] };
      }
      list.items.push((unordered ? unordered[1] : ordered![1]).trim());
      continue;
    }
    if (list) flushList();
    paragraph.push(line);
  }
  flushAll();

  let result = html.join("\n");
  // Restore stashed tokens. Loop handles nesting (for example math inside a table cell).
  for (let pass = 0; pass < 3; pass += 1) {
    result = result.replace(/\u0000T(\d+)\u0000/g, (_m, index: string) => tokens[Number(index)] ?? "");
  }
  return result;
}

export function Markdown({ children, className }: { children: string; className?: string }) {
  const html = useMemo(() => markdownToHtml(children ?? ""), [children]);
  return <div className={cn("markdown", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Rich HTML from the notes editor, displayed read-only. Stored HTML comes from our own editor and is sanitized on save. */
export function RichHtml({ html, className }: { html: string; className?: string }) {
  const safe = useMemo(() => sanitizeRichHtml(html), [html]);
  return <div className={cn("prose-bluebook", className)} dangerouslySetInnerHTML={{ __html: safe }} />;
}

/** Strip scripts, event handlers, and javascript: URLs from stored editor HTML. */
export function sanitizeRichHtml(html: string): string {
  if (!html) return "";
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<div id="root">${html}</div>`, "text/html");
  const root = doc.getElementById("root");
  if (!root) return "";
  root.querySelectorAll("script, style, iframe, object, embed, form, meta, link").forEach((node) => node.remove());
  root.querySelectorAll("*").forEach((element) => {
    for (const attr of Array.from(element.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on")) element.removeAttribute(attr.name);
      else if ((name === "href" || name === "src" || name === "xlink:href") && /^\s*javascript:/i.test(attr.value)) element.removeAttribute(attr.name);
    }
  });
  return root.innerHTML;
}
