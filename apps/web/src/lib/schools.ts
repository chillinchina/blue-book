import rawSchools from "../data/usSchools.json";

/**
 * U.S. school directory for the profile school picker.
 *
 * Built from the federal IPEDS Institutional Characteristics directory
 * (HD2024, 2024-25 collection): every active college, university, community
 * college, and trade school in the 50 states, DC, and the U.S. territories,
 * except administrative/system offices. Regenerate with:
 *   node scripts/build-us-schools.mjs path/to/HD2024.csv apps/web/src/data/usSchools.json
 */

export interface UsSchool {
  name: string;
  city: string;
  state: string;
  aliases: string[];
  /** Value saved in the profile: the name, plus city and state when several schools share the name. */
  value: string;
}

type RawSchool = [string, string, string] | [string, string, string, string];

export const US_STATE_NAMES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado",
  CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky",
  LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota",
  OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
  SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont",
  VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  PR: "Puerto Rico", GU: "Guam", VI: "U.S. Virgin Islands", AS: "American Samoa", MP: "Northern Mariana Islands",
};

const ACRONYM_STOP_WORDS = new Set(["of", "the", "at", "and", "in", "for", "on", "to"]);

// Common short forms: "mt holyoke" should find Mount Holyoke, "st louis" should find Saint Louis.
const TOKEN_VARIANTS = new Map<string, string[]>([
  ["mt", ["mount"]],
  ["mount", ["mt"]],
  ["st", ["saint"]],
  ["saint", ["st"]],
  ["ft", ["fort"]],
  ["fort", ["ft"]],
]);

/** Lowercase, strip accents and punctuation, and turn "&" into "and" for search. */
export function normalizeSchoolText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenMatches(token: string, word: string): boolean {
  if (word.startsWith(token)) return true;
  const variants = TOKEN_VARIANTS.get(token);
  return Boolean(variants?.some((variant) => word.startsWith(variant)));
}

interface IndexedSchool {
  school: UsSchool;
  normName: string;
  normValue: string;
  nameWords: string[];
  acronym: string;
  normAliases: string[];
  words: string[];
}

const RAW = rawSchools as RawSchool[];
const nameCounts = new Map<string, number>();
for (const [name] of RAW) {
  const key = normalizeSchoolText(name);
  nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
}

const SCHOOLS: IndexedSchool[] = RAW.map(([name, city, state, alias]) => {
  const aliases = alias ? alias.split(" | ").map((item) => item.trim()).filter(Boolean) : [];
  const normName = normalizeSchoolText(name);
  const value = (nameCounts.get(normName) ?? 0) > 1 ? `${name} — ${city}, ${state}` : name;
  const nameWords = normName.split(" ").filter(Boolean);
  const stateName = US_STATE_NAMES[state] ?? state;
  const normAliases = aliases.map(normalizeSchoolText).filter(Boolean);
  const acronym = nameWords.filter((word) => !ACRONYM_STOP_WORDS.has(word)).map((word) => word[0]).join("");
  const words = [
    ...nameWords,
    ...normAliases.flatMap((item) => item.split(" ")),
    ...normalizeSchoolText(city).split(" "),
    ...normalizeSchoolText(stateName).split(" "),
    state.toLowerCase(),
    acronym,
  ].filter(Boolean);
  return {
    school: { name, city, state, aliases, value },
    normName,
    normValue: normalizeSchoolText(value),
    nameWords,
    acronym,
    normAliases,
    words,
  };
});

/** Every school in the directory, sorted A–Z by name. */
export const US_SCHOOLS: readonly UsSchool[] = SCHOOLS.map((entry) => entry.school);

export const US_SCHOOL_COUNT = SCHOOLS.length;

function scoreSchool(entry: IndexedSchool, query: string, tokens: string[]): number {
  if (query === entry.normValue) return 0;
  if (entry.normAliases.some((alias) => alias === query)) return 1;
  if (entry.acronym === query) return 2;
  if (entry.normName.startsWith(query)) return 3;
  if (entry.normAliases.some((alias) => alias.startsWith(query))) return 4;
  if (tokens.length === 1 && entry.acronym.startsWith(query)) return 4;
  if (tokens.every((token) => entry.nameWords.some((word) => tokenMatches(token, word)))) return 5;
  return 6;
}

export interface SchoolSearchResult {
  schools: UsSchool[];
  /** Total matches before the display limit. */
  total: number;
}

/**
 * Find schools by name, nickname/acronym, city, state, or state name.
 * Every word in the query must match the start of a word in the school record.
 */
export function searchSchools(query: string, limit = 60): SchoolSearchResult {
  const normalized = normalizeSchoolText(query);
  const tokens = normalized ? normalized.split(" ") : [];
  const matches: { entry: IndexedSchool; score: number }[] = [];

  for (const entry of SCHOOLS) {
    if (tokens.length > 0 && !tokens.every((token) => entry.words.some((word) => tokenMatches(token, word)))) continue;
    matches.push({ entry, score: scoreSchool(entry, normalized, tokens) });
  }

  matches.sort(
    (a, b) =>
      a.score - b.score ||
      a.entry.normName.localeCompare(b.entry.normName, "en") ||
      a.entry.school.name.localeCompare(b.entry.school.name, "en"),
  );

  return {
    schools: matches.slice(0, Math.max(0, limit)).map(({ entry }) => entry.school),
    total: matches.length,
  };
}

const BY_VALUE = new Map<string, IndexedSchool>();
for (const entry of SCHOOLS) BY_VALUE.set(entry.normValue, entry);

/**
 * Resolve a saved or typed value to a directory school.
 * Accepts the full saved value (including "— City, ST" for shared names), a
 * unique official name, or a nickname/acronym that points to one school.
 * Plain names shared by several campuses return undefined.
 */
export function findSchool(value: string): UsSchool | undefined {
  const normalized = normalizeSchoolText(value);
  if (!normalized) return undefined;
  const byValue = BY_VALUE.get(normalized);
  if (byValue) return byValue.school;

  const byAlias = SCHOOLS.filter((entry) => entry.acronym === normalized || entry.normAliases.includes(normalized));
  return byAlias.length === 1 ? byAlias[0].school : undefined;
}
