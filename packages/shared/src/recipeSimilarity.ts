/** Pure similarity rules for the generated recipe catalog. */
import type { Selection } from "./recipeEngine";
import { SAME_FOOD_FAMILIES } from "./recipeData";

/** The five main component ids of a selection, in base/protein/veg/sauce/topping order. */
function componentIdsForSelection(c: Selection): string[] {
  return [c.base.id, c.protein.id, c.veg.id, c.sauce.id, c.topping.id];
}

/**
 * Keys for every pair of main components. Two dishes share a key when they use
 * the same two components in the same slots, so any shared key means the dishes
 * have at least two of their five main components in common.
 */
export function componentPairKeys(c: Selection): string[] {
  const ids = componentIdsForSelection(c);
  const keys: string[] = [];
  for (let first = 0; first < ids.length; first += 1) {
    for (let second = first + 1; second < ids.length; second += 1) {
      keys.push(`${first}|${second}:${ids[first]}|${ids[second]}`);
    }
  }
  return keys;
}

/**
 * True when two parts of one dish use the same food in different forms, such as
 * cucumber and cucumber slices, or peanut butter and crushed peanuts. The
 * food-family list lives in recipeData.ts next to the components themselves.
 */
export function repeatsMainFood(c: Selection): boolean {
  const seen = new Set<string>();
  for (const id of componentIdsForSelection(c)) {
    for (const family of SAME_FOOD_FAMILIES[id] ?? []) {
      if (seen.has(family)) return true;
      seen.add(family);
    }
  }
  return false;
}

/** Normalized words in a recipe name; accents, case, and punctuation do not create false differences. */
export function recipeNameWords(name: string): string[] {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Keys for every version of a name with one word removed. */
export function nameDeletionKeys(words: string[]): string[] {
  return words.map((_, index) => words.filter((_, i) => i !== index).join(" "));
}

/**
 * True when a name is a duplicate of an accepted name or differs from one by
 * only one word (added, removed, or swapped).
 */
export function isNearRecipeName(
  words: string[],
  fullNameWords: ReadonlySet<string>,
  nearNameKeys: ReadonlySet<string>,
): boolean {
  const wordKey = words.join(" ");
  if (fullNameWords.has(wordKey) || nearNameKeys.has(wordKey)) return true;
  return nameDeletionKeys(words).some((variant) => fullNameWords.has(variant) || nearNameKeys.has(variant));
}
