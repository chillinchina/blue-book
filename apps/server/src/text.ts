import * as cheerio from "cheerio";

/** Convert rich-text HTML (or Markdown-ish text) into readable plain text. */
export function htmlToText(html: string): string {
  if (!html) return "";
  if (!/<[a-z][\s\S]*>/i.test(html)) return normalizeWhitespace(html);
  const $ = cheerio.load(html);
  $("script, style, noscript").remove();
  $("br").replaceWith("\n");
  $("h1, h2, h3, h4, h5, h6, p, li, tr, blockquote, pre, div").each((_, el) => {
    $(el).append("\n");
  });
  $("td, th").each((_, el) => {
    $(el).append(" | ");
  });
  const text = $("body").text();
  return normalizeWhitespace(text);
}

export function normalizeWhitespace(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/[*_>#~]/g, "")
    .replace(/\$\$?([^$]+)\$\$?/g, "$1");
}

export function splitSentences(text: string): string[] {
  const clean = normalizeWhitespace(stripMarkdown(text)).replace(/\n+/g, " ");
  return clean
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])|\s*[•·]\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 18);
}

export function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z][a-z'-]{1,}/g) ?? []);
}

const STOP_WORDS = new Set(
  "the a an and or but if then than that this these those of in on at to for from by with as is are was were be been being it its it's can could should would may might will just also very more most some such into over under about above below between during before after while which who whom whose what when where why how not no nor do does did done have has had having they them their there here we our you your i me my he she his her one two three first second next last other another each every both few many much own same so too only own".split(
    " ",
  ),
);

/** Rank distinctive terms in a text. Used by the mock provider for terms and cloze. */
export function keyTerms(text: string, limit = 8): string[] {
  const freq = new Map<string, number>();
  for (const word of words(stripMarkdown(text))) {
    if (word.length < 4 || STOP_WORDS.has(word)) continue;
    freq.set(word, (freq.get(word) ?? 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word]) => word);
}

export function titleFromText(text: string, fallback = "Untitled"): string {
  const firstLine = normalizeWhitespace(stripMarkdown(text)).split("\n")[0] ?? "";
  const candidate = firstLine.replace(/^#+\s*/, "").split(/[.!?]/)[0].trim();
  if (!candidate) return fallback;
  return candidate.length > 70 ? `${candidate.slice(0, 67).trim()}…` : candidate;
}

/** Split text into ~500 character passages that keep sentences intact. */
export function chunkText(text: string, maxChars = 600): string[] {
  const clean = normalizeWhitespace(text);
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}/).flatMap((p) => (p.length > maxChars ? splitLong(p, maxChars) : [p]));
  const chunks: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    if (!paragraph.trim()) continue;
    if (current && current.length + paragraph.length + 2 > maxChars) {
      chunks.push(current.trim());
      current = paragraph;
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

function splitLong(paragraph: string, maxChars: number): string[] {
  const sentences = paragraph.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) ?? [paragraph];
  const out: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > maxChars) {
      out.push(current.trim());
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Remove HTML and return a safe excerpt around query words. */
export function excerptAround(text: string, query: string, maxChars = 260): string {
  const clean = normalizeWhitespace(text);
  const terms = words(query).filter((word) => !STOP_WORDS.has(word) && word.length > 2);
  const lower = clean.toLowerCase();
  let index = -1;
  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found >= 0 && (index < 0 || found < index)) index = found;
  }
  if (index < 0) return clean.slice(0, maxChars) + (clean.length > maxChars ? "…" : "");
  const start = Math.max(0, index - 90);
  const end = Math.min(clean.length, start + maxChars);
  return `${start > 0 ? "…" : ""}${clean.slice(start, end).trim()}${end < clean.length ? "…" : ""}`;
}
