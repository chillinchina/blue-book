import fs from "node:fs";
import path from "node:path";

/**
 * Build the U.S. school list used by the profile school picker from the IPEDS
 * Institutional Characteristics (HD) directory.
 *
 * Source: https://nces.ed.gov/ipeds/datacenter/data/HD2024.zip (HD2024.csv, 2024-25 collection)
 * Usage: node scripts/build-us-schools.mjs path/to/HD2024.csv apps/web/src/data/usSchools.json
 *
 * Keeps every active institution in the 50 states, DC, and the U.S. territories,
 * except administrative/system offices (SECTOR 0). Each row becomes
 * [name, city, state, aliases?]. Duplicate name/city/state rows (separate
 * campuses with the same display name) are merged. A few common nicknames
 * that IPEDS does not list are added from EXTRA_ALIASES below.
 */

const csvPath = process.argv[2] ?? ".tmp-ipeds/HD2024.csv";
const outPath = process.argv[3] ?? "apps/web/src/data/usSchools.json";

const US_CODES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA",
  "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK",
  "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "DC",
  "PR", "GU", "VI", "AS", "MP",
]);

// Common nicknames that IPEDS does not list as an alias.
const EXTRA_ALIASES = {
  "The University of Alabama": ["Bama"],
  "University of California-Berkeley": ["Cal", "Berkeley"],
  "University of North Carolina at Chapel Hill": ["UNC"],
  "University of Georgia": ["UGA"],
  "Texas A&M University-College Station": ["TAMU"],
};

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function cleanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function cleanAliases(raw) {
  const value = cleanText(raw);
  if (!value || value === "-1" || value === "-2") return [];
  const seen = new Set();
  const out = [];
  for (const part of value.replace(/\|+/g, "  ").split(/\s{2,}/)) {
    const alias = cleanText(part);
    const key = alias.toLowerCase();
    if (alias.length < 2 || alias === "-1" || alias === "-2" || seen.has(key)) continue;
    seen.add(key);
    out.push(alias);
  }
  return out;
}

function addAliases(target, additions) {
  const seen = new Set(target.map((alias) => alias.toLowerCase()));
  for (const raw of additions) {
    const alias = cleanText(raw);
    const key = alias.toLowerCase();
    if (alias.length < 2 || seen.has(key)) continue;
    seen.add(key);
    target.push(alias);
  }
}

const raw = fs.readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "");
const [header, ...lines] = parseCsv(raw);
const column = (name) => {
  const index = header.indexOf(name);
  if (index < 0) throw new Error(`Missing IPEDS column: ${name}`);
  return index;
};
const COL = {
  name: column("INSTNM"),
  alias: column("IALIAS"),
  city: column("CITY"),
  state: column("STABBR"),
  sector: column("SECTOR"),
  active: column("CYACTIVE"),
};

const merged = new Map();
for (const line of lines) {
  if (!line.length || line.length === 1 && !line[0]) continue;
  if (line[COL.active] !== "1") continue;
  if (!US_CODES.has(line[COL.state])) continue;
  if (line[COL.sector] === "0") continue;
  const name = cleanText(line[COL.name]);
  const city = cleanText(line[COL.city]);
  const state = line[COL.state];
  if (!name || !city || !US_CODES.has(state)) continue;
  const key = `${name}\u0000${city}\u0000${state}`;
  const aliases = [];
  addAliases(aliases, [...cleanAliases(line[COL.alias]), ...(EXTRA_ALIASES[name] ?? [])]);
  const existing = merged.get(key);
  if (existing) {
    addAliases(existing.aliases, aliases);
  } else {
    merged.set(key, { name, city, state, aliases });
  }
}

const schools = [...merged.values()].sort((a, b) => {
  const byName = a.name.toLowerCase().localeCompare(b.name.toLowerCase(), "en");
  if (byName !== 0) return byName;
  const byState = a.state.localeCompare(b.state);
  if (byState !== 0) return byState;
  return a.city.toLowerCase().localeCompare(b.city.toLowerCase(), "en");
});

const rows = schools.map((school) => {
  const entry = [school.name, school.city, school.state];
  if (school.aliases.length > 0) entry.push(school.aliases.join(" | "));
  return `  ${JSON.stringify(entry)}`;
});

const output = `[\n${rows.join(",\n")}\n]\n`;
fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, output, "utf8");

const states = new Set(schools.map((school) => school.state));
console.log(`Wrote ${schools.length} schools across ${states.size} states/territories (${Buffer.byteLength(output)} bytes) to ${outPath}`);
