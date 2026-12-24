/** Shared helpers for building generated recipes from component data. */
import type { Diet, Equipment, Ingredient, Recipe, RecipeStep } from "./food";
import {
  BASES, PROTEINS, VEGGIES, FRUITS, SAUCES, TOPPINGS, READY_PROTEIN_LIST, MICRO_PROTEIN_LIST,
  sp,
  type Allergen, type AnimalTag, type BaseItem, type CookMethod, type ProteinItem, type SauceItem, type Spec, type ToppingItem, type VegItem,
} from "./recipeData";

export interface Selection {
  base: BaseItem;
  protein: ProteinItem;
  veg: VegItem;
  sauce: SauceItem;
  topping: ToppingItem;
}

export interface BuiltRecipe {
  name: string;
  description: string;
  ingredients: Ingredient[];
  steps: RecipeStep[];
  storage: string;
  reheat: string;
  prepMinutes: number;
  cookMinutes: number;
  costPerServing: number;
  diets: Diet[];
  tags?: string[];
}

export interface RecipeFormat {
  id: string;
  label: string;
  cuisine: string;
  mealType: Recipe["mealType"];
  equipment: Equipment[];
  servings: number;
  prepMinutes: number;
  bases: BaseItem[];
  proteins: ProteinItem[];
  veggies: VegItem[];
  sauces: SauceItem[];
  toppings: ToppingItem[];
  build: (c: Selection) => BuiltRecipe;
}

const SALT = sp("salt", 0.2, "tsp", "Spices", 0.01);
const PEPPER = sp("black pepper", 0.08, "tsp", "Spices", 0.01);
const COOK_OIL = sp("vegetable oil", 0.4, "tbsp", "Oils", 0.04);

export const clean = (text: string) => text.replace(/\s+/g, " ").trim();
export const lowerFirst = (text: string) => (text ? text.charAt(0).toLowerCase() + text.slice(1) : text);

/** Add "a" or "an" before a phrase, based on the first letter. */
export function withArticle(phrase: string): string {
  const trimmed = phrase.trim();
  return `${/^[aeiou]/i.test(trimmed) ? "an" : "a"} ${trimmed}`;
}

/** Lowercase a sauce name with a noun, without repeating the noun when the name already ends with it. */
export function sauceWithNoun(name: string, noun: string): string {
  const lower = name.toLowerCase();
  return lower.endsWith(noun.toLowerCase()) ? lower : `${lower} ${noun}`;
}

/** Describe a sauce with a noun and the correct article. */
export function saucePhrase(name: string, noun: string): string {
  return withArticle(sauceWithNoun(name, noun));
}
const roundQty = (value: number) => Math.round(value * 100) / 100;

const VOLUME_TSP: Record<string, number> = { tsp: 1, tbsp: 3, cup: 48 };

/** Round scaled amounts to cook-friendly measures instead of tiny fractions. */
function friendlyQty(value: number, unit: string): number {
  const qty = Math.max(0, value);
  if (unit === "each" || unit === "clove") return Math.max(0.5, Math.round(qty * 2) / 2);
  if (unit === "tsp") return qty < 0.25 ? 0.125 : Math.max(0.25, Math.round(qty * 4) / 4);
  if (unit === "tbsp") return Math.max(0.5, Math.round(qty * 2) / 2);
  if (unit === "cup") return qty < 0.19 ? 0.125 : Math.max(0.25, Math.round(qty * 4) / 4);
  if (unit === "oz") return Math.max(0.5, Math.round(qty * 2) / 2);
  if (unit === "pouch" || unit === "can" || unit === "scoop") return Math.max(1, Math.round(qty));
  return Math.max(0.25, roundQty(qty));
}

/** Combine the same ingredient when two components use compatible volume units (for example ¼ cup + 1 tbsp parsley). */
function mergeByName(items: Ingredient[]): Ingredient[] {
  const out: Ingredient[] = [];
  const indexByName = new Map<string, number>();
  for (const item of items) {
    const key = item.name.toLowerCase();
    const at = indexByName.get(key);
    if (at === undefined) {
      indexByName.set(key, out.length);
      out.push({ ...item });
      continue;
    }
    const prev = out[at];
    const a = VOLUME_TSP[prev.unit];
    const b = VOLUME_TSP[item.unit];
    if (a && b) {
      const total = prev.qty * a + item.qty * b;
      const unit = prev.unit === "cup" || item.unit === "cup" ? "cup" : prev.unit === "tbsp" || item.unit === "tbsp" ? "tbsp" : "tsp";
      prev.unit = unit;
      prev.qty = total / VOLUME_TSP[unit];
    }
  }
  return out;
}

function proteinSpec(protein: ProteinItem): Spec {
  return { name: protein.name, qty: protein.qty, unit: protein.unit, aisle: protein.aisle, cost: protein.cost, allergens: protein.allergens, animal: protein.animal };
}

function vegSpec(veg: VegItem): Spec {
  return { name: veg.name, qty: veg.qty, unit: veg.unit, aisle: veg.aisle, cost: veg.cost, allergens: veg.allergens, animal: veg.animal };
}

export function baseCookText(base: BaseItem, method: CookMethod): string {
  return typeof base.cookText === "function" ? base.cookText(method) : base.cookText;
}

export function proteinText(protein: ProteinItem, method: "pan" | "pot" | "oven" | "micro" | "nocook"): string {
  const fallback = protein.prep;
  if (method === "pan") return protein.pan ?? fallback;
  if (method === "pot") return protein.pot ?? protein.pan ?? fallback;
  if (method === "oven") return protein.oven ?? protein.pan ?? fallback;
  if (method === "micro") return protein.micro ?? protein.noCook ?? fallback;
  return protein.noCook ?? fallback;
}

export function isRawMeat(protein: ProteinItem): boolean {
  return protein.raw && Boolean(protein.animal?.some((tag) => tag === "meat" || tag === "poultry" || tag === "fish" || tag === "shellfish"));
}

export function vegNoCook(veg: VegItem): string {
  return veg.noCook ?? veg.prep;
}

export function vegPan(veg: VegItem): string {
  if (veg.style === "dense") {
    return `Add the ${veg.name} to the pan in an even layer and cook 8–10 minutes, stirring every 2 minutes, until browned in spots and crisp-tender. Add 2 tablespoons of water and cover for the last 2 minutes if it is still firm.`;
  }
  if (veg.style === "leafy") {
    return `Add the ${veg.name} to the pan in handfuls and toss 2–3 minutes until just wilted; season with a pinch of salt and move it to a plate if you need the pan.`;
  }
  if (veg.style === "soft") {
    return `Add the ${veg.name} and cook 3–5 minutes, stirring often, until heated through and the moisture has mostly evaporated.`;
  }
  return `Add the ${veg.name} and cook 5–7 minutes, stirring every minute or so, until tender-crisp with light golden edges.`;
}

export function vegPot(veg: VegItem): string {
  if (veg.style === "leafy") return `Stir the ${veg.name} into the pot and cook 2–3 minutes until wilted and bright green.`;
  if (veg.style === "dense") return `Add the ${veg.name}, cover, and simmer 10–12 minutes, stirring once, until a fork pierces it easily.`;
  if (veg.style === "soft") return `Stir in the ${veg.name} and simmer 4–5 minutes until hot and tender.`;
  return `Add the ${veg.name} and simmer 6–8 minutes, stirring occasionally, until tender-crisp.`;
}

export function vegOven(veg: VegItem): string {
  if (veg.style === "leafy") return `Toss the ${veg.name} with a little oil and roast 8–10 minutes until crisp at the edges.`;
  if (veg.style === "dense") return `Spread the ${veg.name} on the hot pan and roast 22–28 minutes, turning halfway, until browned and tender.`;
  return `Spread the ${veg.name} on the hot pan and roast 15–20 minutes, turning halfway, until tender and caramelized at the edges.`;
}

export function vegMicro(veg: VegItem): string {
  if (veg.style === "dense") return `Put the ${veg.name} in a covered microwave-safe bowl with 1 tablespoon of water and microwave 4–5 minutes, stirring once, until tender when pierced with a fork.`;
  if (veg.style === "leafy") return `Put the ${veg.name} in a covered microwave-safe bowl with 1 teaspoon of water and microwave 1–2 minutes until wilted and hot.`;
  return `Put the ${veg.name} in a covered microwave-safe bowl with 1 teaspoon of water and microwave 2–3 minutes, stirring once, until hot and tender-crisp.`;
}

interface IngredientOptions {
  addOil?: boolean;
  extra?: Spec[];
  proteinQtyScale?: number;
  omitProtein?: boolean;
  omitVeg?: boolean;
  /** Sweet recipes skip black pepper. */
  pepper?: boolean;
}

export function ingredientsFor(c: Selection, servings: number, options: IngredientOptions = {}) {
  const specs: { spec: Spec; scale: number }[] = [];
  const add = (spec: Spec, scale = 1) => specs.push({ spec, scale });
  c.base.items.forEach((item) => add(item));
  if (!options.omitProtein) add(proteinSpec(c.protein), options.proteinQtyScale ?? 1);
  if (!options.omitVeg) add(vegSpec(c.veg));
  c.sauce.items.forEach((item) => add(item));
  c.topping.items.forEach((item) => add(item));
  (options.extra ?? []).forEach((item) => add(item));
  add(SALT);
  if (options.pepper !== false) add(PEPPER);
  if (options.addOil !== false) add(COOK_OIL);

  const merged = new Map<string, Ingredient>();
  const allergens = new Set<Allergen>();
  const animals = new Set<AnimalTag>();
  let cost = 0;
  for (const { spec, scale } of specs) {
    cost += spec.cost * scale;
    spec.allergens?.forEach((tag) => allergens.add(tag));
    spec.animal?.forEach((tag) => animals.add(tag));
    const qty = roundQty(spec.qty * scale * servings);
    const key = `${spec.name}|${spec.unit}`;
    const existing = merged.get(key);
    if (existing) existing.qty = roundQty(existing.qty + qty);
    else merged.set(key, { name: spec.name, qty, unit: spec.unit, aisle: spec.aisle });
  }
  const ingredients = mergeByName([...merged.values()]).map((item) => ({ ...item, qty: friendlyQty(item.qty, item.unit) }));
  return { ingredients, costPerServing: Math.round(cost * 100) / 100, diets: dietsFor(allergens, animals) };
}

export function dietsFor(allergens: Set<Allergen>, animals: Set<AnimalTag>): Diet[] {
  const landMeat = animals.has("meat") || animals.has("poultry");
  const anyMeat = landMeat || animals.has("fish") || animals.has("shellfish");
  const diets: Diet[] = [];
  if (!anyMeat) diets.push("vegetarian");
  if (animals.size === 0) diets.push("vegan");
  diets.push("halal");
  if (!animals.has("shellfish") && !(landMeat && animals.has("dairy"))) diets.push("kosher");
  if (!allergens.has("gluten")) diets.push("gluten_free");
  return diets;
}

export function rawNote(protein: ProteinItem): string {
  return isRawMeat(protein)
    ? ` Keep raw ${protein.name} on a separate board from the vegetables, and wash your hands, knife, cutting board, and counter with hot soapy water afterward.`
    : "";
}

export function prepStep(c: Selection, extra = ""): RecipeStep {
  return {
    text: clean(
      `Prep like a cook: ${lowerFirst(c.base.prep)}. ${c.veg.prep}. ${c.protein.prep}.${rawNote(c.protein)} Measure the sauce ingredients into a small bowl and set everything within reach so nothing overcooks while you look for a spoon.${extra ? ` ${extra}` : ""}`,
    ),
    minutes: 10,
  };
}

export function sauceStep(c: Selection, extra = ""): RecipeStep {
  const lower = c.sauce.name.toLowerCase();
  const label = /\b(broth|sauce|dressing|glaze)$/.test(lower) ? lower : `${lower} sauce`;
  return {
    text: clean(`Mix the ${label}: ${c.sauce.mix}${extra ? ` ${extra}` : ""}`),
    minutes: 4,
  };
}

/** Common taste, serve, and storage steps. */
export function finishSteps(serveText: string, storage: string, reheat: string, options: { hot?: boolean; tasteText?: string } = {}): RecipeStep[] {
  const hot = options.hot !== false;
  return [
    {
      text: clean(
        options.tasteText ??
          "Taste and adjust: Taste a spoonful before serving. Add a pinch of salt if the flavors feel flat, a squeeze of lemon or lime if it needs brightness, and a pinch of chili flakes or hot sauce if you want more heat. If the sauce is too thick, stir in water one tablespoon at a time.",
      ),
    },
    { text: clean(`Serve: ${serveText}`) },
    {
      text: clean(
        hot
          ? `Cool and store: Let leftovers cool uncovered for 20–30 minutes (never leave them at room temperature for more than 2 hours), then pack into shallow airtight containers. ${storage} ${reheat}`
          : `Store: ${storage} ${reheat}`,
      ),
    },
  ];
}

export const READY = READY_PROTEIN_LIST.filter((item) => item.noCook);
export const MICRO_READY = MICRO_PROTEIN_LIST.filter((item) => item.micro || item.noCook);

/* Frequently used groups. */
export const GREENS_BASES = [BASES["mixed-greens"], BASES["baby-spinach"], BASES["shredded-kale"], BASES["slaw-mix"], BASES.romaine];
export const RAW_VEGGIES = [VEGGIES["bell-pepper"], VEGGIES.zucchini, VEGGIES.spinach, VEGGIES.kale, VEGGIES.carrots, VEGGIES["snap-peas"], VEGGIES.cabbage, VEGGIES["cherry-tomatoes"], VEGGIES.onion, VEGGIES.cucumber, VEGGIES.radish];
export const FRUIT_ITEMS = FRUITS;
export const SAUCE = (id: string): SauceItem => SAUCES[id];
export const TOPPING = (id: string): ToppingItem => TOPPINGS[id];
export const VEG = (id: string): VegItem => VEGGIES[id];
export const PROTEIN = (id: string): ProteinItem => PROTEINS[id];

export const BOOSTS: ProteinItem[] = [
  {
    id: "whey", title: "Vanilla Protein", name: "vanilla protein powder", unit: "scoop", qty: 0.5, aisle: "Supplements", cost: 0.65,
    raw: false, allergens: ["dairy"], animal: ["dairy"], prep: "Measure the protein powder into a small cup and crush any lumps with the back of a spoon",
    noCook: "Whisk the protein powder into the yogurt or milk until smooth; if it clumps, add a splash of milk and stir again.",
    micro: "Whisk the protein powder with 2 tablespoons of milk first, then stir it into the hot oats so it stays smooth.",
  },
  {
    id: "peanut-butter", title: "Peanut Butter", name: "peanut butter", unit: "tbsp", qty: 1, aisle: "Spreads", cost: 0.16,
    raw: false, allergens: ["peanut"], prep: "Stir the peanut butter well if the oil has separated on top",
    noCook: "Spoon the peanut butter into the bowl and swirl it through for salty richness.",
    micro: "Spoon the peanut butter on top of the hot oats and let it melt for 30 seconds before swirling.",
  },
  {
    id: "sunflower-butter", title: "Sunflower Butter", name: "sunflower seed butter", unit: "tbsp", qty: 1, aisle: "Spreads", cost: 0.24,
    raw: false, prep: "Stir the sunflower seed butter until smooth and creamy",
    noCook: "Spoon the sunflower seed butter into the bowl and swirl it through for a nut-free creamy richness.",
    micro: "Spoon the sunflower seed butter over the hot oats and let it melt for 30 seconds before swirling.",
  },
  {
    id: "chia-boost", title: "Chia Seeds", name: "chia seeds", unit: "tbsp", qty: 1.5, aisle: "Breakfast", cost: 0.28,
    raw: false, prep: "Measure the chia seeds and break up any clumps with your fingers",
    noCook: "Stir the chia seeds in and wait 2 minutes, then stir again so they do not clump.",
    micro: "Stir the chia seeds into the oats after cooking and let the bowl stand 2 minutes to thicken.",
  },
];

export const DIP_ADDINS: ProteinItem[] = [
  {
    id: "dip-cottage", title: "Cottage Cheese", name: "low-fat cottage cheese", unit: "cup", qty: 0.25, aisle: "Dairy", cost: 0.24,
    raw: false, allergens: ["dairy"], animal: ["dairy"], prep: "Drain any watery liquid from the cottage cheese",
    noCook: "Mash the cottage cheese into the base for extra protein and a creamy texture.",
  },
  {
    id: "dip-tuna", title: "Tuna", name: "canned tuna", unit: "can", qty: 0.25, aisle: "Canned goods", cost: 0.38,
    raw: false, allergens: ["fish"], animal: ["fish"], prep: "Drain the tuna well and flake it with a fork, checking for small bones",
    noCook: "Fold the flaked tuna through the dip gently so it stays in tender pieces.",
  },
  {
    id: "dip-salmon", title: "Salmon", name: "canned salmon", unit: "can", qty: 0.25, aisle: "Canned goods", cost: 0.52,
    raw: false, allergens: ["fish"], animal: ["fish"], prep: "Drain the salmon and remove any skin and bones, then flake it gently",
    noCook: "Fold the flaked salmon through the dip gently so it stays in tender pieces.",
  },
  {
    id: "dip-edamame", title: "Edamame", name: "cooked shelled edamame", unit: "cup", qty: 0.5, aisle: "Frozen", cost: 0.33,
    raw: false, allergens: ["soy"], prep: "Thaw the shelled edamame under warm water, drain it well, and pat dry",
    noCook: "Fold the edamame into the dip; mash a few pieces to thicken it and leave the rest whole for texture.",
  },
  {
    id: "dip-paneer", title: "Paneer", name: "paneer", unit: "oz", qty: 1, aisle: "Refrigerated", cost: 0.34,
    raw: false, allergens: ["dairy"], animal: ["dairy"], prep: "Crumble the paneer with your fingers into small pieces",
    noCook: "Fold the crumbled paneer into the dip for soft, milky pockets of protein.",
  },
];

export const DIP_VEGGIES = [VEGGIES.cucumber, VEGGIES["cherry-tomatoes"], VEGGIES["bell-pepper"], VEGGIES.carrots, VEGGIES.radish];
