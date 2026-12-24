import { Router } from "express";
import { z } from "zod";
import { HttpError, asyncRoute, parseBody, requireUser } from "../auth";
import { getDb, nowIso } from "../db";
import type { CitationSource } from "@bluebook/shared";
import type { AuthedRequest } from "../types";

export const citationsRouter = Router();

function readCache(key: string): { source: CitationSource; cachedAt: string } | null {
  const row = getDb().prepare("SELECT payload_json, created_at FROM lookup_cache WHERE cache_key = ?").get(key) as { payload_json: string; created_at: string } | undefined;
  if (!row) return null;
  try {
    return { source: JSON.parse(row.payload_json).source ?? JSON.parse(row.payload_json), cachedAt: row.created_at };
  } catch {
    return null;
  }
}

function writeCache(key: string, source: CitationSource): void {
  getDb()
    .prepare("INSERT INTO lookup_cache (cache_key, payload_json, created_at) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, created_at = excluded.created_at")
    .run(key, JSON.stringify({ source }), nowIso());
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function cleanAuthorName(family?: string, given?: string, name?: string): { given?: string; family: string } | null {
  if (family) return { given: given || undefined, family };
  if (name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length === 1) return { family: parts[0] };
    return { given: parts.slice(0, -1).join(" "), family: parts[parts.length - 1] };
  }
  return null;
}

function parseDateParts(parts: unknown): { year?: string; month?: string; day?: string } {
  return {};
}

async function fetchJson(url: string, timeoutMs = 7000): Promise<unknown> {
  const response = await fetch(url, {
    headers: { "User-Agent": "BlueBookCitationLookup/1.0 (mailto:bluebook@example.edu)", Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Lookup service returned ${response.status}`);
  return response.json();
}

/* ------------------------------- DOI -------------------------------- */

async function lookupDoi(doi: string): Promise<CitationSource> {
  const raw = doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").trim();
  const data = (await fetchJson(`https://api.crossref.org/works/${encodeURIComponent(raw)}`)) as { message?: Record<string, unknown> } | null;
  if (!data?.message) throw new HttpError(404, "No record found for that DOI. Check the DOI or enter the details by hand.");
  const m = data.message;
  const typeRaw = String(m.type ?? "journal-article");
  const type: CitationSource["type"] = /book-chapter|book-part/.test(typeRaw) ? "chapter" : /^book$|monograph|reference-book/.test(typeRaw) ? "book" : "journal";
  const authorRows = Array.isArray(m.author) ? (m.author as { given?: string; family?: string; name?: string }[]) : [];
  const authors = authorRows.map((a) => cleanAuthorName(a.family, a.given, a.name)).filter(Boolean) as { given?: string; family: string }[];
  const title = Array.isArray(m.title) ? String(m.title[0] ?? "") : String(m.title ?? "");
  const container = Array.isArray(m["container-title"]) ? String(m["container-title"][0] ?? "") : String(m["container-title"] ?? "");
  const pickDate = (m["published-print"] ?? m["published-online"] ?? m.issued ?? m.created) as { "date-parts"?: number[][] } | undefined;
  const parts = pickDate?.["date-parts"]?.[0] ?? [];
  const year = parts[0] ? String(parts[0]) : "";
  const month = parts[1] ? MONTHS[Number(parts[1]) - 1] ?? String(parts[1]) : undefined;
  const day = parts[2] ? String(parts[2]) : undefined;
  return {
    type,
    authors,
    title: title || "Untitled",
    containerTitle: type === "chapter" ? container : type === "journal" ? container : undefined,
    publisher: type === "book" || type === "chapter" ? String(m.publisher ?? "") : undefined,
    publisherPlace: type === "book" || type === "chapter" ? String(m["publisher-location"] ?? "") : undefined,
    year: year || undefined, month, day,
    volume: m.volume ? String(m.volume) : undefined,
    issue: m.issue ? String(m.issue) : undefined,
    pages: m.page ? String(m.page) : undefined,
    doi: raw,
    url: m.URL ? String(m.URL) : `https://doi.org/${raw}`,
  };
}

/* ------------------------------- ISBN ------------------------------- */

async function lookupIsbn(isbnRaw: string): Promise<CitationSource> {
  const isbn = isbnRaw.replace(/[^0-9Xx]/g, "");
  if (!/^(?:\d{9}[\dXx]|\d{13})$/.test(isbn)) throw new HttpError(400, "Enter a 10- or 13-digit ISBN.");
  const data = (await fetchJson(`https://openlibrary.org/isbn/${encodeURIComponent(isbn)}.json`)) as Record<string, unknown> | null;
  if (!data) throw new HttpError(404, "No book found for that ISBN. Check the number or enter the details by hand.");
  const authorKeys = Array.isArray(data.authors) ? (data.authors as { key?: string }[]).map((a) => a.key).filter(Boolean) as string[] : [];
  const authors: { given?: string; family: string }[] = [];
  for (const key of authorKeys.slice(0, 8)) {
    try {
      const author = (await fetchJson(`https://openlibrary.org${key}.json`, 4000)) as { name?: string; personal_name?: string } | null;
      const name = author?.name || author?.personal_name;
      if (name) {
        const cleaned = cleanAuthorName(undefined, undefined, name);
        if (cleaned) authors.push(cleaned);
      }
    } catch {
      // Keep going with partial author data; the UI shows missing fields.
    }
  }
  const publishDate = String(data.publish_date ?? "");
  const yearMatch = publishDate.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  const dateMatch = publishDate.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\b/i);
  const publishers = Array.isArray(data.publishers) ? (data.publishers as unknown[]).map(String) : [];
  const places = Array.isArray(data.publish_places) ? (data.publish_places as unknown[]).map(String) : [];
  return {
    type: "book",
    authors,
    title: String(data.title ?? "Untitled"),
    containerTitle: undefined,
    publisher: publishers[0],
    publisherPlace: places[0],
    year: yearMatch?.[1],
    month: dateMatch?.[1],
    day: dateMatch?.[2],
    edition: data.edition_name ? String(data.edition_name) : undefined,
    isbn,
    url: `https://openlibrary.org/isbn/${isbn}`,
  };
}

citationsRouter.get(
  "/lookup",
  asyncRoute(async (req: AuthedRequest, res) => {
    requireUser(req);
    const doi = typeof req.query.doi === "string" ? req.query.doi.trim() : "";
    const isbn = typeof req.query.isbn === "string" ? req.query.isbn.trim() : "";
    if (!doi && !isbn) throw new HttpError(400, "Provide a DOI or an ISBN to look up.");
    const key = doi ? `doi:${doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").toLowerCase()}` : `isbn:${isbn.replace(/[^0-9Xx]/g, "")}`;
    const cached = readCache(key);
    try {
      const source = doi ? await lookupDoi(doi) : await lookupIsbn(isbn);
      writeCache(key, source);
      res.json({ source, cached: false, offline: false, cachedAt: null });
    } catch (error) {
      if (error instanceof HttpError && (error.status === 400 || error.status === 404)) throw error;
      // Network error, timeout, or lookup service outage: fall back to the cache when we have one.
      if (cached) {
        res.json({ source: cached.source, cached: true, offline: true, cachedAt: cached.cachedAt, warning: "The lookup service is unreachable, so this is the last saved copy of the metadata. Check it before you submit." });
        return;
      }
      throw new HttpError(503, "The citation lookup service is offline and this item is not in the local cache. You can still enter the details by hand.");
    }
  }),
);

/** Cache-only lookup used when the browser is offline. */
citationsRouter.get(
  "/lookup/cached",
  asyncRoute(async (req: AuthedRequest, res) => {
    requireUser(req);
    const key = String(req.query.key ?? "");
    if (!key) throw new HttpError(400, "Provide a cache key.");
    const cached = readCache(key);
    if (!cached) throw new HttpError(404, "Not in the offline cache yet. Look it up once while online.");
    res.json({ source: cached.source, cached: true, offline: false, cachedAt: cached.cachedAt });
  }),
);
