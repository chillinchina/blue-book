/** Citation formatting for MLA 9, APA 7, Chicago (notes-bibliography) and IEEE. */

export type CitationStyle = "MLA" | "APA" | "Chicago" | "IEEE";

export interface CitationAuthor {
  given?: string;
  family: string;
}

export interface CitationSource {
  type: "journal" | "book" | "website" | "chapter";
  authors: CitationAuthor[];
  title: string;
  containerTitle?: string; // journal name, website name or book title for a chapter
  year?: string;
  month?: string; // 1-12
  day?: string;
  publisher?: string;
  publisherPlace?: string;
  edition?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  url?: string;
  doi?: string;
  isbn?: string;
  accessed?: string; // ISO date, used by MLA/Chicago for undated web sources
}

const MONTHS_FULL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTHS_SHORT = [
  "Jan.", "Feb.", "Mar.", "Apr.", "May", "June",
  "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec.",
];

const monthIndex = (month?: string): number => {
  if (!month) return -1;
  const n = Number(month);
  if (Number.isFinite(n) && n >= 1 && n <= 12) return n - 1;
  const idx = MONTHS_FULL.findIndex((m) => m.toLowerCase().startsWith(month.toLowerCase().slice(0, 3)));
  return idx;
};

const cleanDoi = (doi?: string) =>
  doi?.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").trim();

const tidy = (parts: (string | undefined | false | null)[], separator = " ") =>
  parts.filter((part) => part !== undefined && part !== null && part !== "" && part !== false).join(separator).replace(/\s+/g, " ").trim();

const endPeriod = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

function initials(given = ""): string {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      if (word.includes("-")) {
        return word
          .split("-")
          .map((p) => `${p[0]?.toUpperCase()}.`)
          .join("-");
      }
      return `${word[0]?.toUpperCase()}.`;
    })
    .join(" ");
}

function authorsApa(authors: CitationAuthor[]): string {
  if (authors.length === 0) return "";
  const format = (a: CitationAuthor) =>
    `${a.family}${a.given ? `, ${initials(a.given)}` : ""}`;
  if (authors.length === 1) return format(authors[0]);
  if (authors.length <= 20) {
    return `${authors.slice(0, -1).map(format).join(", ")}, & ${format(authors[authors.length - 1])}`;
  }
  return `${authors.slice(0, 19).map(format).join(", ")}, . . . ${format(authors[authors.length - 1])}`;
}

function authorsMla(authors: CitationAuthor[]): string {
  if (authors.length === 0) return "";
  const first = authors[0];
  const firstText = `${first.family}${first.given ? `, ${first.given}` : ""}`;
  if (authors.length === 1) return firstText;
  if (authors.length === 2) {
    const second = authors[1];
    return `${firstText}, and ${second.given ? `${second.given} ` : ""}${second.family}`;
  }
  return `${firstText}, et al.`;
}

function authorsChicago(authors: CitationAuthor[]): string {
  if (authors.length === 0) return "";
  const formatFirst = (a: CitationAuthor) =>
    `${a.family}${a.given ? `, ${a.given}` : ""}`;
  const formatRest = (a: CitationAuthor) =>
    `${a.given ? `${a.given} ` : ""}${a.family}`;
  if (authors.length === 1) return formatFirst(authors[0]);
  if (authors.length === 2) return `${formatFirst(authors[0])}, and ${formatRest(authors[1])}`;
  return `${formatFirst(authors[0])}, ${authors.slice(1, -1).map(formatRest).join(", ")}, and ${formatRest(authors[authors.length - 1])}`;
}

function authorsIeee(authors: CitationAuthor[]): string {
  if (authors.length === 0) return "";
  const format = (a: CitationAuthor) =>
    `${a.given ? `${initials(a.given)} ` : ""}${a.family}`;
  if (authors.length === 1) return format(authors[0]);
  if (authors.length === 2) return `${format(authors[0])} and ${format(authors[1])}`;
  return `${authors.slice(0, -1).map(format).join(", ")}, and ${format(authors[authors.length - 1])}`;
}

const pagesApa = (pages?: string) => (pages ? pages.replace(/-/g, "\u2013") : pages);

function apaDate(source: CitationSource): string {
  const m = monthIndex(source.month);
  if (!source.year) return "(n.d.).";
  if (m < 0) return `(${source.year}).`;
  return `(${source.year}, ${MONTHS_FULL[m]}${source.day ? ` ${Number(source.day)}` : ""}).`;
}

export function formatCitation(source: CitationSource, style: CitationStyle): string {
  const authors = source.authors ?? [];
  const title = endPeriod(source.title);
  const doi = cleanDoi(source.doi);
  const m = monthIndex(source.month);

  if (style === "APA") {
    const who = endPeriod(authorsApa(authors));
    const date = apaDate(source);
    if (source.type === "journal") {
      const vol = source.volume ? `${source.volume}${source.issue ? `(${source.issue})` : ""}` : source.issue ? `(${source.issue})` : "";
      return tidy([
        who, date, title,
        source.containerTitle ? endPeriod(source.containerTitle) : "",
        vol ? `${vol},` : "",
        pagesApa(source.pages) ? `${pagesApa(source.pages)}.` : "",
        doi ? `https://doi.org/${doi}` : source.url ? source.url : "",
      ]);
    }
    if (source.type === "book" || source.type === "chapter") {
      const edition = source.edition ? `(${source.edition} ed.).` : "";
      if (source.type === "chapter") {
        return tidy([
          who, date, title,
          source.containerTitle ? `In ${endPeriod(source.containerTitle)}` : "",
          source.pages ? `(pp. ${pagesApa(source.pages)}).` : "",
          source.publisher ? endPeriod(source.publisher) : "",
          doi ? `https://doi.org/${doi}` : source.url ? source.url : "",
        ]);
      }
      return tidy([who, date, `${title}${source.edition ? ` (${source.edition} ed.).` : ""}`, endPeriod(source.publisher ?? ""), edition && false, doi ? `https://doi.org/${doi}` : source.url ? source.url : ""]);
    }
    return tidy([who, date, title, source.containerTitle ? endPeriod(source.containerTitle) : "", source.url ? source.url : ""]);
  }

  if (style === "MLA") {
    const who = endPeriod(authorsMla(authors));
    if (source.type === "journal") {
      return tidy([
        who, `\u201c${source.title.replace(/\.$/, "")}.\u201d`,
        source.containerTitle ? `*${source.containerTitle}*,` : "",
        source.volume ? `vol. ${source.volume},` : "",
        source.issue ? `no. ${source.issue},` : "",
        source.year ? `${source.year},` : "",
        source.pages ? `pp. ${source.pages},` : "",
        doi ? `https://doi.org/${doi}.` : source.url ? `${source.url}.` : "",
      ]);
    }
    if (source.type === "book" || source.type === "chapter") {
      if (source.type === "chapter") {
        return tidy([
          who, `\u201c${source.title.replace(/\.$/, "")}.\u201d`,
          source.containerTitle ? `*${source.containerTitle}*,` : "",
          source.publisher ? `${source.publisher},` : "",
          source.year ? `${source.year},` : "",
          source.pages ? `pp. ${source.pages}.` : "",
        ]);
      }
      return tidy([who, `*${source.title.replace(/\.$/, "")}*,`, source.edition ? `${source.edition} ed.,` : "", source.publisher ? `${source.publisher},` : "", source.year ? `${source.year}.` : "", doi ? `https://doi.org/${doi}.` : source.url ? `${source.url}.` : ""]);
    }
    const date = source.year
      ? `${source.day ? `${Number(source.day)} ` : ""}${m >= 0 ? `${MONTHS_SHORT[m]} ` : ""}${source.year},`
      : "";
    return tidy([who, `\u201c${source.title.replace(/\.$/, "")}.\u201d`, source.containerTitle ? `*${source.containerTitle}*,` : "", date, source.url ? `${source.url}.` : ""]);
  }

  if (style === "Chicago") {
    const who = endPeriod(authorsChicago(authors));
    if (source.type === "journal") {
      return tidy([
        who, `\u201c${source.title.replace(/\.$/, "")},\u201d`,
        source.containerTitle ? `*${source.containerTitle}*` : "",
        source.volume ? `${source.volume}` : "",
        source.issue ? `, no. ${source.issue}` : "",
        source.year ? ` (${source.year})` : "",
        source.pages ? `: ${pagesApa(source.pages)}` : "",
        doi ? `, https://doi.org/${doi}.` : source.url ? `, ${source.url}.` : ".",
      ]);
    }
    if (source.type === "book" || source.type === "chapter") {
      if (source.type === "chapter") {
        return tidy([
          who, `\u201c${source.title.replace(/\.$/, "")},\u201d`,
          source.containerTitle ? `in *${source.containerTitle}*` : "",
          source.publisherPlace ? `(${source.publisherPlace}:` : "",
          source.publisher ? `${source.publisher},` : "",
          source.year ? `${source.year})` : "",
          source.pages ? `, ${source.pages}` : "",
        ]).replace(/\)$/, ").");
      }
      return tidy([who, `*${source.title.replace(/\.$/, "")}*,`, source.edition ? `${source.edition} ed.` : "", source.publisherPlace ? `${source.publisherPlace}:` : "", source.publisher ? `${source.publisher},` : "", source.year ? `${source.year}.` : "", doi ? `https://doi.org/${doi}.` : source.url ? `${source.url}.` : ""]);
    }
    const date = source.year
      ? `${m >= 0 ? `${MONTHS_FULL[m]} ` : ""}${source.day ? `${Number(source.day)}, ` : ""}${source.year}`
      : "";
    return tidy([who, `\u201c${source.title.replace(/\.$/, "")}.\u201d`, source.containerTitle ? `${source.containerTitle}.` : "", date ? `${date}.` : "", source.url ? `${source.url}.` : ""]);
  }

  // IEEE
  const who = authorsIeee(authors);
  const titleQuoted = `\u201c${source.title.replace(/\.$/, "")},\u201d`;
  if (source.type === "journal") {
    return tidy([
      who ? `${who},` : "", titleQuoted,
      source.containerTitle ? `*${source.containerTitle}*,` : "",
      source.volume ? `vol. ${source.volume},` : "",
      source.issue ? `no. ${source.issue},` : "",
      source.pages ? `pp. ${pagesApa(source.pages)},` : "",
      source.year ? `${source.year},` : "",
      doi ? `doi: ${doi}.` : source.url ? `[Online]. Available: ${source.url}` : "",
    ]);
  }
  if (source.type === "book" || source.type === "chapter") {
    if (source.type === "chapter") {
      return tidy([
        who ? `${who},` : "", titleQuoted,
        `in *${source.containerTitle ?? ""}*,`,
        source.publisherPlace ? `${source.publisherPlace}:` : "",
        source.publisher ? `${source.publisher},` : "",
        source.year ? `${source.year},` : "",
        source.pages ? `pp. ${pagesApa(source.pages)}.` : "",
      ]);
    }
    return tidy([who ? `${who},` : "", `*${source.title.replace(/\.$/, "")}*,`, source.edition ? `${source.edition} ed.` : "", source.publisherPlace ? `${source.publisherPlace}:` : "", source.publisher ? `${source.publisher},` : "", source.year ? `${source.year}.` : ""]);
  }
  const date = source.year ? `${m >= 0 ? `${MONTHS_SHORT[m]} ` : ""}${source.day ? `${Number(source.day)}, ` : ""}${source.year}` : "";
  return tidy([who ? `${who},` : "", titleQuoted, source.containerTitle ? `${source.containerTitle},` : "", date ? `${date}.` : "", `[Online]. Available: ${source.url ?? ""}`]);
}

/** Required / recommended fields for the selected source type. */
export function citationChecklist(source: CitationSource): { missing: string[]; recommended: string[] } {
  const missing: string[] = [];
  const recommended: string[] = [];
  const need = (value: string | undefined, label: string) => {
    if (!value || !value.trim()) missing.push(label);
  };
  need(source.title, "Title");
  if ((source.authors ?? []).length === 0) missing.push("Author");
  if (!source.year) missing.push("Year");
  if (source.type === "journal") {
    need(source.containerTitle, "Journal name");
    need(source.volume, "Volume");
    need(source.pages, "Pages");
    if (!source.doi && !source.url) recommended.push("DOI or URL");
  } else if (source.type === "book") {
    need(source.publisher, "Publisher");
  } else if (source.type === "chapter") {
    need(source.containerTitle, "Book title");
    need(source.publisher, "Publisher");
    need(source.pages, "Pages");
  } else {
    need(source.containerTitle, "Website name");
    need(source.url, "URL");
    if (!source.accessed) recommended.push("Access date");
  }
  return { missing, recommended };
}
