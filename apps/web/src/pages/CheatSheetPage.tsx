import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, ArrowRight, BookOpen, Check, ChevronDown, ChevronUp, FileText, Info, Loader2,
  NotebookPen, Plus, Printer, Save, Search, Sigma, Sparkles, Trash2, X, Layers, Pencil,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import {
  Button, Card, ConfirmDialog, ErrorState, InlineNotice, LoadingState, PageHeader, Pill, ProgressBar,
  SectionTitle,
} from "../components/ui";
import { Markdown } from "../components/Markdown";
import { cn, stripHtml, timeAgo, uid } from "../lib/utils";

/* ------------------------------- Types ------------------------------- */

type PresetId = "full" | "half" | "card";
type ItemKind = "formula" | "definition" | "fact" | "heading";

interface SheetItem { id: string; kind: ItemKind; text: string; sourceNoteId?: string }
interface CheatSheet {
  id: string;
  title: string;
  preset: PresetId;
  items: SheetItem[];
  noteIds: string[];
  updatedAt: string;
}
interface CheatData { sheets: CheatSheet[]; activeId: string | null }
interface NoteSummary {
  id: string; title: string; contentHtml: string; template: string; updatedAt: string; wordCount?: number;
}

/* ------------------------------ Constants ---------------------------- */

const PRESETS: Record<PresetId, { label: string; hint: string; ratio: string; capacity: number; pageSize: string; margin: string; baseFont: string; previewMax: string }> = {
  full: { label: "Full page", hint: "Letter · 8.5 × 11 in · two columns", ratio: "8.5 / 11", capacity: 3900, pageSize: "8.5in 11in", margin: "0.35in", baseFont: "13px", previewMax: "max-w-[660px]" },
  half: { label: "Half page", hint: "5.5 × 8.5 in · one column", ratio: "5.5 / 8.5", capacity: 1850, pageSize: "5.5in 8.5in", margin: "0.25in", baseFont: "11.5px", previewMax: "max-w-[430px]" },
  card: { label: "Index card", hint: "5 × 3 in landscape · one column", ratio: "5 / 3", capacity: 520, pageSize: "5in 3in", margin: "0.15in", baseFont: "8.5px", previewMax: "max-w-[560px]" },
};

const PRESET_ORDER: PresetId[] = ["full", "half", "card"];
const KIND_META: Record<ItemKind, { label: string; tone: "primary" | "lemon" | "success" | "muted" }> = {
  formula: { label: "Formula", tone: "primary" },
  definition: { label: "Definition", tone: "lemon" },
  fact: { label: "Fact", tone: "success" },
  heading: { label: "Heading", tone: "muted" },
};

const KIND_WEIGHT: Record<ItemKind, number> = { formula: 1.75, definition: 1, fact: 1, heading: 0.7 };
const ITEM_OVERHEAD = 28;

const EMPTY_DATA: CheatData = { sheets: [], activeId: null };

const SHEET_CSS = `
.cs-sheet { background:#fbf8f0; color:#12151f; border:1px solid #d9d4c7; border-radius:8px; box-shadow:0 20px 44px -26px rgba(18,21,31,.4); padding:1.15rem 1.25rem; overflow:hidden; display:flex; flex-direction:column; width:100%; margin-inline:auto; font-size:calc(var(--cs-base, 13px) * var(--cs-scale, 1)); line-height:1.32; font-family:"DM Sans Variable","DM Sans",system-ui,sans-serif; }
.cs-sheet[data-preset="full"] { --cs-base: 13px; }
.cs-sheet[data-preset="half"] { --cs-base: 11.5px; }
.cs-sheet[data-preset="card"] { --cs-base: 8.5px; padding:0.7rem 0.8rem; }
.cs-sheet-head { display:flex; align-items:baseline; justify-content:space-between; gap:1em; border-bottom:2px solid #12151f; padding-bottom:.35em; margin-bottom:.55em; }
.cs-sheet-title { font-family:"Instrument Serif",Georgia,serif; font-size:1.65em; line-height:1.05; font-weight:400; }
.cs-sheet-head-meta { font-size:.68em; font-weight:700; letter-spacing:.12em; text-transform:uppercase; color:#555b68; white-space:nowrap; }
.cs-sheet-body { flex:1; min-height:0; overflow:hidden; }
.cs-sheet[data-preset="full"] .cs-sheet-body { column-count:2; column-gap:1.4em; }
.cs-item { break-inside:avoid; margin:0 0 .42em; }
.cs-item-formula { font-size:.95em; }
.cs-item-formula .katex-display { margin:.08em 0; text-align:left; }
.cs-item-formula .katex-display > .katex { text-align:left; white-space:normal; }
.cs-item-formula .katex { font-size:1.02em; }
.cs-item-definition strong { font-weight:800; }
.cs-item-heading { font-size:.92em; font-weight:800; text-transform:uppercase; letter-spacing:.08em; border-bottom:1px solid rgba(18,21,31,.35); padding-bottom:.08em; margin-top:.5em; margin-bottom:.18em; }
.cs-sheet-foot { margin-top:.35em; padding-top:.25em; border-top:1px solid #d9d4c7; display:flex; justify-content:space-between; gap:1em; font-size:.66em; color:#555b68; }
`;

/* ----------------------------- Normalizing --------------------------- */

function normalizeKind(value: unknown): ItemKind {
  return value === "formula" || value === "definition" || value === "fact" || value === "heading" ? value : "fact";
}
function normalizePreset(value: unknown): PresetId {
  return value === "half" || value === "card" ? value : "full";
}
function normalizeSheet(raw: Partial<CheatSheet>): CheatSheet {
  return {
    id: String(raw.id ?? uid("sht")),
    title: String(raw.title ?? "Untitled cheat sheet"),
    preset: normalizePreset(raw.preset),
    noteIds: Array.isArray(raw.noteIds) ? raw.noteIds.map(String) : [],
    items: Array.isArray(raw.items)
      ? raw.items.map((item, index) => ({ id: String(item?.id ?? `it-${index}-${uid("i")}`), kind: normalizeKind(item?.kind), text: String(item?.text ?? ""), sourceNoteId: item?.sourceNoteId ? String(item.sourceNoteId) : undefined }))
      : [],
    updatedAt: String(raw.updatedAt ?? new Date().toISOString()),
  };
}
function normalizeData(raw: unknown): CheatData {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<CheatData>;
  const sheets = Array.isArray(value.sheets) ? value.sheets.filter(Boolean).map((sheet) => normalizeSheet(sheet as Partial<CheatSheet>)) : [];
  return { sheets, activeId: typeof value.activeId === "string" && sheets.some((sheet) => sheet.id === value.activeId) ? value.activeId : sheets[0]?.id ?? null };
}

/* ------------------------------ Extraction --------------------------- */

function htmlToLines(html: string): string[] {
  if (!html) return [];
  if (typeof DOMParser === "undefined") return stripHtml(html).split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style").forEach((node) => node.remove());
  doc.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
  doc.querySelectorAll("p, h1, h2, h3, h4, li, tr, blockquote, pre, div").forEach((node) => node.append("\n"));
  return (doc.body.textContent ?? "")
    .replace(/\u00a0/g, " ")
    .split(/\n+/)
    .map((line) => line.replace(/^[\s•*\-–—]+/, "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function extractHeadings(html: string): string[] {
  if (!html || typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  return Array.from(doc.querySelectorAll("h1, h2, h3, h4"))
    .map((node) => (node.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter((text) => text.length >= 2 && text.length <= 90);
}

function normalizeKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

const FORMULA_LINE = /^[A-Za-z0-9\s\\^_+\-*/=().,%[\]{}|√∑∫πΔθαβγλμΩ≤≥≈≠→∞ ]+$/;

/** Pull formulas, key terms, and facts out of a note's HTML. */
function extractFromNote(note: NoteSummary): { items: Omit<SheetItem, "id">[]; count: number } {
  const rawLines = htmlToLines(note.contentHtml);
  const text = rawLines.join("\n");
  const formulas: string[] = [];
  const addFormula = (value: string) => {
    const clean = value.replace(/\s+/g, " ").trim();
    if (!clean || clean.length > 160) return;
    if (!formulas.some((existing) => normalizeKey(existing) === normalizeKey(clean))) formulas.push(clean);
  };

  // 1. Formulas wrapped in $...$ or $$...$$ (what the notes editor stores).
  let leftover = text;
  for (const match of Array.from(text.matchAll(/\$\$([^$\n]{1,160})\$\$/g))) { addFormula(match[1]); leftover = leftover.replace(match[0], " "); }
  for (const match of Array.from(leftover.matchAll(/\$([^$\n]{1,120})\$/g))) { addFormula(match[1]); leftover = leftover.replace(match[0], " "); }

  const plainLines = leftover.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const headings = extractHeadings(note.contentHtml);
  const headingKeys = new Set(headings.map(normalizeKey));

  // 2. Plain equation-like lines (e.g. "F = m a" or "z = (x - μ) / σ").
  for (const line of plainLines) {
    if (formulas.length >= 6) break;
    if (line.length < 3 || line.length > 64) continue;
    if (!line.includes("=") || /https?:|www\.|@/.test(line)) continue;
    if (!FORMULA_LINE.test(line) || /\b(the|this|that|which|because|when|where|is a|are a|means)\b/i.test(line)) continue;
    addFormula(line);
  }
  const formulaKeys = new Set(formulas.map(normalizeKey));

  // 3. Definitions: "Term: definition" and "Term — definition", or "Term is/means ...".
  const definitions: { term: string; rest: string; line: string }[] = [];
  for (const line of plainLines) {
    if (definitions.length >= 8) break;
    if (line.length < 14 || line.length > 280) continue;
    if (headingKeys.has(normalizeKey(line)) || /https?:|www\./.test(line)) continue;
    if (formulaKeys.has(normalizeKey(line))) continue;
    let match = line.match(/^([A-Z][A-Za-z0-9 ()/'’-]{1,36}?)\s*[:—–]\s+(.{8,220})$/);
    if (!match) {
      const isMatch = line.match(/^([A-Z][A-Za-z0-9 ()/'’-]{1,30}?)\s+(?:is|are|means|refers to|describes)\s+(.{14,220})$/);
      if (isMatch && !/\b(this|that|it|there|which|what|who)\b/i.test(isMatch[1])) match = [line, isMatch[1], `${isMatch[2]}`];
    }
    if (match) {
      const term = match[1].trim();
      const rest = match[2].trim();
      if (term.split(/\s+/).length > 5) continue;
      if (!/^[A-Za-z]/.test(term)) continue;
      if (definitions.some((item) => normalizeKey(item.term) === normalizeKey(term))) continue;
      definitions.push({ term, rest, line });
    }
  }
  const definitionLines = new Set(definitions.map((item) => normalizeKey(item.line)));

  // 4. Facts: short standalone sentences that carry a date, number, cause, or rule.
  const facts: string[] = [];
  for (const line of plainLines) {
    if (facts.length >= 6) break;
    const key = normalizeKey(line);
    if (key.length < 28 || line.length > 170) continue;
    if (headingKeys.has(key) || definitionLines.has(key) || formulaKeys.has(key)) continue;
    if (/https?:|www\.|\$\$|\$[^$]+\$/.test(line)) continue;
    if (line.endsWith("?")) continue;
    if (!/\b(\d|because|therefore|must|always|never|first|second|third|law|rule|checkpoint|phase|stage|key|important|note|remember|example|for instance|results? in|causes?|leads? to|depends? on)\b/i.test(line)) continue;
    if (facts.some((fact) => normalizeKey(fact) === key)) continue;
    facts.push(line);
  }

  const items: Omit<SheetItem, "id">[] = [];
  headings.slice(0, 3).forEach((heading) => items.push({ kind: "heading", text: heading, sourceNoteId: note.id }));
  formulas.slice(0, 6).forEach((formula) => items.push({ kind: "formula", text: formula, sourceNoteId: note.id }));
  definitions.slice(0, 6).forEach((def) => items.push({ kind: "definition", text: `${def.term}: ${def.rest}`, sourceNoteId: note.id }));
  facts.slice(0, 5).forEach((fact) => items.push({ kind: "fact", text: fact, sourceNoteId: note.id }));

  const totalFound = headings.slice(0, 3).length + formulas.slice(0, 6).length + definitions.slice(0, 6).length + facts.slice(0, 5).length;
  return { items, count: totalFound };
}

function usageOf(items: SheetItem[]): number {
  return items.reduce((sum, item) => {
    const text = item.text.trim();
    if (!text) return sum;
    return sum + text.length * KIND_WEIGHT[item.kind] + ITEM_OVERHEAD;
  }, 0);
}

/* ------------------------------- Display ----------------------------- */

function splitDefinition(text: string): { term: string; rest: string } | null {
  const match = text.match(/^([^:]{2,60}):\s+(.+)$/);
  if (!match) return null;
  return { term: match[1].trim(), rest: match[2].trim() };
}

function SheetItemView({ item }: { item: SheetItem }) {
  const text = item.text.trim();
  if (item.kind === "heading") return <h3 className="cs-item cs-item-heading">{text}</h3>;
  if (item.kind === "formula") {
    const clean = text.replace(/^\$\$?|\$\$?$/g, "").trim();
    return (
      <div className="cs-item cs-item-formula">
        <Markdown>{`$$${clean}$$`}</Markdown>
      </div>
    );
  }
  if (item.kind === "definition") {
    const def = splitDefinition(text);
    return (
      <p className="cs-item cs-item-definition">
        {def ? <><strong>{def.term}:</strong> {def.rest}</> : text}
      </p>
    );
  }
  return <p className="cs-item">{text}</p>;
}

function niceDate(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/* ================================ PAGE =============================== */

export default function CheatSheetPage() {
  useDocumentTitle("Cheat sheets");
  const { toast } = useApp();
  const { data, loading, error, reload } = useApi<{ data: unknown; updatedAt: string | null }>("/api/state/cheatsheet");
  const notesApi = useApi<{ notes: NoteSummary[] }>("/api/notes");

  const [saved, setSaved] = useState<CheatData>(EMPTY_DATA);
  const [saveStatus, setSaveStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState("");
  const loadedRef = useRef(false);
  const savedRef = useRef(saved);
  const saveTimer = useRef<number | undefined>(undefined);
  savedRef.current = saved;

  // Draft sheet being edited (not stored in module state until Save).
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [preset, setPreset] = useState<PresetId>("full");
  const [items, setItems] = useState<SheetItem[]>([]);
  const [noteIds, setNoteIds] = useState<string[]>([]);
  const [draftDirty, setDraftDirty] = useState(false);
  const draftDirtyRef = useRef(false);
  draftDirtyRef.current = draftDirty;

  const [noteQuery, setNoteQuery] = useState("");
  const [notesOpen, setNotesOpen] = useState(true);
  const [pendingReplace, setPendingReplace] = useState<Omit<SheetItem, "id">[] | null>(null);
  const [pendingAction, setPendingAction] = useState<{ label: string; run: () => void } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CheatSheet | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  const loadSheet = useCallback((sheet: CheatSheet | null) => {
    setActiveId(sheet?.id ?? null);
    setTitle(sheet?.title ?? "");
    setPreset(sheet?.preset ?? "full");
    setItems(sheet ? sheet.items.map((item) => ({ ...item })) : []);
    setNoteIds(sheet ? [...sheet.noteIds] : []);
    setDraftDirty(false);
  }, []);

  useEffect(() => {
    if (loading || loadedRef.current) return;
    loadedRef.current = true;
    const normalized = normalizeData(data?.data);
    setSaved(normalized);
    const active = normalized.sheets.find((sheet) => sheet.id === normalized.activeId) ?? normalized.sheets[0] ?? null;
    loadSheet(active);
    setSaveStatus("saved");
  }, [data, loading, loadSheet]);

  const saveNow = useCallback(async (payload?: CheatData) => {
    window.clearTimeout(saveTimer.current);
    const body = payload ?? savedRef.current;
    setSaveStatus("saving");
    setSaveError("");
    try {
      await api("/api/state/cheatsheet", { method: "PUT", body: { data: body } });
      setSaveStatus("saved");
    } catch (err) {
      const message = errorMessage(err);
      setSaveError(message || "Could not save.");
      setSaveStatus("error");
    }
  }, []);

  const commitSaved = useCallback((next: CheatData) => {
    savedRef.current = next;
    setSaved(next);
    setSaveStatus("dirty");
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { void saveNow(next); }, 250);
  }, [saveNow]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (draftDirtyRef.current || saveStatus === "dirty" || saveStatus === "saving") {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.clearTimeout(saveTimer.current);
      if (saveStatus === "dirty" || saveStatus === "saving" || saveStatus === "error") {
        void api("/api/state/cheatsheet", { method: "PUT", body: { data: savedRef.current }, queue: true }).catch(() => {});
      }
    };
  }, [saveStatus]);

  const guardDirty = (label: string, run: () => void) => {
    if (!draftDirty) { run(); return; }
    setPendingAction({ label, run });
  };

  const markDraft = (updater: () => void) => {
    updater();
    setDraftDirty(true);
  };

  /* ------------------------------ Items ----------------------------- */
  const addItem = (kind: ItemKind) => markDraft(() => {
    const blank = kind === "formula" ? "E = mc^2" : kind === "definition" ? "Term: write the definition here" : kind === "heading" ? "Section heading" : "Write a key fact or rule";
    setItems((current) => [...current, { id: uid("itm"), kind, text: blank }]);
  });
  const patchItem = (id: string, patch: Partial<SheetItem>) => markDraft(() => setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item))));
  const removeItem = (id: string) => markDraft(() => setItems((current) => current.filter((item) => item.id !== id)));
  const moveItem = (index: number, direction: -1 | 1) => markDraft(() => {
    setItems((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  });

  /* --------------------------- Notes + build ------------------------ */
  const notes = notesApi.data?.notes ?? [];
  const filteredNotes = useMemo(() => {
    const q = noteQuery.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((note) => note.title.toLowerCase().includes(q) || stripHtml(note.contentHtml).toLowerCase().includes(q));
  }, [notes, noteQuery]);

  const toggleNote = (id: string) => markDraft(() => setNoteIds((current) => (current.includes(id) ? current.filter((noteId) => noteId !== id) : [...current, id])));

  const build = () => {
    const chosen = notes.filter((note) => noteIds.includes(note.id));
    if (chosen.length === 0) { toast("Select at least one note first.", "info"); return; }
    const collected: Omit<SheetItem, "id">[] = [];
    const seen = new Set<string>();
    chosen.forEach((note) => {
      const { items: extracted } = extractFromNote(note);
      extracted.forEach((item) => {
        const key = `${item.kind}|${normalizeKey(item.text)}`;
        if (seen.has(key)) return;
        seen.add(key);
        collected.push(item);
      });
    });
    // Keep the sheet close to one page: headings first, then formulas and definitions, then facts.
    const ordered = [
      ...collected.filter((item) => item.kind === "heading"),
      ...collected.filter((item) => item.kind === "formula"),
      ...collected.filter((item) => item.kind === "definition"),
      ...collected.filter((item) => item.kind === "fact"),
    ].slice(0, 36);
    if (ordered.length === 0) {
      toast("These notes are too short to extract items from. Add formulas, definitions (Term: meaning), or full sentences, or add items by hand.", "info");
      return;
    }
    const apply = () => {
      markDraft(() => {
        setItems(ordered.map((item) => ({ ...item, id: uid("itm") })));
        if (!title.trim()) setTitle(chosen.length === 1 ? `${chosen[0].title} — Cheat sheet` : `${chosen[0].title} + ${chosen.length - 1} more — Cheat sheet`);
      });
      const hasFormulas = ordered.some((item) => item.kind === "formula");
      const hasDefs = ordered.some((item) => item.kind === "definition");
      toast(`Built ${ordered.length} item${ordered.length === 1 ? "" : "s"} from ${chosen.length} note${chosen.length === 1 ? "" : "s"}.${!hasFormulas && !hasDefs ? " Tip: write formulas in $…$ and definitions as “Term: meaning” for better results." : ""}`, "success");
    };
    if (items.some((item) => item.text.trim())) setPendingReplace(ordered);
    else apply();
  };

  /* ------------------------------ Saving ---------------------------- */
  const saveDraft = () => {
    const cleanTitle = title.trim() || "Untitled cheat sheet";
    const cleanItems = items.map((item) => ({ ...item, text: item.text.trim() })).filter((item) => item.text.length > 0);
    if (cleanItems.length === 0) {
      toast("Add at least one item before saving your sheet.", "info");
      return;
    }
    const sheet: CheatSheet = { id: activeId ?? uid("sht"), title: cleanTitle, preset, items: cleanItems, noteIds, updatedAt: new Date().toISOString() };
    const existing = saved.sheets.some((entry) => entry.id === sheet.id);
    const nextSheets = existing ? saved.sheets.map((entry) => (entry.id === sheet.id ? sheet : entry)) : [sheet, ...saved.sheets];
    commitSaved({ sheets: nextSheets, activeId: sheet.id });
    setActiveId(sheet.id);
    setTitle(cleanTitle);
    setItems(cleanItems);
    setDraftDirty(false);
    toast(existing ? "Sheet saved." : "Sheet saved to your library.", "success");
  };

  const openSaved = (sheet: CheatSheet) => guardDirty("open another sheet", () => {
    loadSheet(sheet);
    if (saved.activeId !== sheet.id) commitSaved({ ...saved, activeId: sheet.id });
  });

  const newSheet = () => guardDirty("start a new sheet", () => {
    loadSheet(null);
    setNoteIds([]);
    if (saved.activeId !== null) commitSaved({ ...saved, activeId: null });
  });

  const confirmDeleteSheet = () => {
    if (!deleteTarget) return;
    const nextSheets = saved.sheets.filter((sheet) => sheet.id !== deleteTarget.id);
    const nextActive = saved.activeId === deleteTarget.id ? nextSheets[0]?.id ?? null : saved.activeId;
    commitSaved({ sheets: nextSheets, activeId: nextActive });
    if (activeId === deleteTarget.id) {
      const fallback = nextSheets.find((sheet) => sheet.id === nextActive) ?? null;
      loadSheet(fallback);
    }
    setDeleteTarget(null);
    toast("Saved sheet deleted.", "success");
  };

  /* ------------------------------ Metrics --------------------------- */
  const used = useMemo(() => usageOf(items), [items]);
  const capacity = PRESETS[preset].capacity;
  const fillPct = Math.round((used / capacity) * 100);
  const fitScale = Math.min(1, Math.max(0.58, capacity / Math.max(used, 1)));
  const overflow = used > capacity;
  const tight = used > capacity * 0.85;
  const nonEmptyItems = items.filter((item) => item.text.trim());

  /* ------------------------------- Print ---------------------------- */
  const printSheet = () => {
    if (nonEmptyItems.length === 0) { toast("Add at least one item before printing.", "info"); return; }
    const root = previewRef.current;
    if (!root) return;
    setSaveStatus((current) => current); // no-op; keeps function closure simple
    const cfg = PRESETS[preset];
    // Collect the page's styles so the print frame matches the preview (fonts, KaTeX, Tailwind).
    const styles = Array.from(document.querySelectorAll('style'))
      .map((node) => node.textContent ?? "")
      .filter(Boolean)
      .map((css) => `<style>${css}</style>`)
      .join("\n");
    const links = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .map((node) => (node as HTMLLinkElement).href)
      .filter(Boolean)
      .map((href) => `<link rel="stylesheet" href="${href}" />`)
      .join("\n");
    const printCss = `
      @page { size: ${cfg.pageSize}; margin: ${cfg.margin}; }
      html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      #print-root .cs-sheet { width: 100% !important; max-width: none !important; aspect-ratio: auto !important; min-height: 0 !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; padding: 0 !important; background: #fff !important; overflow: visible !important; margin: 0 !important; }
      #print-root .cs-sheet[data-preset="full"] .cs-sheet-body { column-count: 2; column-gap: 1.4em; }
      #print-root .cs-sheet[data-preset="half"] .cs-sheet-body, #print-root .cs-sheet[data-preset="card"] .cs-sheet-body { column-count: 1; }
      #print-root .cs-sheet-head-meta, #print-root .cs-sheet-foot { color: #555b68 !important; }
    `;
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.title = "Cheat sheet print frame";
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;";
    document.body.appendChild(frame);
    const cleanup = () => window.setTimeout(() => frame.remove(), 1500);
    frame.onload = () => {
      window.setTimeout(() => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
          cleanup();
        } catch {
          frame.remove();
          toast("Could not open the print dialog. Use your browser’s Print menu (Ctrl/Cmd + P) instead.", "danger");
        }
      }, 350);
    };
    const doc = frame.contentDocument;
    if (!doc) { frame.remove(); toast("Could not prepare the printable sheet.", "danger"); return; }
    doc.open();
    doc.write(`<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>${(title.trim() || "Cheat sheet").replace(/[<>]/g, "")}</title>${links}${styles}<style>${printCss}</style></head><body><div id="print-root">${root.innerHTML}</div></body></html>`);
    doc.close();
    toast("Opening the print dialog. Choose “Save as PDF” to keep the file.", "info");
  };

  /* ------------------------------ Render ---------------------------- */
  if ((loading || notesApi.loading) && !loadedRef.current) {
    return (
      <div>
        <div className="skeleton h-4 w-24" /><div className="skeleton mt-3 h-12 w-64" /><div className="skeleton mt-3 h-4 w-96 max-w-full" />
        <LoadingState rows={3} label="Loading cheat sheet maker" className="mt-6" />
      </div>
    );
  }
  if (error && !loadedRef.current) {
    return (
      <div>
        <PageHeader eyebrow="Study" title="Cheat sheet maker" description="Turn your notes into one clean page for exam day." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <style>{SHEET_CSS}</style>
      <PageHeader
        eyebrow="Study"
        title="Cheat sheet maker."
        description="Pick notes, and Blue Book pulls out formulas, definitions, headings, and key facts. Trim and edit the items, then print a one-page sheet sized for Letter, half page, or an index card."
        actions={
          <>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold" role="status" aria-live="polite">
              {saveStatus === "saving" ? <><Loader2 className="h-3 w-3 animate-spin text-muted" /><span className="text-muted">Saving library…</span></>
                : saveStatus === "error" ? <><AlertTriangle className="h-3 w-3 text-danger" /><span className="text-danger">{saveError || "Could not save library."}</span></>
                  : draftDirty ? <><span className="h-1.5 w-1.5 rounded-full bg-warning" /><span className="text-muted">Sheet has unsaved edits</span></>
                    : <><Check className="h-3 w-3 text-success" /><span className="text-muted">Library saved</span></>}
            </span>
            <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={newSheet}>New sheet</Button>
            <Button icon={<Save className="h-4 w-4" />} onClick={saveDraft}>Save sheet</Button>
          </>
        }
      />

      <div className="grid gap-5 xl:grid-cols-12">
        {/* ---------------------- Left: inputs & editor --------------- */}
        <div className="min-w-0 space-y-5 xl:col-span-7">
          {/* Notes picker */}
          <Card>
            <button type="button" className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left" aria-expanded={notesOpen} onClick={() => setNotesOpen((value) => !value)}>
              <span>
                <span className="section-label">Step 1 · Pick notes</span>
                <span className="mt-0.5 block text-[15px] font-bold text-ink">Build from your notebook</span>
              </span>
              <span className="flex items-center gap-2">
                {noteIds.length > 0 && <Pill tone="primary">{noteIds.length} selected</Pill>}
                {notesOpen ? <ChevronUp className="h-4 w-4 text-muted" aria-hidden="true" /> : <ChevronDown className="h-4 w-4 text-muted" aria-hidden="true" />}
              </span>
            </button>
            {notesOpen && (
              <div className="border-t border-line px-5 py-4">
                {notesApi.loading && !notesApi.data && <div className="space-y-2">{[0, 1, 2].map((index) => <div key={index} className="skeleton h-14 w-full" />)}</div>}
                {notesApi.error && !notesApi.data && <ErrorState message={notesApi.error} onRetry={notesApi.reload} />}
                {notesApi.data && notes.length === 0 && (
                  <div className="rounded-2xl border border-dashed border-line bg-paper/50 px-5 py-7 text-center">
                    <span className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-line bg-surface text-primary"><NotebookPen className="h-5 w-5" aria-hidden="true" /></span>
                    <p className="text-sm font-bold text-ink">No notes to build from yet</p>
                    <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Write a note with formulas in $…$ and definitions like “Mitosis: the process of…”, then come back here.</p>
                    <Link to="/notes?new=1" className="btn-primary btn-sm mt-4"><ArrowRight className="h-3.5 w-3.5" /> Write a note first</Link>
                  </div>
                )}
                {notesApi.data && notes.length > 0 && (
                  <>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <div className="relative flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
                        <label htmlFor="cheatsheet-note-search" className="sr-only">Search notes</label>
                        <input id="cheatsheet-note-search" value={noteQuery} onChange={(event) => setNoteQuery(event.target.value)} placeholder="Search notes by title or text…" className="input h-10 pl-9" />
                      </div>
                      <div className="flex gap-2">
                        <button type="button" className="btn-secondary btn-sm" onClick={() => markDraft(() => setNoteIds(filteredNotes.map((note) => note.id)))}>Select all shown</button>
                        {noteIds.length > 0 && <button type="button" className="btn-ghost btn-sm" onClick={() => markDraft(() => setNoteIds([]))}>Clear</button>}
                      </div>
                    </div>
                    {filteredNotes.length === 0 ? (
                      <p className="mt-3 rounded-xl bg-paper px-3.5 py-3 text-sm text-muted">No notes match “{noteQuery.trim()}”. <button type="button" className="link" onClick={() => setNoteQuery("")}>Clear search</button></p>
                    ) : (
                      <ul className="mt-3 max-h-[340px] space-y-1.5 overflow-y-auto pr-1">
                        {filteredNotes.map((note) => {
                          const checkedNote = noteIds.includes(note.id);
                          return (
                            <li key={note.id}>
                              <label className={cn("flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-2.5 transition", checkedNote ? "border-primary/40 bg-primary/[0.05]" : "border-line bg-paper/40 hover:border-primary/25")}>
                                <input type="checkbox" checked={checkedNote} onChange={() => toggleNote(note.id)} className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--primary))]" />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-semibold text-ink">{note.title}</span>
                                  <span className="mt-0.5 block text-[11px] text-muted">
                                    {note.wordCount ? `${note.wordCount} words · ` : ""}updated {timeAgo(note.updatedAt)}{note.template !== "blank" ? ` · ${note.template}` : ""}
                                  </span>
                                </span>
                                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-[11px] leading-relaxed text-muted">Blue Book looks for $…$ formulas, “Term: meaning” lines, headings, and short facts. You review everything before printing.</p>
                      <Button onClick={build} disabled={noteIds.length === 0} icon={<Sparkles className="h-4 w-4" />} className="shrink-0">Build sheet from {noteIds.length || "selected"} note{noteIds.length === 1 ? "" : "s"}</Button>
                    </div>
                  </>
                )}
              </div>
            )}
          </Card>

          {/* Sheet editor */}
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="section-label">Step 2 · Edit your sheet</p>
                <h2 className="mt-0.5 text-[15px] font-bold text-ink">{activeId ? "Editing a saved sheet" : "New sheet"}</h2>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Add an item">
                {(["formula", "definition", "fact", "heading"] as ItemKind[]).map((kind) => (
                  <button key={kind} type="button" onClick={() => addItem(kind)} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-primary/45 hover:text-primary">
                    <Plus className="h-3 w-3" aria-hidden="true" /> {KIND_META[kind].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="sheet-title" className="label">Sheet title</label>
                <input id="sheet-title" value={title} onChange={(event) => markDraft(() => setTitle(event.target.value.slice(0, 100)))} placeholder="e.g. Bio 201 — Cell cycle formulas & terms" className="input" maxLength={100} />
              </div>
              <div>
                <span className="label" id="preset-label">Paper size</span>
                <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-line bg-paper/40 p-1.5" role="group" aria-labelledby="preset-label">
                  {PRESET_ORDER.map((id) => (
                    <button key={id} type="button" onClick={() => markDraft(() => setPreset(id))} aria-pressed={preset === id} className={cn("rounded-lg px-2 py-2 text-xs font-bold transition", preset === id ? "bg-ink text-paper shadow-sm" : "text-muted hover:bg-surface hover:text-ink")}>
                      {PRESETS[id].label}
                    </button>
                  ))}
                </div>
                <p className="hint">{PRESETS[preset].hint}</p>
              </div>
            </div>

            {/* Items */}
            <div className="mt-5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ink">Items <span className="ml-1 rounded-full bg-ink/[0.07] px-2 py-0.5 text-[11px] font-bold text-muted">{nonEmptyItems.length}</span></h3>
                <span className="text-[11px] text-muted">Order here is the order on the sheet.</span>
              </div>
              {items.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line bg-paper/50 px-5 py-8 text-center">
                  <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-line bg-surface text-primary"><Layers className="h-5 w-5" aria-hidden="true" /></span>
                  <p className="text-sm font-bold text-ink">Nothing on the sheet yet</p>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">Select notes above and press “Build sheet”, or add a formula, definition, fact, or heading with the buttons at the top right. Every item is editable.</p>
                </div>
              ) : (
                <ol className="space-y-2.5">
                  {items.map((item, index) => (
                    <li key={item.id} className="rounded-2xl border border-line bg-paper/40 p-3">
                      <div className="flex items-start gap-2.5">
                        <span className="mt-1.5 w-4 shrink-0 text-center text-[11px] font-bold text-faint">{index + 1}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <label htmlFor={`item-kind-${item.id}`} className="sr-only">Item {index + 1} type</label>
                            <select id={`item-kind-${item.id}`} value={item.kind} onChange={(event) => patchItem(item.id, { kind: event.target.value as ItemKind })} className="rounded-lg border border-line bg-surface px-2 py-1 text-[11px] font-bold text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25">
                              {(Object.keys(KIND_META) as ItemKind[]).map((kind) => <option key={kind} value={kind}>{KIND_META[kind].label}</option>)}
                            </select>
                            {item.kind === "formula" && <span className="text-[10px] font-medium text-muted">LaTeX, no $ signs needed</span>}
                            {item.kind === "definition" && <span className="text-[10px] font-medium text-muted">Format: Term: meaning</span>}
                          </div>
                          <label htmlFor={`item-text-${item.id}`} className="sr-only">Item {index + 1} text</label>
                          <textarea
                            id={`item-text-${item.id}`}
                            value={item.text}
                            onChange={(event) => patchItem(item.id, { text: event.target.value })}
                            rows={item.kind === "heading" ? 1 : item.text.length > 110 ? 3 : 2}
                            maxLength={item.kind === "formula" ? 160 : 360}
                            className="input mt-2 min-h-0 resize-y bg-surface py-2 text-sm leading-relaxed"
                          />
                          {item.kind === "formula" && item.text.trim() && (
                            <div className="mt-2 overflow-x-auto rounded-lg border border-line bg-[#fbf8f0] px-3 py-2 text-[#12151f]">
                              <Markdown>{`$$${item.text.replace(/^\$\$?|\$\$?$/g, "")}$$`}</Markdown>
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col gap-0.5">
                          <button type="button" className="btn-icon h-7 w-7" aria-label={`Move item ${index + 1} up`} title="Move up" disabled={index === 0} onClick={() => moveItem(index, -1)}><ChevronUp className="h-3.5 w-3.5" /></button>
                          <button type="button" className="btn-icon h-7 w-7" aria-label={`Move item ${index + 1} down`} title="Move down" disabled={index === items.length - 1} onClick={() => moveItem(index, 1)}><ChevronDown className="h-3.5 w-3.5" /></button>
                          <button type="button" className="btn-icon h-7 w-7 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete item ${index + 1}`} title="Delete item" onClick={() => removeItem(item.id)}><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {/* Fit meter */}
            <div className={cn("mt-5 rounded-2xl border p-4", overflow ? "border-danger/30 bg-danger/[0.04]" : tight ? "border-warning/35 bg-warning/[0.07]" : "border-line bg-paper/40")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold text-ink">
                  {overflow || tight ? <AlertTriangle className={cn("h-4 w-4", overflow ? "text-danger" : "text-warning")} aria-hidden="true" /> : <Check className="h-4 w-4 text-success" aria-hidden="true" />}
                  Estimated space: {fillPct}% of one {PRESETS[preset].label.toLowerCase()}
                </span>
                {fitScale < 1 && <span className="text-[11px] font-semibold text-muted">Auto-shrink ×{fitScale.toFixed(2)} applied</span>}
              </div>
              <ProgressBar value={Math.min(100, fillPct)} tone={overflow ? "danger" : tight ? "lemon" : "success"} label={`Estimated page fill ${fillPct}%`} className="mt-2.5" />
              {overflow && (
                <p className="mt-2 text-xs leading-relaxed text-ink">
                  <strong className="font-semibold">This is probably longer than one {PRESETS[preset].label.toLowerCase()}.</strong> The preview has already shrunk the text to fit, but small text is hard to read. Remove or shorten items, or pick a larger paper size. Printing may still spill onto a second page.
                </p>
              )}
              {!overflow && tight && (
                <p className="mt-2 text-xs leading-relaxed text-muted">Getting full. Text will shrink slightly to keep it on one page; consider cutting a fact or two so it stays easy to read.</p>
              )}
              {!overflow && !tight && (
                <p className="mt-2 text-xs leading-relaxed text-muted">This estimate is based on text length. Formulas take extra vertical space. Always check the print preview before your exam.</p>
              )}
            </div>
          </Card>
        </div>

        {/* ---------------------- Right: preview & library ------------ */}
        <div className="min-w-0 space-y-5 xl:col-span-5">
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="section-label">Step 3 · Print preview</p>
                <h2 className="mt-0.5 text-[15px] font-bold text-ink">One page, ready for exam day</h2>
              </div>
              <Button onClick={printSheet} icon={<Printer className="h-4 w-4" />} disabled={nonEmptyItems.length === 0}>Print / Save PDF</Button>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">Opens your browser’s print dialog with only the sheet. Choose “Save as PDF” as the destination. Page size: {PRESETS[preset].hint.split(" · ").slice(0, 2).join(" · ")}.</p>

            <div className="mt-4 rounded-2xl bg-[#e9e4d8] p-3 sm:p-5">
              <div className={cn("mx-auto w-full", PRESETS[preset].previewMax)}>
                <div
                  ref={previewRef}
                  className="cs-sheet"
                  data-preset={preset}
                  style={{ aspectRatio: PRESETS[preset].ratio, ["--cs-scale" as string]: fitScale }}
                >
                  <div className="cs-sheet-head">
                    <p className="cs-sheet-title">{title.trim() || "Untitled cheat sheet"}</p>
                    <span className="cs-sheet-head-meta">{PRESETS[preset].label} · {nonEmptyItems.length} item{nonEmptyItems.length === 1 ? "" : "s"}</span>
                  </div>
                  <div className="cs-sheet-body">
                    {nonEmptyItems.length === 0 ? (
                      <div style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "0.4em", textAlign: "center", color: "#6b7180", border: "1px dashed #b9b4a6", borderRadius: "6px", padding: "1em" }}>
                        <Sigma aria-hidden="true" style={{ width: "1.8em", height: "1.8em" }} />
                        <p style={{ fontWeight: 700, color: "#12151f" }}>Your sheet preview appears here</p>
                        <p>Select notes above or add items to get started.</p>
                      </div>
                    ) : (
                      nonEmptyItems.map((item) => <SheetItemView key={item.id} item={item} />)
                    )}
                  </div>
                  <div className="cs-sheet-foot">
                    <span>{title.trim() ? "Blue Book cheat sheet" : "Blue Book"}</span>
                    <span>{nonEmptyItems.length > 0 ? `${fillPct}% estimated fill · ${overflow ? "may overflow" : "fits one page"}` : ""}</span>
                  </div>
                </div>
              </div>
            </div>
            {overflow && (
              <InlineNotice tone="warning" className="mt-3">
                <strong className="font-semibold">Heads up:</strong> the preview is very full. Printed output may run onto a second page. Trim items or switch to a larger preset before you rely on it.
              </InlineNotice>
            )}
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-dashed border-line bg-paper/50 px-3.5 py-2.5 text-[11px] leading-relaxed text-muted">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Check your professor’s rules on allowed reference sheets before you bring this to an exam. Some courses limit format, size, or handwriting.</span>
            </div>
          </Card>

          {/* Library */}
          <Card className="p-5 sm:p-6">
            <SectionTitle title="Saved sheets" description="Reopen a sheet to edit it, or start fresh." action={<span className="rounded-full bg-ink/[0.07] px-2.5 py-1 text-xs font-bold text-muted">{saved.sheets.length}</span>} />
            {saved.sheets.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-6 text-center">
                <BookOpen className="mx-auto mb-2 h-6 w-6 text-muted" aria-hidden="true" />
                <p className="text-sm font-semibold text-ink">No saved sheets yet</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">Press “Save sheet” when your sheet looks right. Saved sheets live in your account data and sync across devices.</p>
              </div>
            ) : (
              <ul className="space-y-2">
                {saved.sheets.map((sheet) => {
                  const active = sheet.id === activeId;
                  return (
                    <li key={sheet.id} className={cn("rounded-2xl border p-3.5", active ? "border-primary/40 bg-primary/[0.05]" : "border-line bg-paper/40")}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-ink">{sheet.title}</p>
                          <p className="mt-0.5 text-[11px] text-muted">{PRESETS[sheet.preset].label} · {sheet.items.length} item{sheet.items.length === 1 ? "" : "s"} · saved {niceDate(sheet.updatedAt)}</p>
                        </div>
                        {active && <Pill tone="primary" className="shrink-0">Open</Pill>}
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => openSaved(sheet)} icon={<Pencil className="h-3.5 w-3.5" />}>Open</Button>
                        <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete saved sheet ${sheet.title}`} title="Delete sheet" onClick={() => setDeleteTarget(sheet)}><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {/* ------------------------------ Modals ------------------------ */}
      <ConfirmDialog open={Boolean(pendingReplace)} onClose={() => setPendingReplace(null)} onConfirm={() => {
        if (!pendingReplace) return;
        const chosen = notes.filter((note) => noteIds.includes(note.id));
        const ordered = pendingReplace.slice(0, 36);
        markDraft(() => {
          setItems(ordered.map((item) => ({ ...item, id: uid("itm") })));
          if (!title.trim()) setTitle(chosen.length === 1 ? `${chosen[0].title} — Cheat sheet` : chosen.length > 1 ? `${chosen[0].title} + ${chosen.length - 1} more — Cheat sheet` : "Cheat sheet");
        });
        setPendingReplace(null);
        toast(`Built ${ordered.length} item${ordered.length === 1 ? "" : "s"}. Edit or remove anything that does not help.`, "success");
      }} title="Replace the items on this sheet?" confirmLabel="Use extracted items" tone="primary">
        <p>Your sheet already has {items.length} item{items.length === 1 ? "" : "s"}. Building from notes will replace them with {pendingReplace?.length ?? 0} extracted item{pendingReplace?.length === 1 ? "" : "s"}. Your title and paper size stay as they are. This cannot be undone.</p>
      </ConfirmDialog>

      <ConfirmDialog open={Boolean(pendingAction)} onClose={() => setPendingAction(null)} onConfirm={() => {
        const action = pendingAction;
        setPendingAction(null);
        if (action) action.run();
      }} title="Discard unsaved sheet edits?" confirmLabel="Discard and continue" tone="danger">
        <p>You have unsaved changes on this sheet. If you continue, those edits will be lost. Press “Save sheet” first if you want to keep them.</p>
      </ConfirmDialog>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={confirmDeleteSheet} title="Delete this saved sheet?" confirmLabel="Delete sheet">
        <p>“{deleteTarget?.title}” will be removed from your saved sheets. Any unsaved edits on it are lost too. This cannot be undone.</p>
      </ConfirmDialog>
    </div>
  );
}
