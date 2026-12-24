/** Deterministic catalog of 136 extra diverse recipes built from the format modules. */
import type { Recipe } from "./food";
import type { BuiltRecipe, RecipeFormat, Selection } from "./recipeEngine";
import { componentPairKeys, isNearRecipeName, nameDeletionKeys, recipeNameWords, repeatsMainFood } from "./recipeSimilarity";
import { FORMATS_A } from "./recipeFormatsA";
import { FORMATS_B } from "./recipeFormatsB";
import { FORMATS_C } from "./recipeFormatsC";
import { FORMATS_D } from "./recipeFormatsD";

export const FORMATS: RecipeFormat[] = [...FORMATS_A, ...FORMATS_B, ...FORMATS_C, ...FORMATS_D];

/** Generated recipes are added to the 14 classics, for 150 built-in recipes in total. */
export const GENERATED_RECIPE_TARGET = 136;

const MIN_SCAN = 80;
const MAX_SCAN = 1200;

function gcd(a: number, b: number): number {
  let x = a;
  let y = b;
  while (y !== 0) {
    [x, y] = [y, x % y];
  }
  return x;
}

/** Walk every combination in a fixed, spread-out order so each part of the library is varied. */
function* selections(format: RecipeFormat, startOffset: number): Generator<Selection> {
  const bs = format.bases;
  const ps = format.proteins;
  const vs = format.veggies;
  const ss = format.sauces;
  const ts = format.toppings;
  const sizes = [bs.length, ps.length, vs.length, ss.length, ts.length];
  const total = sizes.reduce((product, size) => product * size, 1);
  let step = Math.max(1, Math.round(total * 0.6180339887));
  while (gcd(step, total) !== 1) step += 1;
  const start = ((startOffset % total) + total) % total;
  for (let count = 0; count < total; count += 1) {
    let rest = (start + count * step) % total;
    const ti = rest % sizes[4];
    rest = Math.floor(rest / sizes[4]);
    const si = rest % sizes[3];
    rest = Math.floor(rest / sizes[3]);
    const vi = rest % sizes[2];
    rest = Math.floor(rest / sizes[2]);
    const pi = rest % sizes[1];
    rest = Math.floor(rest / sizes[1]);
    const bi = rest % sizes[0];
    yield { base: bs[bi], protein: ps[pi], veg: vs[vi], sauce: ss[si], topping: ts[ti] };
  }
}

/** Remove a word repeated right next to itself, such as "Vanilla Vanilla". */
function tidyName(name: string): string {
  let out = name.replace(/\s+/g, " ").trim();
  let previous = "";
  while (out !== previous) {
    previous = out;
    out = out.replace(/\b([A-Za-z]+)\s+\1\b/gi, "$1");
  }
  return out;
}

interface PickerSlot {
  format: RecipeFormat;
  iterator: Generator<Selection>;
  usage: Array<Map<string, number>>;
  scanLimit: number;
  done: boolean;
}

const SCAN_DIVISOR = 16;

function componentIds(c: Selection): string[] {
  return [c.base.id, c.protein.id, c.veg.id, c.sauce.id, c.topping.id];
}

/** Reuse counts in priority order: sauce, protein, base, vegetable, topping. Lower is better. */
function reuseScore(slot: PickerSlot, c: Selection): number[] {
  const usage = componentIds(c).map((id, part) => slot.usage[part].get(id) ?? 0);
  return [usage[3], usage[1], usage[0], usage[2], usage[4]];
}

function compareReuse(a: number[], b: number[]): number {
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function hasFreshSauce(slot: PickerSlot): boolean {
  return slot.usage[3].size < slot.format.sauces.length;
}

let cached: Recipe[] | null = null;

/**
 * Build the generated recipe library once and reuse it. The result is deterministic:
 * every call returns the same 136 recipes in the same order. Each recipe has a
 * stable id built from its format and components. Any two generated recipes share
 * at most one of the five main components, so every dish changes almost every part,
 * no dish lists the same main food twice, and no two names are identical or differ
 * by only one word. Inside each format, the picker prefers a fresh sauce before
 * anything else and keeps looking until the sauce pool is used, then spreads
 * protein, base, vegetable, and topping across the format's other dishes.
 */
export function generateExtraRecipes(target = GENERATED_RECIPE_TARGET): Recipe[] {
  if (target === GENERATED_RECIPE_TARGET && cached) return cached;
  const slots: PickerSlot[] = FORMATS.map((format, index) => {
    const combinations =
      format.bases.length * format.proteins.length * format.veggies.length * format.sauces.length * format.toppings.length;
    return {
      format,
      iterator: selections(format, index * 41 + 7),
      usage: Array.from({ length: 5 }, () => new Map<string, number>()),
      scanLimit: Math.max(MIN_SCAN, Math.min(MAX_SCAN, Math.floor(combinations / SCAN_DIVISOR))),
      done: false,
    };
  });
  // The single snack format is visited twice per pass so snacks keep a fair share of the small catalog.
  const visitOrder = [...slots, ...slots.filter((slot) => slot.format.mealType === "snack")];
  const recipes: Recipe[] = [];
  const pairKeysSeen = new Set<string>();
  const fullNameWords = new Set<string>();
  const nearNameKeys = new Set<string>();
  while (recipes.length < target) {
    let progressed = false;
    for (const slot of visitOrder) {
      if (recipes.length >= target) break;
      if (slot.done) continue;
      let best: {
        c: Selection;
        pairKeys: string[];
        built: BuiltRecipe;
        recipeName: string;
        words: string[];
        score: number[];
      } | null = null;
      let rawScanned = 0;
      let next = slot.iterator.next();
      while (!next.done) {
        rawScanned += 1;
        const c = next.value;
        if (!repeatsMainFood(c)) {
          const score = reuseScore(slot, c);
          if (!best || compareReuse(score, best.score) < 0) {
            const pairKeys = componentPairKeys(c);
            if (!pairKeys.some((key) => pairKeysSeen.has(key))) {
              const built = slot.format.build(c);
              const recipeName = tidyName(built.name);
              const words = recipeNameWords(recipeName);
              if (!isNearRecipeName(words, fullNameWords, nearNameKeys)) {
                best = { c, pairKeys, built, recipeName, words, score };
                if (score.every((count) => count === 0)) break;
              }
            }
          }
        }
        const mustFindFreshSauce = best !== null && hasFreshSauce(slot) && best.score[0] > 0;
        if (best && rawScanned >= slot.scanLimit && !mustFindFreshSauce) break;
        next = slot.iterator.next();
      }
      if (!best) {
        slot.done = true;
        continue;
      }
      if (next.done) slot.done = true;
      const c = best.c;
      best.pairKeys.forEach((key) => pairKeysSeen.add(key));
      fullNameWords.add(best.words.join(" "));
      nameDeletionKeys(best.words).forEach((variant) => nearNameKeys.add(variant));
      componentIds(c).forEach((id, part) => {
        slot.usage[part].set(id, (slot.usage[part].get(id) ?? 0) + 1);
      });
      const built = best.built;
      const totalMinutes = built.prepMinutes + built.cookMinutes;
      const tags = Array.from(
        new Set([
          "generated",
          c.sauce.cuisine.toLowerCase(),
          ...(slot.format.servings >= 3 ? ["batch"] : []),
          ...(totalMinutes <= 25 ? ["quick"] : []),
          ...(built.tags ?? []),
        ]),
      );
      recipes.push({
        id: `gen-${slot.format.id}-${c.base.id}-${c.protein.id}-${c.veg.id}-${c.sauce.id}-${c.topping.id}`,
        name: best.recipeName,
        description: built.description,
        mealType: slot.format.mealType,
        diets: built.diets,
        equipment: [...slot.format.equipment],
        yieldServings: slot.format.servings,
        costPerServing: built.costPerServing,
        prepMinutes: built.prepMinutes,
        cookMinutes: built.cookMinutes,
        ingredients: built.ingredients,
        steps: built.steps,
        storage: built.storage,
        reheat: built.reheat,
        tags,
        builtIn: true,
      });
      progressed = true;
    }
    if (!progressed) throw new Error("Recipe catalog ran out of combinations before reaching the target.");
  }
  if (target === GENERATED_RECIPE_TARGET) cached = recipes;
  return recipes;
}
