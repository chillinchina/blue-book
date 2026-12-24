/** Cheap, dorm-friendly recipe library and meal-planning helpers. */
import { GENERATED_RECIPE_TARGET, generateExtraRecipes } from "./recipeCatalog";

export type Diet = "vegetarian" | "vegan" | "halal" | "kosher" | "gluten_free";
export type Equipment = "microwave" | "mini_fridge" | "hot_plate" | "full_kitchen" | "no_cook";

export interface Ingredient {
  name: string;
  qty: number;
  unit: string; // cup, tbsp, g, oz, each, can, etc.
  aisle?: string;
}

export interface RecipeStep {
  text: string;
  minutes?: number;
}

export interface Recipe {
  id: string;
  name: string;
  description: string;
  mealType: "breakfast" | "lunch" | "dinner" | "snack";
  diets: Diet[];
  equipment: Equipment[];
  yieldServings: number;
  costPerServing: number; // USD estimate
  prepMinutes: number;
  cookMinutes: number;
  ingredients: Ingredient[];
  steps: RecipeStep[];
  storage: string;
  reheat: string;
  tags: string[];
  builtIn?: boolean;
}

export interface PantryItem {
  id: string;
  name: string;
  qty: number;
  unit: string;
  expiresAt?: string | null;
}

export interface GroceryItem {
  name: string;
  qty: number;
  unit: string;
  aisle: string;
  checked?: boolean;
  fromRecipes?: string[];
}

export interface MealSlot {
  day: number; // 0..days-1
  meal: "breakfast" | "lunch" | "dinner" | "snack";
  recipeId: string;
  servings: number;
  batchId?: string;
}

const ing = (name: string, qty: number, unit: string, aisle: string): Ingredient => ({ name, qty, unit, aisle });

const CLASSIC_RECIPES: Recipe[] = [
  {
    id: "rice-bean-bowl", name: "Cilantro-Lime Rice & Bean Bowl",
    description: "The cheapest filling meal in this book. Make a pot of rice once and eat this for days.",
    mealType: "lunch", diets: ["vegetarian", "vegan", "halal", "kosher", "gluten_free"], equipment: ["full_kitchen", "hot_plate", "microwave", "mini_fridge"],
    yieldServings: 4, costPerServing: 1.15, prepMinutes: 10, cookMinutes: 25,
    ingredients: [ing("brown rice", 2, "cup", "Grains"), ing("canned black beans", 2, "can", "Canned goods"), ing("frozen corn", 1, "cup", "Frozen"), ing("lime", 1, "each", "Produce"), ing("cumin", 1, "tsp", "Spices"), ing("salsa", 0.5, "cup", "Condiments")],
    steps: [{ text: "Cook rice according to the package (about 20 minutes).", minutes: 20 }, { text: "Drain and rinse beans. Warm beans and corn in a pan or microwave with cumin.", minutes: 5 }, { text: "Fluff rice, fold in beans, corn, lime juice and salsa. Portion into containers." }],
    storage: "Fridge up to 4 days in sealed containers.", reheat: "Microwave 2 minutes with a splash of water; stir halfway.", tags: ["batch", "vegan", "under $2"],
  },
  {
    id: "chickpea-curry", name: "Weeknight Chickpea Curry",
    description: "One pot, pantry spices, and frozen spinach. Better than takeout and about a third of the price.",
    mealType: "dinner", diets: ["vegetarian", "vegan", "halal", "kosher", "gluten_free"], equipment: ["full_kitchen", "hot_plate", "mini_fridge"],
    yieldServings: 4, costPerServing: 1.6, prepMinutes: 10, cookMinutes: 30,
    ingredients: [ing("canned chickpeas", 2, "can", "Canned goods"), ing("canned diced tomatoes", 1, "can", "Canned goods"), ing("canned coconut milk", 1, "can", "Canned goods"), ing("frozen spinach", 2, "cup", "Frozen"), ing("onion", 1, "each", "Produce"), ing("curry powder", 2, "tbsp", "Spices"), ing("rice", 2, "cup", "Grains")],
    steps: [{ text: "Cook rice in a separate pot.", minutes: 20 }, { text: "Soften chopped onion in a little oil. Add curry powder for 30 seconds.", minutes: 5 }, { text: "Add tomatoes, coconut milk, drained chickpeas and spinach. Simmer 15 minutes.", minutes: 15 }, { text: "Serve over rice. Cool leftovers within 2 hours." }],
    storage: "Fridge up to 4 days. Freeze up to 2 months.", reheat: "Stovetop over low heat or microwave 2–3 minutes, stirring halfway.", tags: ["batch", "one pot"],
  },
  {
    id: "overnight-oats", name: "Overnight Oats, Three Ways",
    description: "No stove, no morning brain power. Assemble three jars at once.",
    mealType: "breakfast", diets: ["vegetarian", "halal", "kosher"], equipment: ["mini_fridge", "no_cook"],
    yieldServings: 3, costPerServing: 0.85, prepMinutes: 8, cookMinutes: 0,
    ingredients: [ing("rolled oats", 1.5, "cup", "Breakfast"), ing("milk", 1.5, "cup", "Dairy"), ing("yogurt", 0.75, "cup", "Dairy"), ing("banana", 3, "each", "Produce"), ing("peanut butter", 3, "tbsp", "Spreads"), ing("cinnamon", 1, "tsp", "Spices")],
    steps: [{ text: "Stir oats, milk, yogurt and cinnamon in a bowl." }, { text: "Divide into 3 jars. Top with banana and a spoon of peanut butter." }, { text: "Seal and refrigerate at least 4 hours or overnight." }],
    storage: "Fridge up to 3 days.", reheat: "Eat cold. Add a splash of milk if thick.", tags: ["no-cook", "batch", "breakfast"],
  },
  {
    id: "egg-fried-rice", name: "Everything Egg Fried Rice",
    description: "Use leftover rice and whatever frozen vegetables are in the freezer.",
    mealType: "dinner", diets: ["vegetarian", "gluten_free"], equipment: ["full_kitchen", "hot_plate"],
    yieldServings: 3, costPerServing: 1.05, prepMinutes: 8, cookMinutes: 12,
    ingredients: [ing("cooked rice", 4, "cup", "Grains"), ing("eggs", 3, "each", "Dairy"), ing("frozen peas and carrots", 1.5, "cup", "Frozen"), ing("soy sauce or tamari", 2, "tbsp", "Condiments"), ing("vegetable oil", 2, "tbsp", "Oils"), ing("green onion", 2, "each", "Produce")],
    steps: [{ text: "Heat oil in a wide pan. Scramble eggs and push to one side.", minutes: 3 }, { text: "Add frozen vegetables and rice. Stir-fry until hot, about 5 minutes.", minutes: 5 }, { text: "Add tamari and green onion. Taste and adjust." }],
    storage: "Fridge up to 3 days. Cool quickly.", reheat: "Microwave until steaming hot (165°F), about 2 minutes.", tags: ["fast", "leftovers"],
  },
  {
    id: "microwave-eggs", name: "Microwave Scrambled Eggs",
    description: "A hot breakfast in a mug with nothing but a microwave.",
    mealType: "breakfast", diets: ["vegetarian", "halal", "kosher", "gluten_free"], equipment: ["microwave"],
    yieldServings: 1, costPerServing: 0.6, prepMinutes: 2, cookMinutes: 2,
    ingredients: [ing("eggs", 2, "each", "Dairy"), ing("milk", 1, "tbsp", "Dairy"), ing("shredded cheese", 1, "tbsp", "Dairy"), ing("salt", 1, "pinch", "Spices")],
    steps: [{ text: "Crack eggs into a microwave-safe mug. Add milk and salt; whisk with a fork." }, { text: "Microwave 45 seconds. Stir. Microwave 30–45 seconds more until just set.", minutes: 2 }],
    storage: "Eat right away.", reheat: "Best fresh. Do not reheat more than once.", tags: ["microwave", "5 minutes"],
  },
  {
    id: "loaded-baked-potato", name: "Microwave Loaded Baked Potato",
    description: "A potato, a can of beans, and whatever cheese is left.",
    mealType: "lunch", diets: ["vegetarian", "gluten_free"], equipment: ["microwave"],
    yieldServings: 1, costPerServing: 0.95, prepMinutes: 3, cookMinutes: 8,
    ingredients: [ing("russet potato", 1, "each", "Produce"), ing("canned black beans", 0.5, "can", "Canned goods"), ing("shredded cheese", 0.25, "cup", "Dairy"), ing("salsa", 2, "tbsp", "Condiments")],
    steps: [{ text: "Prick potato all over. Microwave 5 minutes, turn, then 2–3 more minutes until soft.", minutes: 8 }, { text: "Split open. Top with warmed beans, cheese and salsa." }],
    storage: "Fridge up to 3 days.", reheat: "Microwave 1–2 minutes until steaming.", tags: ["microwave", "under $1"],
  },
  {
    id: "peanut-noodles", name: "Peanut Noodles with Frozen Veg",
    description: "Salty, filling, and fast. Use rice noodles to keep it gluten-free.",
    mealType: "dinner", diets: ["vegetarian", "vegan", "halal", "kosher", "gluten_free"], equipment: ["full_kitchen", "hot_plate"],
    yieldServings: 3, costPerServing: 1.3, prepMinutes: 8, cookMinutes: 12,
    ingredients: [ing("rice noodles", 8, "oz", "Grains"), ing("frozen stir-fry vegetables", 3, "cup", "Frozen"), ing("peanut butter", 4, "tbsp", "Spreads"), ing("soy sauce or tamari", 3, "tbsp", "Condiments"), ing("lime", 1, "each", "Produce"), ing("garlic", 2, "clove", "Produce")],
    steps: [{ text: "Soak or boil rice noodles according to the package. Drain.", minutes: 6 }, { text: "Stir peanut butter, tamari, lime juice, garlic and 3 tbsp hot water into a sauce." }, { text: "Warm vegetables in a pan, add noodles and sauce, toss until coated.", minutes: 6 }],
    storage: "Fridge up to 3 days. Sauce thickens when cold.", reheat: "Microwave 90 seconds with a splash of water.", tags: ["batch", "fast"],
  },
  {
    id: "lentil-soup", name: "Lemon Lentil Soup",
    description: "A big pot for about five dollars. Freezes beautifully.",
    mealType: "dinner", diets: ["vegetarian", "vegan", "halal", "kosher", "gluten_free"], equipment: ["full_kitchen", "hot_plate"],
    yieldServings: 5, costPerServing: 1.0, prepMinutes: 8, cookMinutes: 35,
    ingredients: [ing("red lentils", 2, "cup", "Grains"), ing("onion", 1, "each", "Produce"), ing("carrot", 2, "each", "Produce"), ing("canned diced tomatoes", 1, "can", "Canned goods"), ing("vegetable broth", 8, "cup", "Canned goods"), ing("lemon", 1, "each", "Produce"), ing("cumin", 2, "tsp", "Spices")],
    steps: [{ text: "Chop onion and carrots. Soften in a large pot with cumin.", minutes: 5 }, { text: "Add rinsed lentils, tomatoes and broth. Boil, then simmer 25 minutes until lentils break down.", minutes: 25 }, { text: "Stir in lemon juice and salt. Portion and cool within 2 hours." }],
    storage: "Fridge up to 5 days. Freeze up to 3 months.", reheat: "Stovetop or microwave until steaming. Add water if too thick.", tags: ["batch", "freezer", "under $1.50"],
  },
  {
    id: "tofu-stirfry", name: "Crispy Tofu Stir-fry",
    description: "Firm tofu, frozen vegetables, and a salty-sweet sauce.",
    mealType: "dinner", diets: ["vegetarian", "vegan", "halal", "kosher", "gluten_free"], equipment: ["full_kitchen", "hot_plate"],
    yieldServings: 3, costPerServing: 1.75, prepMinutes: 10, cookMinutes: 18,
    ingredients: [ing("firm tofu", 1, "block", "Refrigerated"), ing("frozen broccoli", 3, "cup", "Frozen"), ing("rice", 2, "cup", "Grains"), ing("soy sauce or tamari", 3, "tbsp", "Condiments"), ing("maple syrup", 1, "tbsp", "Spreads"), ing("vegetable oil", 2, "tbsp", "Oils")],
    steps: [{ text: "Press tofu with paper towels and cut into cubes. Cook rice.", minutes: 15 }, { text: "Fry tofu in oil until golden on most sides.", minutes: 8 }, { text: "Add broccoli and 2 tbsp water; cover 4 minutes. Add tamari and maple syrup.", minutes: 5 }],
    storage: "Fridge up to 4 days.", reheat: "Microwave 2 minutes or refry in a pan for crisp edges.", tags: ["batch", "high protein"],
  },
  {
    id: "tuna-rice-bowl", name: "No-Cook Tuna Rice Bowl",
    description: "Uses microwave rice or leftover rice. Zero stove.",
    mealType: "lunch", diets: ["halal", "kosher", "gluten_free"], equipment: ["no_cook", "microwave", "mini_fridge"],
    yieldServings: 1, costPerServing: 1.8, prepMinutes: 5, cookMinutes: 0,
    ingredients: [ing("canned tuna", 1, "can", "Canned goods"), ing("cooked rice", 1, "cup", "Grains"), ing("cucumber", 0.5, "each", "Produce"), ing("mayonnaise", 2, "tbsp", "Condiments"), ing("lemon", 0.5, "each", "Produce")],
    steps: [{ text: "Drain tuna and mix with mayonnaise and lemon juice." }, { text: "Spoon over rice and top with chopped cucumber." }],
    storage: "Fridge up to 2 days.", reheat: "Eat cold.", tags: ["no-cook", "5 minutes"],
  },
  {
    id: "banana-oatmeal", name: "Microwave Banana Oatmeal",
    description: "Warm, cheap, and ready before your coffee finishes.",
    mealType: "breakfast", diets: ["vegetarian", "vegan", "halal", "kosher", "gluten_free"], equipment: ["microwave"],
    yieldServings: 1, costPerServing: 0.55, prepMinutes: 2, cookMinutes: 3,
    ingredients: [ing("rolled oats", 0.5, "cup", "Breakfast"), ing("water", 1, "cup", "Other"), ing("banana", 1, "each", "Produce"), ing("peanut butter", 1, "tbsp", "Spreads"), ing("cinnamon", 0.5, "tsp", "Spices")],
    steps: [{ text: "Combine oats, water and sliced banana in a deep bowl." }, { text: "Microwave 2–3 minutes, stirring after 90 seconds.", minutes: 3 }, { text: "Top with peanut butter and cinnamon." }],
    storage: "Eat fresh.", reheat: "Microwave 30 seconds with a splash of water.", tags: ["microwave", "under $1"],
  },
  {
    id: "yogurt-parfait", name: "Yogurt Parfait with Frozen Berries",
    description: "Frozen berries thaw into a syrup by lunchtime.",
    mealType: "breakfast", diets: ["vegetarian", "halal", "kosher", "gluten_free"], equipment: ["mini_fridge", "no_cook"],
    yieldServings: 1, costPerServing: 1.2, prepMinutes: 3, cookMinutes: 0,
    ingredients: [ing("yogurt", 1, "cup", "Dairy"), ing("frozen berries", 0.5, "cup", "Frozen"), ing("granola", 0.25, "cup", "Breakfast"), ing("honey", 1, "tsp", "Spreads")],
    steps: [{ text: "Layer yogurt, berries and granola in a jar. Add honey." }, { text: "Keep granola separate until eating so it stays crunchy." }],
    storage: "Fridge up to 2 days.", reheat: "Eat cold.", tags: ["no-cook", "5 minutes"],
  },
  {
    id: "chickpea-salad", name: "Chickpea & Cucumber Salad",
    description: "A no-cook lunch that keeps well for three days.",
    mealType: "lunch", diets: ["vegetarian", "vegan", "halal", "kosher", "gluten_free"], equipment: ["no_cook", "mini_fridge"],
    yieldServings: 2, costPerServing: 1.25, prepMinutes: 8, cookMinutes: 0,
    ingredients: [ing("canned chickpeas", 1, "can", "Canned goods"), ing("cucumber", 1, "each", "Produce"), ing("canned diced tomatoes", 0.5, "can", "Canned goods"), ing("lemon", 1, "each", "Produce"), ing("olive oil", 2, "tbsp", "Oils")],
    steps: [{ text: "Drain and rinse chickpeas. Chop cucumber." }, { text: "Toss everything with lemon juice, olive oil and a pinch of salt. Portion into 2 containers." }],
    storage: "Fridge up to 3 days.", reheat: "Eat cold.", tags: ["no-cook", "batch"],
  },
  {
    id: "bean-quesadilla", name: "Crispy Bean Quesadilla",
    description: "Mashed beans make it filling. Add frozen corn if you have it.",
    mealType: "dinner", diets: ["vegetarian"], equipment: ["hot_plate", "full_kitchen"],
    yieldServings: 1, costPerServing: 1.1, prepMinutes: 4, cookMinutes: 6,
    ingredients: [ing("flour tortilla", 2, "each", "Bakery"), ing("canned black beans", 0.5, "can", "Canned goods"), ing("shredded cheese", 0.33, "cup", "Dairy"), ing("salsa", 2, "tbsp", "Condiments")],
    steps: [{ text: "Mash beans lightly. Spread on one tortilla, top with cheese, fold." }, { text: "Toast in a dry pan 2–3 minutes per side until golden.", minutes: 6 }, { text: "Cut in wedges and serve with salsa." }],
    storage: "Fridge up to 2 days.", reheat: "Dry pan 2 minutes per side for crispness.", tags: ["fast", "under $1.50"],
  },
];

/** Expand a classic recipe into a fuller cook-along with prep, seasoning, serving, and storage steps. */
function enrichClassic(recipe: Recipe): Recipe {
  if (recipe.steps.length >= 8) return recipe;
  const keyIngredients = recipe.ingredients.slice(0, 4).map((item) => item.name).join(", ");
  const needsCare = recipe.ingredients.some((item) => /chicken|beef|turkey|pork|fish|salmon|tuna|shrimp|egg/i.test(item.name));
  const prep: RecipeStep = {
    text: `Mise en place: wash your hands, clear a board, and measure the ${keyIngredients}.${needsCare ? " Keep raw meat, fish, or eggs away from ready-to-eat food, and cook poultry to 165°F (74°C) and eggs until firm." : ""} Read the steps once before turning on any heat, and set out the tools you will need so nothing burns while you search.`,
    minutes: 8,
  };
  const taste: RecipeStep = {
    text: "Taste and adjust: Taste a spoonful before serving. Add a pinch of salt if it tastes flat, a squeeze of lemon or lime or a splash of vinegar if it needs brightness, and black pepper or chili flakes if you want more heat. If it is too thick, stir in a spoon of water.",
  };
  const serve: RecipeStep = {
    text: `Serve: Divide into ${recipe.yieldServings} portion${recipe.yieldServings === 1 ? "" : "s"} while hot (or cold, if this is a cold dish), using the full amount of sauce or seasoning. ${recipe.tags.includes("batch") ? "Pack extra portions now so future-you has a meal ready." : "Let it rest a minute so the flavors settle before eating."}`,
  };
  const store: RecipeStep = { text: `Cool and store: ${recipe.storage} ${recipe.reheat}` };
  return { ...recipe, steps: [prep, ...recipe.steps, taste, serve, store], tags: Array.from(new Set(["classic", ...recipe.tags])) };
}

let builtInCache: Recipe[] | null = null;

/**
 * The full built-in library: 14 upgraded classics plus 136 generated recipes (150 total).
 * Built lazily and cached so importing shared code stays cheap.
 */
export function getBuiltInRecipes(): Recipe[] {
  if (!builtInCache) {
    builtInCache = [...CLASSIC_RECIPES.map(enrichClassic), ...generateExtraRecipes(GENERATED_RECIPE_TARGET)];
  }
  return [...builtInCache];
}

const normalize = (value: string) => value.toLowerCase().trim().replace(/\s+/g, " ");

/** Does a recipe fit the diet list? "none" means no diet filter. */
export function recipeMatchesDiets(recipe: Recipe, diets: Diet[]): boolean {
  if (diets.length === 0) return true;
  return diets.every((diet) => recipe.diets.includes(diet));
}

/**
 * Equipment check. A recipe's equipment list contains methods that can make
 * it, so one match is enough. A full kitchen covers every method; a mini-fridge
 * or no-cook setup covers no-cook recipes.
 */
export function recipeMatchesEquipment(recipe: Recipe, equipment: Equipment[]): boolean {
  const available = new Set<Equipment>(equipment);
  if (available.has("full_kitchen")) return true;
  if (recipe.equipment.length === 0) return true;
  return recipe.equipment.some((item) => {
    if (available.has(item)) return true;
    if (item === "no_cook" && available.has("mini_fridge")) return true;
    return false;
  });
}

export function recipeMatchesAllergies(recipe: Recipe, allergies: string[]): boolean {
  const terms = allergies.map(normalize).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = recipe.ingredients.map((item) => normalize(item.name)).join(" ");
  return !terms.some((term) => haystack.includes(term));
}

export function filterRecipes(
  recipes: Recipe[],
  options: { diets?: Diet[]; allergies?: string[]; equipment?: Equipment[] } = {},
): Recipe[] {
  return recipes.filter(
    (recipe) =>
      recipeMatchesDiets(recipe, options.diets ?? []) &&
      recipeMatchesEquipment(recipe, options.equipment ?? []) &&
      recipeMatchesAllergies(recipe, options.allergies ?? []),
  );
}

export interface MealPlanOptions {
  days: number; // number of days to plan
  mealsPerDay: number; // 1..3
  diets?: Diet[];
  allergies?: string[];
  equipment?: Equipment[];
  recipes?: Recipe[];
  seed?: number;
}

const MEAL_ORDER: MealSlot["meal"][] = ["breakfast", "lunch", "dinner"];

function seededShuffle<T>(items: T[], seed: number): T[] {
  const copy = [...items];
  let state = seed || 1;
  for (let i = copy.length - 1; i > 0; i -= 1) {
    state = (state * 1664525 + 1013904223) % 4294967296;
    const j = state % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Build a weekly plan, preferring batch recipes (yield 3+) so one cooking
 * session covers several days. Meals are spread across the allowed recipes.
 */
export function generateMealPlan(options: MealPlanOptions): MealSlot[] {
  const days = Math.max(1, Math.min(7, Math.round(options.days)));
  const mealsPerDay = Math.max(1, Math.min(3, Math.round(options.mealsPerDay)));
  const pool = filterRecipes(options.recipes ?? getBuiltInRecipes(), {
    diets: options.diets ?? [],
    allergies: options.allergies ?? [],
    equipment: options.equipment ?? ["full_kitchen"],
  });
  if (pool.length === 0) return [];

  const slots: MealSlot[] = [];
  const batchTracker = new Map<string, { remaining: number; batchId: string }>();

  for (let mealIndex = 0; mealIndex < mealsPerDay; mealIndex += 1) {
    const meal = MEAL_ORDER[mealIndex];
    const exact = pool.filter((r) => r.mealType === meal);
    const flexible = pool.filter((r) => r.mealType !== meal);
    const candidates = seededShuffle(exact.length > 0 ? exact : flexible, (options.seed ?? 1) + mealIndex * 17);
    if (candidates.length === 0) continue;

    // Batch picks first; a batch recipe covers up to its yield servings.
    const batchers = candidates.filter((r) => r.yieldServings >= 3);
    let batch: (typeof batchers)[number] | undefined = batchers[0];
    let batchRemaining = batch ? batch.yieldServings : 0;
    let batchId = batch ? `${batch.id}-batch-${mealIndex}` : "";
    let cursor = batch ? 1 : 0;

    for (let day = 0; day < days; day += 1) {
      // Reuse an earlier batch of this meal type if it has servings left.
      const tracked = batchTracker.get(meal);
      if (!batch && tracked && tracked.remaining > 0) {
        slots.push({ day, meal, recipeId: tracked.batchId.split("::")[0], servings: 1, batchId: tracked.batchId.split("::")[1] });
        tracked.remaining -= 1;
        continue;
      }
      if (batch && batchRemaining > 0) {
        slots.push({ day, meal, recipeId: batch.id, servings: batch.yieldServings, batchId });
        batchRemaining -= 1;
        if (tracked) batchTracker.set(meal, { remaining: 0, batchId: tracked.batchId });
        continue;
      }
      if (batch) {
        // Batch exhausted; start another one from the candidate list.
        const nextBatch = batchers.find((r) => r.id !== batch!.id) ?? null;
        cursor = Math.max(cursor, 1);
        if (nextBatch && day < days - 1) {
          batch = nextBatch;
          batchRemaining = batch.yieldServings;
          batchId = `${batch.id}-batch-${mealIndex}-${day}`;
          slots.push({ day, meal, recipeId: batch.id, servings: batch.yieldServings, batchId });
          batchRemaining -= 1;
          continue;
        }
        batch = undefined;
      }
      const recipe = candidates[cursor % candidates.length];
      cursor += 1;
      slots.push({ day, meal, recipeId: recipe.id, servings: 1 });
    }
  }
  return slots;
}

export interface MealPlanRepairOptions {
  diets?: Diet[];
  allergies?: string[];
  equipment?: Equipment[];
}

export interface MealPlanRepairResult {
  plan: MealSlot[];
  replaced: number; // missing slots filled with a recipe of the same meal type
  removed: number; // missing slots dropped because no recipe of that meal type fits
}

/**
 * Clean a saved meal plan against the current recipe library. Slots that point
 * to a recipe that is no longer in the library are replaced with an unused
 * recipe of the same meal type that fits the saved plan rules. Like plan
 * generation, a missing main meal falls back to another eligible meal type
 * when its own meal type has no fit; if no eligible recipe fits at all, the
 * slot is removed. Slots that still point to a real recipe stay in place,
 * and the input is not changed.
 */
export function repairMealPlan(
  plan: MealSlot[],
  recipes: Recipe[],
  options: MealPlanRepairOptions = {},
): MealPlanRepairResult {
  const available = new Set(recipes.map((recipe) => recipe.id));
  const equipment: Equipment[] = options.equipment && options.equipment.length > 0 ? options.equipment : ["full_kitchen"];
  const eligible = filterRecipes(recipes, {
    diets: options.diets ?? [],
    allergies: options.allergies ?? [],
    equipment,
  });
  const usage = new Map<string, number>();
  const repaired: MealSlot[] = [];
  let replaced = 0;
  let removed = 0;

  for (const slot of plan) {
    if (available.has(slot.recipeId)) {
      repaired.push(slot);
      usage.set(slot.recipeId, (usage.get(slot.recipeId) ?? 0) + 1);
      continue;
    }
    const exact = eligible.filter((recipe) => recipe.mealType === slot.meal);
    const candidates = exact.length > 0 ? exact : slot.meal === "snack" ? [] : eligible;
    if (candidates.length === 0) {
      removed += 1;
      continue;
    }
    const day = Number.isFinite(slot.day) ? Math.max(0, Math.floor(slot.day)) : 0;
    const mealIndex = Math.max(0, MEAL_ORDER.indexOf(slot.meal));
    const start = (day * 5 + mealIndex) % candidates.length;
    let pick = candidates[start];
    let lowest = usage.get(pick.id) ?? 0;
    for (let offset = 1; offset < candidates.length; offset += 1) {
      const candidate = candidates[(start + offset) % candidates.length];
      const count = usage.get(candidate.id) ?? 0;
      if (count < lowest) {
        pick = candidate;
        lowest = count;
        if (lowest === 0) break;
      }
    }
    usage.set(pick.id, (usage.get(pick.id) ?? 0) + 1);
    repaired.push({ day: slot.day, meal: slot.meal, recipeId: pick.id, servings: 1 });
    replaced += 1;
  }

  return { plan: repaired, replaced, removed };
}

/** Merge ingredients for a list of meals and subtract pantry quantities. */
export function buildGroceryList(
  slots: Pick<MealSlot, "recipeId">[],
  recipes: Recipe[] = getBuiltInRecipes(),
  pantry: PantryItem[] = [],
): GroceryItem[] {
  const counts = new Map<string, number>();
  for (const slot of slots) counts.set(slot.recipeId, (counts.get(slot.recipeId) ?? 0) + 1);

  const merged = new Map<string, GroceryItem & { recipeIds: Set<string> }>();
  for (const recipe of recipes) {
    const times = counts.get(recipe.id) ?? 0;
    if (times === 0) continue;
    // Batch recipes: one batch yields recipe.yieldServings meals. If slots repeat
    // the recipe more often than its yield, scale up batches.
    const batches = recipe.yieldServings >= 3 ? Math.max(1, Math.ceil(times / Math.max(1, Math.floor(recipe.yieldServings / 2)))) : times;
    void batches;
    for (const item of recipe.ingredients) {
      const key = `${normalize(item.name)}|${item.unit.toLowerCase()}`;
      const existing = merged.get(key);
      if (existing) {
        // For batch recipes each repeated slot usually means another batch, but
        // a 4-serving recipe eaten on 4 days still needs one batch. Use the
        // number of "cook sessions": ceil(times / yieldServings) for batches.
        existing.qty += item.qty * (recipe.yieldServings >= 3 ? 1 : times);
        existing.recipeIds.add(recipe.name);
      } else {
        merged.set(key, {
          name: item.name,
          qty: item.qty * (recipe.yieldServings >= 3 ? 1 : times),
          unit: item.unit,
          aisle: item.aisle ?? "Other",
          fromRecipes: [recipe.name],
          recipeIds: new Set([recipe.name]),
        });
      }
    }
  }

  // Add extra batches when a batch recipe is scheduled more times than it yields.
  for (const recipe of recipes) {
    const times = counts.get(recipe.id) ?? 0;
    if (times > recipe.yieldServings) {
      const extraBatches = Math.ceil(times / recipe.yieldServings) - 1;
      for (const item of recipe.ingredients) {
        const key = `${normalize(item.name)}|${item.unit.toLowerCase()}`;
        const existing = merged.get(key);
        if (existing) existing.qty += item.qty * extraBatches;
      }
    }
  }

  // Subtract pantry items (same name and unit only; we do not guess cup-to-gram conversions).
  for (const item of pantry) {
    if (!item.qty || item.qty <= 0) continue;
    const key = `${normalize(item.name)}|${item.unit.toLowerCase()}`;
    const existing = merged.get(key);
    if (existing) existing.qty = Math.max(0, existing.qty - item.qty);
  }

  return [...merged.values()]
    .filter((item) => item.qty > 0.001)
    .map((item) => ({
      name: item.name,
      qty: Math.round(item.qty * 100) / 100,
      unit: item.unit,
      aisle: item.aisle,
      checked: false,
      fromRecipes: [...item.recipeIds],
    }))
    .sort((a, b) => a.aisle.localeCompare(b.aisle) || a.name.localeCompare(b.name));
}

/** Recipes that use the most of what the student already has. */
export function recipesFromFridge(
  items: string[],
  recipes: Recipe[] = getBuiltInRecipes(),
): { recipe: Recipe; matched: string[]; missing: string[]; score: number }[] {
  const have = items.map(normalize).filter(Boolean);
  if (have.length === 0) return [];
  const results = recipes.map((recipe) => {
    const matched: string[] = [];
    const missing: string[] = [];
    for (const ingredient of recipe.ingredients) {
      const name = normalize(ingredient.name);
      const match = have.find((item) => name.includes(item) || item.includes(name.replace(/s$/, "")));
      if (match) matched.push(ingredient.name);
      else missing.push(ingredient.name);
    }
    const score = matched.length - missing.length * 0.35;
    return { recipe, matched, missing, score };
  });
  return results
    .filter((entry) => entry.matched.length > 0)
    .sort((a, b) => b.score - a.score || a.missing.length - b.missing.length);
}

/** Pantry items expiring within `days` (or already expired), soonest first. */
export function useFirst(pantry: PantryItem[], now = new Date(), days = 5): PantryItem[] {
  const limit = now.getTime() + days * 86_400_000;
  return pantry
    .filter((item) => item.expiresAt && new Date(item.expiresAt).getTime() <= limit)
    .sort((a, b) => new Date(a.expiresAt as string).getTime() - new Date(b.expiresAt as string).getTime());
}
