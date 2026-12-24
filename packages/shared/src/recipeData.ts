/** Component data for the generated recipe library. Kept compact so the catalog builds fast. */

export type Allergen = "gluten" | "dairy" | "egg" | "soy" | "peanut" | "sesame" | "fish" | "shellfish";
export type AnimalTag = "meat" | "poultry" | "fish" | "shellfish" | "dairy" | "egg" | "honey";
export type CookMethod = "pan" | "pot" | "oven" | "nocook" | "micro" | "pasta" | "mix";

export interface Spec {
  name: string;
  qty: number;
  unit: string;
  aisle: string;
  cost: number;
  allergens?: Allergen[];
  animal?: AnimalTag[];
}

export const sp = (
  name: string,
  qty: number,
  unit: string,
  aisle: string,
  cost: number,
  allergens: Allergen[] = [],
  animal: AnimalTag[] = [],
): Spec => ({ name, qty, unit, aisle, cost, ...(allergens.length ? { allergens } : {}), ...(animal.length ? { animal } : {}) });

export interface BaseItem {
  id: string;
  title: string;
  short: string;
  kind: "grain" | "pasta" | "noodle" | "tortilla" | "pita" | "potato" | "ready-rice" | "oat" | "chia" | "yogurt" | "greens" | "dip" | "eggbase";
  items: Spec[];
  prep: string;
  cookText: string | ((method: CookMethod) => string);
  cookMinutes: number;
}

export interface ProteinItem {
  id: string;
  title: string;
  name: string;
  unit: string;
  qty: number;
  aisle: string;
  cost: number;
  raw: boolean;
  allergens?: Allergen[];
  animal?: AnimalTag[];
  prep: string;
  noCook?: string;
  pan?: string;
  pot?: string;
  oven?: string;
  micro?: string;
}

export interface VegItem {
  id: string;
  title: string;
  name: string;
  unit: string;
  qty: number;
  aisle: string;
  cost: number;
  prep: string;
  style: "quick" | "dense" | "leafy" | "soft";
  rawOk: boolean;
  noCook?: string;
  allergens?: Allergen[];
  animal?: AnimalTag[];
}

export interface SauceItem {
  id: string;
  name: string;
  style: string;
  cuisine: string;
  items: Spec[];
  mix: string;
}

export interface ToppingItem {
  id: string;
  title: string;
  items: Spec[];
  finish: string;
}

/* ------------------------------- Bases -------------------------------- */

const ricePrep = (label: string) => `Rinse the ${label} under cool water until the water runs mostly clear, then drain it well`;

export const BASES: Record<string, BaseItem> = {
  "brown-rice": {
    id: "brown-rice", title: "Brown Rice", short: "brown rice", kind: "grain",
    items: [sp("brown rice", 0.5, "cup", "Grains", 0.35)],
    prep: ricePrep("brown rice"),
    cookText: "Combine the rinsed brown rice with 2¼ times its volume of water and a pinch of salt in a lidded pot. Bring to a boil, cover, lower the heat to the lowest simmer, and cook 35–40 minutes until the grains are tender and the water is absorbed. Rest off the heat, covered, for 10 minutes, then fluff with a fork.",
    cookMinutes: 40,
  },
  "white-rice": {
    id: "white-rice", title: "White Rice", short: "white rice", kind: "grain",
    items: [sp("white rice", 0.5, "cup", "Grains", 0.30)],
    prep: ricePrep("white rice"),
    cookText: "Combine the rinsed white rice with 1½ times its volume of water and a pinch of salt in a lidded pot. Boil, cover, reduce to low, and cook 15–18 minutes until the water is absorbed and the rice is tender. Rest covered 5 minutes, then fluff with a fork.",
    cookMinutes: 18,
  },
  quinoa: {
    id: "quinoa", title: "Quinoa", short: "quinoa", kind: "grain",
    items: [sp("quinoa", 0.4, "cup", "Grains", 0.55)],
    prep: ricePrep("quinoa"),
    cookText: "Put the rinsed quinoa and 1¾ times its volume of water in a pot with a pinch of salt. Boil, cover, and simmer gently 15 minutes until the water is absorbed and the little rings separate from the grains. Rest covered 5 minutes, then fluff with a fork.",
    cookMinutes: 15,
  },
  polenta: {
    id: "polenta", title: "Creamy Polenta", short: "polenta", kind: "grain",
    items: [sp("polenta", 0.4, "cup", "Grains", 0.38)],
    prep: "Whisk the polenta with 1 cup of cool water in a bowl so no lumps form",
    cookText: "Bring 1½ cups of salted water per serving to a simmer in a heavy pot. Whisk in the polenta slurry and cook 12–15 minutes over low heat, whisking often, until thick and creamy. If it stiffens too much, whisk in a splash of hot water.",
    cookMinutes: 15,
  },
  couscous: {
    id: "couscous", title: "Couscous", short: "couscous", kind: "grain",
    items: [sp("couscous", 0.4, "cup", "Grains", 0.42, ["gluten"])],
    prep: "Fluff the dry couscous with your fingers to break up any clumps",
    cookText: "Put the couscous in a heatproof bowl with a pinch of salt. Pour over ½ cup boiling water per serving, cover tightly with a plate, and steam 5 minutes. Fluff with a fork and cover again until ready to serve.",
    cookMinutes: 5,
  },
  "rice-noodles": {
    id: "rice-noodles", title: "Rice Noodles", short: "rice noodles", kind: "noodle",
    items: [sp("rice noodles", 2, "oz", "Grains", 0.45)],
    prep: "Check the noodle package for soaking instructions and separate any stuck strands",
    cookText: "Boil the rice noodles 4–6 minutes until tender but still slightly springy, or soak them in hot water if the package directs. Drain and rinse briefly under warm water so they do not clump.",
    cookMinutes: 6,
  },
  penne: {
    id: "penne", title: "Penne", short: "penne", kind: "pasta",
    items: [sp("penne pasta", 2, "oz", "Grains", 0.40, ["gluten"])],
    prep: "Bring a large pot of generously salted water to a boil",
    cookText: "Cook the penne in the boiling salted water 9–11 minutes until al dente. Scoop out ½ cup of the starchy pasta water, then drain the pasta and return it to the pot.",
    cookMinutes: 11,
  },
  rotini: {
    id: "rotini", title: "Rotini", short: "rotini", kind: "pasta",
    items: [sp("rotini pasta", 2, "oz", "Grains", 0.40, ["gluten"])],
    prep: "Bring a large pot of generously salted water to a boil",
    cookText: "Cook the rotini in the boiling salted water 8–10 minutes until al dente. Save ½ cup of pasta water, drain the rest, and keep the pasta warm.",
    cookMinutes: 10,
  },
  "egg-noodles": {
    id: "egg-noodles", title: "Egg Noodles", short: "egg noodles", kind: "noodle",
    items: [sp("egg noodles", 2, "oz", "Grains", 0.42, ["gluten", "egg"], ["egg"])],
    prep: "Bring a pot of salted water to a boil",
    cookText: "Cook the egg noodles 5–6 minutes until tender, stirring once so they do not stick. Reserve a splash of cooking water, then drain.",
    cookMinutes: 6,
  },
  "corn-tortillas": {
    id: "corn-tortillas", title: "Corn Tortillas", short: "corn tortillas", kind: "tortilla",
    items: [sp("corn tortillas", 2, "each", "Bakery", 0.32)],
    prep: "Count out the tortillas and keep them covered with a clean towel",
    cookText: "Warm the corn tortillas in a dry skillet 20–30 seconds per side until soft and lightly toasted, then stack them under a towel so they stay warm and pliable.",
    cookMinutes: 3,
  },
  "flour-tortillas": {
    id: "flour-tortillas", title: "Flour Tortillas", short: "flour tortillas", kind: "tortilla",
    items: [sp("flour tortillas", 1.5, "each", "Bakery", 0.30, ["gluten"])],
    prep: "Count out the tortillas and keep them covered so they do not dry out",
    cookText: "Warm the flour tortillas in a dry skillet 20–30 seconds per side until pliable and lightly blistered, then stack them under a towel.",
    cookMinutes: 3,
  },
  pita: {
    id: "pita", title: "Pita", short: "pita", kind: "pita",
    items: [sp("whole-wheat pita", 1, "each", "Bakery", 0.35, ["gluten"])],
    prep: "Cut each pita in half and open the pockets gently with a knife",
    cookText: "Warm the pita in a dry skillet 1 minute per side or in a 350°F oven for 4 minutes until soft and steamy inside. Wrap in a towel until you fill it.",
    cookMinutes: 3,
  },
  potato: {
    id: "potato", title: "Rustic Potato", short: "potato", kind: "potato",
    items: [sp("russet potato", 1, "each", "Produce", 0.45)],
    prep: "Scrub the potato well and prick it all over with a fork",
    cookText: (method) => {
      if (method === "micro") return "Microwave the potato on a microwave-safe plate 5 minutes, turn it over with tongs, and microwave 4–6 minutes more until a knife slides in easily. Rest 2 minutes before splitting it open.";
      if (method === "oven") return "Rub the potatoes with a little oil and salt. Bake at 425°F directly on the rack or a sheet pan 50–60 minutes until the skin is crisp and a knife slides in with no resistance.";
      if (method === "pan") return "Cut the potatoes into ½-inch cubes. Soak in cold water 5 minutes, drain, and dry well so they brown instead of steaming.";
      return "Cut the potatoes into bite-size pieces and cook until a fork pierces them easily.";
    },
    cookMinutes: 55,
  },
  "sweet-potato": {
    id: "sweet-potato", title: "Sweet Potato", short: "sweet potato", kind: "potato",
    items: [sp("sweet potato", 1, "each", "Produce", 0.55)],
    prep: "Scrub the sweet potato and prick it all over with a fork",
    cookText: (method) => {
      if (method === "micro") return "Microwave the sweet potato on a microwave-safe plate 5 minutes, turn it, and microwave 4–6 minutes more until soft at the center. Rest 2 minutes before splitting.";
      if (method === "oven") return "Rub the sweet potatoes with a little oil and salt. Bake at 425°F 45–55 minutes until the edges are caramelized and a knife slides in easily.";
      if (method === "pan") return "Cut the sweet potatoes into ½-inch cubes, toss with oil, and cook in a covered skillet over medium heat 12–15 minutes, stirring every few minutes, until tender and browned.";
      return "Cut into chunks and cook until tender.";
    },
    cookMinutes: 50,
  },
  "rice-pouch": {
    id: "rice-pouch", title: "Microwave Rice", short: "microwave rice", kind: "ready-rice",
    items: [sp("microwave brown rice pouch", 0.5, "pouch", "Grains", 0.85)],
    prep: "Open the rice pouch and break up any clumps with a fork",
    cookText: "Microwave the rice pouch according to the package, usually 90 seconds, then let it stand 1 minute and fluff with a fork.",
    cookMinutes: 2,
  },
  "cooked-rice": {
    id: "cooked-rice", title: "Cooked Rice", short: "cooked rice", kind: "ready-rice",
    items: [sp("cooked rice", 0.75, "cup", "Grains", 0.32)],
    prep: "Break up the cold rice with wet fingers so the grains are separate",
    cookText: "Use chilled cooked rice for the best texture: the grains stay separate and toast instead of turning mushy. If the rice is fresh and warm, spread it on a tray for 10 minutes to cool and dry before frying.",
    cookMinutes: 0,
  },
  "rolled-oats": {
    id: "rolled-oats", title: "Rolled Oats", short: "rolled oats", kind: "oat",
    items: [sp("rolled oats", 0.5, "cup", "Breakfast", 0.25)],
    prep: "Measure the oats into a bowl or jar",
    cookText: "Stir the oats with an equal amount of milk or yogurt so every oat is moistened.",
    cookMinutes: 0,
  },
  "quick-oats": {
    id: "quick-oats", title: "Quick Oats", short: "quick oats", kind: "oat",
    items: [sp("quick oats", 0.5, "cup", "Breakfast", 0.28)],
    prep: "Measure the quick oats into a bowl or jar",
    cookText: "Stir the quick oats with an equal amount of milk or yogurt; they soften faster than rolled oats, so a short chill is enough.",
    cookMinutes: 0,
  },
  chia: {
    id: "chia", title: "Chia Pudding", short: "chia seeds", kind: "chia",
    items: [sp("chia seeds", 3, "tbsp", "Breakfast", 0.55)],
    prep: "Measure the chia seeds and stir them once so they do not clump",
    cookText: "Whisk the chia seeds with the liquid in a jar, wait 2 minutes, then whisk again to break up any clumps before chilling.",
    cookMinutes: 0,
  },
  "greek-yogurt": {
    id: "greek-yogurt", title: "Greek Yogurt", short: "Greek yogurt", kind: "yogurt",
    items: [sp("plain Greek yogurt", 1, "cup", "Dairy", 0.90, ["dairy"], ["dairy"])],
    prep: "Spoon the cold yogurt into a bowl and smooth the top",
    cookText: "Keep the yogurt cold while you prep the toppings so the bowl stays thick and fresh.",
    cookMinutes: 0,
  },
  "plant-yogurt": {
    id: "plant-yogurt", title: "Plant Yogurt", short: "plant yogurt", kind: "yogurt",
    items: [sp("unsweetened plant yogurt", 1, "cup", "Refrigerated", 1.05)],
    prep: "Spoon the cold plant yogurt into a bowl and stir until smooth",
    cookText: "Keep the plant yogurt cold while you prep the toppings; stir in a spoon of water if it is very thick.",
    cookMinutes: 0,
  },
  "cottage-cheese": {
    id: "cottage-cheese", title: "Cottage Cheese", short: "cottage cheese", kind: "yogurt",
    items: [sp("low-fat cottage cheese", 1, "cup", "Dairy", 0.95, ["dairy"], ["dairy"])],
    prep: "Spoon the cottage cheese into a bowl and break up large curds lightly",
    cookText: "Keep the cottage cheese cold; if it looks watery, drain off the extra liquid before adding toppings.",
    cookMinutes: 0,
  },
  "mixed-greens": {
    id: "mixed-greens", title: "Mixed Greens", short: "mixed greens", kind: "greens",
    items: [sp("mixed salad greens", 2, "cup", "Produce", 0.70)],
    prep: "Wash the greens in cold water, spin or pat them very dry, and tear large leaves into bite-size pieces",
    cookText: "Dry greens are the secret to a crisp salad: any water left on the leaves makes the dressing slide off and the salad limp.",
    cookMinutes: 0,
  },
  "baby-spinach": {
    id: "baby-spinach", title: "Baby Spinach", short: "baby spinach", kind: "greens",
    items: [sp("baby spinach", 2, "cup", "Produce", 0.65)],
    prep: "Rinse the baby spinach and pat it completely dry",
    cookText: "Keep the spinach dry and chilled until you dress it so the leaves stay crisp and do not wilt.",
    cookMinutes: 0,
  },
  "shredded-kale": {
    id: "shredded-kale", title: "Shredded Kale", short: "kale", kind: "greens",
    items: [sp("kale", 1.5, "cup", "Produce", 0.60)],
    prep: "Strip the kale leaves from the tough stems, stack them, roll them tightly, and slice into thin ribbons",
    cookText: "Massage the shredded kale with a few drops of olive oil and a pinch of salt for 1 minute until it turns glossy and slightly softer; this makes raw kale much easier to chew.",
    cookMinutes: 0,
  },
  "slaw-mix": {
    id: "slaw-mix", title: "Cabbage Slaw", short: "cabbage slaw", kind: "greens",
    items: [sp("shredded cabbage slaw mix", 1.5, "cup", "Produce", 0.45)],
    prep: "Rinse the slaw mix and dry it well in a clean towel",
    cookText: "Keep the cabbage cold and dry until tossing; it stays crunchy even after it is dressed.",
    cookMinutes: 0,
  },
  romaine: {
    id: "romaine", title: "Romaine", short: "romaine", kind: "greens",
    items: [sp("romaine lettuce", 2, "cup", "Produce", 0.55)],
    prep: "Cut the romaine into bite-size pieces, wash in cold water, and dry thoroughly",
    cookText: "Chill the dried romaine while you make the dressing so the salad is crisp at the table.",
    cookMinutes: 0,
  },
  "dip-chickpeas": {
    id: "dip-chickpeas", title: "Chickpea Dip", short: "chickpea dip", kind: "dip",
    items: [sp("canned chickpeas", 0.4, "cup", "Canned goods", 0.42)],
    prep: "Drain and rinse the chickpeas, then pat them dry",
    cookText: "Drain the chickpeas very well so the dip stays thick instead of watery.",
    cookMinutes: 0,
  },
  "dip-white-beans": {
    id: "dip-white-beans", title: "White Bean Dip", short: "white bean dip", kind: "dip",
    items: [sp("canned white beans", 0.4, "cup", "Canned goods", 0.45)],
    prep: "Drain and rinse the white beans, then pat them dry",
    cookText: "Drain the beans well; their creamy starch makes a smooth dip without any cooking.",
    cookMinutes: 0,
  },
  "dip-black-beans": {
    id: "dip-black-beans", title: "Black Bean Dip", short: "black bean dip", kind: "dip",
    items: [sp("canned black beans", 0.4, "cup", "Canned goods", 0.38)],
    prep: "Drain and rinse the black beans, then pat them dry",
    cookText: "Drain and rinse the beans well so the dip is thick and not salty from the can liquid.",
    cookMinutes: 0,
  },
  "dip-avocado": {
    id: "dip-avocado", title: "Avocado Mash", short: "avocado", kind: "dip",
    items: [sp("ripe avocado", 0.5, "each", "Produce", 0.55)],
    prep: "Halve the avocado, scoop out the flesh, and mash it roughly with a fork",
    cookText: "Mash the avocado just before mixing so it stays bright green and creamy.",
    cookMinutes: 0,
  },
  "dip-yogurt": {
    id: "dip-yogurt", title: "Whipped Yogurt", short: "whipped yogurt", kind: "dip",
    items: [sp("plain Greek yogurt", 0.75, "cup", "Dairy", 0.75, ["dairy"], ["dairy"])],
    prep: "Spoon the cold Greek yogurt into a bowl and whisk until smooth",
    cookText: "Whisk the yogurt until glossy so the flavors blend in evenly.",
    cookMinutes: 0,
  },
  "eggbase-eggs": {
    id: "eggbase-eggs", title: "Whole Eggs", short: "eggs", kind: "eggbase",
    items: [sp("eggs", 2, "each", "Dairy", 0.42, ["egg"], ["egg"])],
    prep: "Crack the eggs into a bowl and beat with a fork until the whites and yolks are fully blended",
    cookText: "Beat the eggs with a pinch of salt until no streaks of white remain; this helps them cook evenly and stay tender.",
    cookMinutes: 6,
  },
  "eggbase-whites": {
    id: "eggbase-whites", title: "Eggs & Egg Whites", short: "eggs and egg whites", kind: "eggbase",
    items: [sp("eggs", 1, "each", "Dairy", 0.21, ["egg"], ["egg"]), sp("egg whites", 0.5, "cup", "Dairy", 0.35, ["egg"], ["egg"])],
    prep: "Crack the egg into a bowl, add the egg whites, and beat with a fork until evenly combined",
    cookText: "Beat the egg and egg whites with a pinch of salt until slightly foamy so they cook into a light, even layer.",
    cookMinutes: 6,
  },
  "eggbase-cottage": {
    id: "eggbase-cottage", title: "Eggs & Cottage Cheese", short: "eggs and cottage cheese", kind: "eggbase",
    items: [sp("eggs", 2, "each", "Dairy", 0.42, ["egg"], ["egg"]), sp("low-fat cottage cheese", 0.25, "cup", "Dairy", 0.25, ["dairy"], ["dairy"])],
    prep: "Crack the eggs into a bowl, add the cottage cheese, and whisk until mostly smooth",
    cookText: "Whisk the eggs and cottage cheese together with a pinch of salt; the cottage cheese melts into the eggs and makes them fluffy.",
    cookMinutes: 6,
  },
  "eggbase-tofu": {
    id: "eggbase-tofu", title: "Tofu Scramble", short: "tofu", kind: "eggbase",
    items: [sp("extra-firm tofu", 4, "oz", "Refrigerated", 0.65, ["soy"])],
    prep: "Pat the tofu dry, then crumble it with your fingers into bite-size pieces",
    cookText: "Press the tofu gently with paper towels and crumble it into irregular pieces so the edges brown while the center stays soft.",
    cookMinutes: 8,
  },
};

/* ------------------------------ Proteins ------------------------------- */

const rawMeatPrep = (label: string) => `Pat the ${label} dry with paper towels and cut it into bite-size pieces on a separate board`;

function rawProtein(
  id: string,
  title: string,
  name: string,
  unit: string,
  qty: number,
  aisle: string,
  cost: number,
  allergens: Allergen[],
  animal: AnimalTag[],
  prep: string,
  texts: { pan: string; pot: string; oven?: string },
): ProteinItem {
  return { id, title, name, unit, qty, aisle, cost, raw: true, allergens, animal, prep, ...texts };
}

function readyProtein(
  id: string,
  title: string,
  name: string,
  unit: string,
  qty: number,
  aisle: string,
  cost: number,
  allergens: Allergen[],
  animal: AnimalTag[],
  prep: string,
  texts: { noCook: string; pan?: string; pot?: string; oven?: string; micro?: string },
): ProteinItem {
  return { id, title, name, unit, qty, aisle, cost, raw: false, allergens, animal, prep, ...texts };
}

export const PROTEINS: Record<string, ProteinItem> = {
  "chicken-breast": rawProtein("chicken-breast", "Chicken", "chicken breast", "oz", 4, "Meat", 1.10, [], ["poultry"], rawMeatPrep("chicken breast"), {
    pan: "Cook the chicken in a single layer over medium-high heat 5–6 minutes per side without moving it too soon, until golden outside and the thickest piece reaches 165°F (74°C) on an instant-read thermometer. Transfer to a board and rest 3 minutes before slicing.",
    pot: "Add the chicken to the simmering sauce, lower the heat to a gentle bubble, and cook 10–12 minutes, stirring occasionally, until every piece reaches 165°F (74°C).",
    oven: "Spread the chicken on the hot sheet pan and roast 18–20 minutes, turning once, until browned and 165°F (74°C) in the center.",
  }),
  "chicken-thigh": rawProtein("chicken-thigh", "Chicken Thigh", "boneless chicken thighs", "oz", 4, "Meat", 0.85, [], ["poultry"], rawMeatPrep("chicken thighs"), {
    pan: "Cook the chicken thighs skin-side down if skin-on, 6–7 minutes per side, until deeply golden and 165°F (74°C) at the thickest part. Rest 3 minutes, then slice against the grain.",
    pot: "Cut the thighs into chunks and simmer in the sauce 12–15 minutes until tender and 165°F (74°C).",
    oven: "Roast the thighs 22–25 minutes, turning once, until browned and 165°F (74°C).",
  }),
  "ground-turkey": rawProtein("ground-turkey", "Ground Turkey", "ground turkey", "oz", 4, "Meat", 0.95, [], ["poultry"], "Break the ground turkey into small pieces with a spoon", {
    pan: "Brown the ground turkey over medium-high heat 6–8 minutes, breaking it apart with a wooden spoon, until no pink remains and it reaches 165°F (74°C).",
    pot: "Add the ground turkey to the pot and cook 7–9 minutes, breaking it apart, until crumbled, browned, and 165°F (74°C).",
  }),
  "ground-beef": rawProtein("ground-beef", "Ground Beef", "lean ground beef", "oz", 4, "Meat", 1.15, [], ["meat"], "Break the ground beef into small pieces with a spoon", {
    pan: "Brown the ground beef over medium-high heat 6–8 minutes, breaking it apart, until browned and no pink remains (160°F / 71°C).",
    pot: "Cook the ground beef in the pot 7–9 minutes, breaking it apart, until crumbled, browned, and 160°F (71°C).",
  }),
  "beef-strips": rawProtein("beef-strips", "Beef", "sirloin beef strips", "oz", 4, "Meat", 1.45, [], ["meat"], "Pat the beef strips dry; slice any thick pieces into thin strips against the grain", {
    pan: "Sear the beef strips in a single layer over high heat 1–2 minutes per side for medium (145°F / 63°C) or 2–3 minutes for medium-well, then rest 3 minutes.",
    pot: "Brown the beef strips 2–3 minutes, then simmer in the sauce 8–10 minutes until tender and 145°F (63°C) or hotter.",
  }),
  salmon: rawProtein("salmon", "Salmon", "salmon fillet", "oz", 4, "Seafood", 1.75, ["fish"], ["fish"], "Pat the salmon dry and check for pin bones with your fingertips", {
    pan: "Sear the salmon flesh-side down 3–4 minutes until golden, flip, and cook 3–4 minutes more until opaque and 145°F (63°C) at the center.",
    pot: "Cut the salmon into 1-inch cubes and add to the simmering sauce for the last 6–8 minutes, until opaque and 145°F (63°C).",
    oven: "Roast the salmon 12–14 minutes until opaque and 145°F (63°C) in the center.",
  }),
  cod: rawProtein("cod", "Cod", "cod fillet", "oz", 4, "Seafood", 1.35, ["fish"], ["fish"], "Pat the cod dry and check carefully for pin bones", {
    pan: "Cook the cod 3–4 minutes per side over medium heat until the fish flakes easily and reaches 145°F (63°C).",
    pot: "Cut the cod into large chunks and simmer gently 6–8 minutes until opaque and 145°F (63°C).",
    oven: "Roast the cod 12–15 minutes until opaque and 145°F (63°C).",
  }),
  shrimp: rawProtein("shrimp", "Shrimp", "shrimp, peeled and deveined", "oz", 4, "Seafood", 1.55, ["shellfish"], ["shellfish"], "Pat the shrimp dry and check that they are peeled and deveined", {
    pan: "Cook the shrimp over medium-high heat 2–3 minutes per side until pink, curled into a C shape, and 145°F (63°C).",
    pot: "Add the shrimp during the last 2–3 minutes of simmering, until pink, curled, and 145°F (63°C).",
    oven: "Scatter the shrimp over the sheet pan and roast 8–10 minutes until pink and 145°F (63°C).",
  }),
  tofu: readyProtein("tofu", "Tofu", "extra-firm tofu", "oz", 4, "Refrigerated", 0.65, ["soy"], [], "Press the tofu between paper towels for 10 minutes, then cut it into ¾-inch cubes", {
    noCook: "Pat the tofu very dry and cube it; for the best texture use baked or smoked tofu from the refrigerated case.",
    pan: "Fry the tofu in a single layer 7–9 minutes, turning every 2 minutes, until golden and crisp on most sides.",
    pot: "Slide the tofu cubes into the simmering sauce and cook 5 minutes so they absorb flavor.",
    oven: "Toss the tofu with a little oil and roast 20–22 minutes at 425°F, turning halfway, until crisp at the edges.",
    micro: "Put the tofu in a covered microwave-safe bowl and microwave 2 minutes, then drain any released water.",
  }),
  tempeh: rawProtein("tempeh", "Tempeh", "tempeh", "oz", 3, "Refrigerated", 0.95, ["soy"], [], "Cut the tempeh into thin strips or bite-size cubes", {
    pan: "Fry the tempeh in a single layer 8–10 minutes, turning often, until deeply golden and crisp.",
    pot: "Simmer the tempeh strips in the sauce 6–8 minutes until tender and coated.",
    oven: "Roast the tempeh 18–20 minutes at 425°F, turning once, until browned and firm.",
  }),
  chickpeas: readyProtein("chickpeas", "Chickpeas", "canned chickpeas", "cup", 0.75, "Canned goods", 0.45, [], [], "Drain and rinse the chickpeas well", {
    noCook: "Drain and rinse the chickpeas well and pat them dry so they do not water down the dish.",
    pan: "Drain and rinse the chickpeas, then fry them in the pan 5–6 minutes until lightly browned and crisp at the edges.",
    pot: "Add the drained chickpeas and simmer 3–4 minutes to warm them through.",
    oven: "Drain, rinse, and dry the chickpeas, toss with oil, and roast 20–22 minutes at 425°F until crisp.",
    micro: "Drain and rinse the chickpeas, then microwave in a covered bowl 90 seconds until hot.",
  }),
  "black-beans": readyProtein("black-beans", "Black Beans", "canned black beans", "cup", 0.75, "Canned goods", 0.40, [], [], "Drain and rinse the black beans", {
    noCook: "Drain and rinse the black beans well.",
    pan: "Drain and rinse the beans, then cook 4–5 minutes in the pan, mashing a few beans against the side to thicken the dish.",
    pot: "Add the drained beans and simmer 3–4 minutes to heat through.",
    oven: "Drain and rinse the beans, toss with oil, and roast 18–20 minutes at 425°F until slightly crisp.",
    micro: "Drain and rinse the beans, then microwave in a covered bowl 90 seconds.",
  }),
  "white-beans": readyProtein("white-beans", "White Beans", "canned white beans", "cup", 0.75, "Canned goods", 0.45, [], [], "Drain and rinse the white beans", {
    noCook: "Drain and rinse the white beans well.",
    pan: "Drain the beans and cook 4–5 minutes in the pan, mashing a few to make a creamy coating.",
    pot: "Add the drained beans and simmer 3–4 minutes until hot.",
    oven: "Drain, rinse, and dry the beans, toss with oil, and roast 20 minutes at 425°F until golden.",
    micro: "Drain and rinse the beans, then microwave in a covered bowl 90 seconds.",
  }),
  "kidney-beans": readyProtein("kidney-beans", "Kidney Beans", "canned kidney beans", "cup", 0.75, "Canned goods", 0.45, [], [], "Drain and rinse the kidney beans", {
    noCook: "Drain and rinse the kidney beans well.",
    pan: "Drain and rinse the beans, then cook 4–5 minutes until hot and lightly coated in the sauce.",
    pot: "Add the drained beans and simmer 4–5 minutes to heat through.",
    oven: "Drain, rinse, and toss with oil; roast 18–20 minutes at 425°F.",
    micro: "Drain and rinse the beans, then microwave in a covered bowl 90 seconds.",
  }),
  lentils: readyProtein("lentils", "Lentils", "cooked green lentils", "cup", 0.75, "Canned goods", 0.55, [], [], "Drain and rinse the cooked lentils if canned", {
    noCook: "Drain and rinse the cooked lentils well.",
    pan: "Add the cooked lentils to the pan and cook 3–4 minutes until hot and lightly crisped.",
    pot: "Stir in the cooked lentils and simmer 3–4 minutes to heat through.",
    oven: "Toss the cooked lentils with oil and roast 15–18 minutes at 425°F until slightly crisp.",
    micro: "Microwave the lentils in a covered bowl 90 seconds until hot.",
  }),
  edamame: readyProtein("edamame", "Edamame", "cooked shelled edamame", "cup", 0.75, "Frozen", 0.65, ["soy"], [], "If frozen, thaw the shelled edamame under warm running water and drain", {
    noCook: "Thaw the cooked edamame under warm water, drain, and pat dry.",
    pan: "Add the thawed edamame and cook 4–5 minutes until hot and lightly blistered.",
    pot: "Stir the edamame into the pot and simmer 3–4 minutes until hot.",
    oven: "Toss the thawed edamame with oil and roast 15 minutes at 425°F.",
    micro: "Microwave the edamame in a covered bowl 2 minutes, then drain.",
  }),
  eggs: rawProtein("eggs", "Eggs", "eggs", "each", 2, "Dairy", 0.42, ["egg"], ["egg"], "Crack the eggs into a bowl and beat with a fork until smooth", {
    pan: "Pour the eggs into the pan and let them set 30 seconds, then push the set edges toward the center with a spatula. Cook 2–3 minutes total until softly set and no raw egg remains.",
    pot: "Lower the eggs gently into simmering water and cook 8–10 minutes for firm yolks, then peel under cool running water.",
    oven: "Whisk the eggs, pour them into the pan, and bake 18–22 minutes until the center is set and no liquid egg remains.",
  }),
  "hard-boiled-eggs": readyProtein("hard-boiled-eggs", "Hard-Boiled Eggs", "hard-boiled eggs", "each", 2, "Dairy", 0.55, ["egg"], ["egg"], "Peel the hard-boiled eggs and cut them into wedges or halves", {
    noCook: "Peel and slice the chilled hard-boiled eggs.",
    pan: "Warm the halved eggs in the pan 1–2 minutes, cut-side down, until lightly golden.",
    micro: "Warm the peeled eggs in a covered bowl 30 seconds; do not microwave whole unpeeled eggs.",
  }),
  "canned-tuna": readyProtein("canned-tuna", "Tuna", "canned tuna", "can", 0.5, "Canned goods", 0.75, ["fish"], ["fish"], "Drain the tuna can well and flake the fish with a fork", {
    noCook: "Drain the tuna well, flake it with a fork, and check for any small bones.",
    pan: "Add the drained tuna to the pan and cook 2–3 minutes just until hot.",
    pot: "Stir the drained tuna into the pot during the last 2 minutes of cooking.",
    oven: "Flake the drained tuna over the sheet pan for the last 5 minutes of roasting to warm it through.",
    micro: "Drain the tuna and microwave in a covered bowl 45 seconds.",
  }),
  "canned-salmon": readyProtein("canned-salmon", "Canned Salmon", "canned salmon", "can", 0.5, "Canned goods", 1.05, ["fish"], ["fish"], "Drain the salmon and remove any skin and bones if you prefer", {
    noCook: "Drain the salmon, remove any skin and bones, and flake it gently.",
    pan: "Warm the drained salmon in the pan 2–3 minutes, breaking it into large flakes.",
    pot: "Stir the salmon into the pot for the last 2 minutes to warm through.",
    oven: "Flake the drained salmon over the pan for the last 4 minutes of roasting.",
    micro: "Warm the drained salmon in a covered bowl 45 seconds.",
  }),
  paneer: readyProtein("paneer", "Paneer", "paneer", "oz", 4, "Refrigerated", 1.35, ["dairy"], ["dairy"], "Cut the paneer into ¾-inch cubes", {
    noCook: "Cube the paneer and let it come to room temperature for 10 minutes so it stays soft.",
    pan: "Fry the paneer cubes 5–6 minutes, turning, until golden on most sides.",
    pot: "Fold the paneer into the simmering sauce and cook 5–6 minutes until soft and hot.",
    oven: "Toss the paneer with oil and roast 15–18 minutes at 425°F until golden.",
    micro: "Microwave the paneer cubes in a covered bowl 1–2 minutes until soft and warm.",
  }),
  halloumi: rawProtein("halloumi", "Halloumi", "halloumi cheese", "oz", 3, "Refrigerated", 1.50, ["dairy"], ["dairy"], "Pat the halloumi dry and slice it into ½-inch planks", {
    pan: "Cook the halloumi planks 2–3 minutes per side until deeply golden and soft in the middle.",
    oven: "Roast the halloumi planks 10–12 minutes at 425°F until golden.",
    pot: "Cube the halloumi and fold it into the hot sauce for the last 2 minutes; it will soften but not melt completely.",
  }),
  seitan: readyProtein("seitan", "Seitan", "seitan", "oz", 4, "Refrigerated", 1.20, ["gluten"], [], "Slice the seitan into thin strips", {
    noCook: "Slice the seitan thinly; it is ready to eat cold in salads or wraps.",
    pan: "Fry the seitan strips 6–8 minutes, turning, until browned and crisp at the edges.",
    pot: "Simmer the seitan strips in the sauce 5–6 minutes until tender.",
    oven: "Toss the strips with oil and roast 15 minutes at 425°F until crisp.",
    micro: "Microwave the seitan strips in a covered bowl 90 seconds until hot.",
  }),
};

/* ------------------------------- Veggies ------------------------------- */

function veg(
  id: string,
  title: string,
  name: string,
  unit: string,
  qty: number,
  aisle: string,
  cost: number,
  prep: string,
  style: VegItem["style"],
  rawOk: boolean,
  noCook?: string,
): VegItem {
  return { id, title, name, unit, qty, aisle, cost, prep, style, rawOk, ...(noCook ? { noCook } : {}) };
}

export const VEGGIES: Record<string, VegItem> = {
  broccoli: veg("broccoli", "Broccoli", "broccoli", "cup", 1, "Produce", 0.55, "Cut the broccoli into bite-size florets and peel the tough stalk", "dense", false),
  cauliflower: veg("cauliflower", "Cauliflower", "cauliflower", "cup", 1, "Produce", 0.60, "Cut the cauliflower into small florets so it cooks evenly", "dense", false),
  "bell-pepper": veg("bell-pepper", "Bell Pepper", "bell pepper", "each", 0.5, "Produce", 0.55, "Core the bell pepper, remove the seeds, and slice it into thin strips", "quick", true, "Core, seed, and slice the bell pepper into thin strips."),
  zucchini: veg("zucchini", "Zucchini", "zucchini", "each", 0.5, "Produce", 0.45, "Trim the zucchini and cut it into half-moons or thin ribbons", "quick", true, "Trim the zucchini and cut it into thin ribbons or small dice."),
  mushrooms: veg("mushrooms", "Mushrooms", "mushrooms", "oz", 4, "Produce", 0.55, "Brush the mushrooms clean and slice them ¼ inch thick", "quick", false),
  spinach: veg("spinach", "Spinach", "baby spinach", "cup", 2, "Produce", 0.50, "Wash the spinach and remove any long stems", "leafy", true, "Wash and dry the baby spinach and remove any long stems."),
  kale: veg("kale", "Kale", "kale", "cup", 1.5, "Produce", 0.55, "Remove the kale stems and tear the leaves into bite-size pieces", "leafy", true, "Remove the stems and finely shred the kale."),
  carrots: veg("carrots", "Carrots", "carrots", "each", 1, "Produce", 0.25, "Peel the carrots and cut them into thin coins or matchsticks", "dense", true, "Peel the carrots and cut them into thin matchsticks."),
  "green-beans": veg("green-beans", "Green Beans", "green beans", "cup", 1.5, "Produce", 0.55, "Trim the stem ends of the green beans and cut long ones in half", "quick", false),
  "snap-peas": veg("snap-peas", "Snap Peas", "snap peas", "cup", 1.5, "Produce", 0.75, "Trim the stem ends of the snap peas and pull off any strings", "quick", true, "Trim the snap peas and cut any large ones in half."),
  cabbage: veg("cabbage", "Cabbage", "green cabbage", "cup", 2, "Produce", 0.35, "Core the cabbage and shred it finely with a sharp knife", "quick", true, "Core and shred the cabbage finely."),
  "cherry-tomatoes": veg("cherry-tomatoes", "Cherry Tomatoes", "cherry tomatoes", "cup", 0.75, "Produce", 0.65, "Rinse the cherry tomatoes and halve them", "soft", true, "Rinse the cherry tomatoes and halve or quarter them."),
  corn: veg("corn", "Corn", "frozen corn kernels", "cup", 1, "Frozen", 0.40, "Measure the frozen corn and thaw it in a strainer under warm water", "soft", false),
  peas: veg("peas", "Peas", "frozen peas", "cup", 1, "Frozen", 0.35, "Measure the frozen peas; no need to thaw them first", "soft", false),
  eggplant: veg("eggplant", "Eggplant", "eggplant", "each", 0.5, "Produce", 0.65, "Trim the eggplant and cut it into ¾-inch cubes", "dense", false),
  "bok-choy": veg("bok-choy", "Bok Choy", "baby bok choy", "each", 1, "Produce", 0.60, "Trim the base of the bok choy and separate the leaves, keeping the stems", "leafy", false),
  asparagus: veg("asparagus", "Asparagus", "asparagus", "oz", 4, "Produce", 0.85, "Snap off the woody ends of the asparagus and cut the spears into 2-inch pieces", "quick", false),
  onion: veg("onion", "Onion", "yellow onion", "each", 0.5, "Produce", 0.30, "Peel the onion, cut it in half through the root, and slice it into thin half-moons", "quick", true, "Peel, halve, and thinly slice the onion."),
  "brussels-sprouts": veg("brussels-sprouts", "Brussels Sprouts", "Brussels sprouts", "cup", 1.5, "Produce", 0.65, "Trim the ends of the Brussels sprouts and cut them in half through the core", "dense", false),
  "butternut-squash": veg("butternut-squash", "Butternut Squash", "butternut squash", "cup", 1.5, "Produce", 0.80, "Peel the squash, scoop out the seeds, and cut the flesh into ¾-inch cubes", "dense", false),
  cucumber: veg("cucumber", "Cucumber", "cucumber", "each", 0.5, "Produce", 0.45, "Rinse the cucumber and cut it into thin coins or half-moons", "quick", true, "Rinse the cucumber and cut it into thin coins or dice."),
  radish: veg("radish", "Radish", "radishes", "each", 2, "Produce", 0.25, "Rinse the radishes, trim the ends, and slice them thinly", "quick", true, "Rinse the radishes, trim the ends, and slice them thinly."),
};

export const VEG_LIST = Object.values(VEGGIES);
export const COOKING_VEG = VEG_LIST.filter((item) => item.id !== "cucumber");
export const RAW_VEG = VEG_LIST.filter((item) => item.rawOk);

/* -------------------------------- Fruits ------------------------------- */

export const FRUITS: VegItem[] = [
  veg("banana", "Banana", "banana", "each", 1, "Produce", 0.30, "Peel the banana and slice it into coins", "soft", true, "Peel and slice the banana into coins."),
  veg("strawberries", "Strawberries", "strawberries", "cup", 0.75, "Produce", 0.75, "Rinse the strawberries, hull them, and slice them", "soft", true, "Rinse, hull, and slice the strawberries."),
  veg("blueberries", "Blueberries", "blueberries", "cup", 0.5, "Produce", 0.85, "Rinse the blueberries and pat them dry", "soft", true, "Rinse the blueberries and pat them dry."),
  veg("raspberries", "Raspberries", "raspberries", "cup", 0.5, "Produce", 0.95, "Rinse the raspberries gently and drain them well", "soft", true, "Rinse the raspberries gently and drain them."),
  veg("mango", "Mango", "mango", "each", 0.5, "Produce", 0.85, "Peel the mango, cut the flesh off the pit, and dice it", "soft", true, "Peel and dice the mango."),
  veg("apple", "Apple", "apple", "each", 0.5, "Produce", 0.45, "Core the apple and cut it into bite-size pieces", "soft", true, "Core and dice the apple."),
  veg("peach", "Peach", "peach", "each", 0.5, "Produce", 0.65, "Pit the peach and slice it into wedges", "soft", true, "Pit and slice the peach."),
  veg("pear", "Pear", "pear", "each", 0.5, "Produce", 0.60, "Core the pear and cut it into bite-size pieces", "soft", true, "Core and dice the pear."),
  veg("kiwi", "Kiwi", "kiwi", "each", 0.5, "Produce", 0.40, "Peel the kiwi and cut it into rounds", "soft", true, "Peel and slice the kiwi."),
];

/* -------------------------------- Sauces ------------------------------- */

export const SAUCES: Record<string, SauceItem> = {
  "garlic-herb": {
    id: "garlic-herb", name: "Garlic Herb", style: "Garlic Herb", cuisine: "Mediterranean",
    items: [sp("olive oil", 0.5, "tbsp", "Oils", 0.08), sp("lemon", 0.25, "each", "Produce", 0.12), sp("garlic", 0.25, "clove", "Produce", 0.03), sp("dried oregano", 0.25, "tsp", "Spices", 0.03)],
    mix: "Whisk the olive oil, lemon juice, minced garlic, oregano, a pinch of salt, and black pepper in a small bowl. Let it sit while you prep so the garlic softens and the dried herbs bloom.",
  },
  "lemon-tahini": {
    id: "lemon-tahini", name: "Lemon Tahini", style: "Lemon Tahini", cuisine: "Middle Eastern",
    items: [sp("tahini", 0.5, "tbsp", "Spreads", 0.14, ["sesame"]), sp("lemon", 0.25, "each", "Produce", 0.12), sp("garlic", 0.2, "clove", "Produce", 0.02), sp("ground cumin", 0.2, "tsp", "Spices", 0.03)],
    mix: "Stir the tahini with the lemon juice, minced garlic, cumin, a pinch of salt, and 1 tablespoon of water per serving. It will seize at first, then turn smooth and pourable as you keep stirring.",
  },
  "peanut-lime": {
    id: "peanut-lime", name: "Peanut Lime", style: "Peanut Lime", cuisine: "Southeast Asian",
    items: [sp("peanut butter", 0.5, "tbsp", "Spreads", 0.11, ["peanut"]), sp("lime", 0.25, "each", "Produce", 0.15), sp("tamari (gluten-free soy sauce)", 0.3, "tbsp", "Condiments", 0.04, ["soy"]), sp("fresh ginger", 0.2, "tsp", "Produce", 0.03)],
    mix: "Whisk the peanut butter, lime juice, tamari, grated ginger, and 1 tablespoon of warm water per serving until smooth and creamy. Taste; it should be salty, sour, and a little sweet.",
  },
  "tomato-basil": {
    id: "tomato-basil", name: "Tomato Basil", style: "Tomato Basil", cuisine: "Italian",
    items: [sp("canned crushed tomatoes", 0.35, "cup", "Canned goods", 0.16), sp("garlic", 0.25, "clove", "Produce", 0.03), sp("tomato paste", 0.4, "tbsp", "Canned goods", 0.04), sp("dried basil", 0.25, "tsp", "Spices", 0.03), sp("olive oil", 0.25, "tbsp", "Oils", 0.04)],
    mix: "Stir the crushed tomatoes, minced garlic, tomato paste, basil, olive oil, a pinch of salt, and a pinch of sugar in a bowl. The paste deepens the tomato flavor and helps the sauce cling.",
  },
  "coconut-curry": {
    id: "coconut-curry", name: "Coconut Curry", style: "Coconut Curry", cuisine: "Thai-inspired",
    items: [sp("canned coconut milk", 0.35, "cup", "Canned goods", 0.30), sp("curry powder", 0.5, "tsp", "Spices", 0.05), sp("garlic", 0.25, "clove", "Produce", 0.03), sp("fresh ginger", 0.2, "tsp", "Produce", 0.03), sp("tamari (gluten-free soy sauce)", 0.3, "tbsp", "Condiments", 0.04, ["soy"])],
    mix: "Whisk the coconut milk, curry powder, minced garlic, grated ginger, tamari, and a pinch of salt. Shake the can well before opening so the cream and liquid are evenly mixed.",
  },
  chipotle: {
    id: "chipotle", name: "Smoky Chipotle", style: "Smoky Chipotle", cuisine: "Mexican-inspired",
    items: [sp("tomato paste", 0.4, "tbsp", "Canned goods", 0.04), sp("chipotle in adobo", 0.25, "tsp", "Canned goods", 0.06), sp("ground cumin", 0.25, "tsp", "Spices", 0.03), sp("lime", 0.25, "each", "Produce", 0.15), sp("water", 1, "tbsp", "Other", 0)],
    mix: "Mash the chipotle pepper with a fork, then stir it with the tomato paste, cumin, lime juice, water, and a pinch of salt. Start with a little chipotle if you are sensitive to heat; it is smoky and spicy.",
  },
  "honey-mustard": {
    id: "honey-mustard", name: "Honey Mustard", style: "Honey Mustard", cuisine: "American",
    items: [sp("Dijon mustard", 0.4, "tbsp", "Condiments", 0.05), sp("honey", 0.4, "tbsp", "Spreads", 0.12, [], ["honey"]), sp("apple cider vinegar", 0.25, "tbsp", "Condiments", 0.03), sp("olive oil", 0.4, "tbsp", "Oils", 0.06)],
    mix: "Whisk the mustard, honey, vinegar, olive oil, and a pinch of salt until glossy and emulsified. Taste and add a few drops more vinegar if it feels too sweet.",
  },
  pesto: {
    id: "pesto", name: "Sunflower Basil Pesto", style: "Basil Pesto", cuisine: "Italian",
    items: [sp("fresh basil", 0.2, "cup", "Produce", 0.30), sp("sunflower seeds", 0.4, "tbsp", "Spreads", 0.06), sp("Parmesan cheese", 0.4, "tbsp", "Dairy", 0.14, ["dairy"], ["dairy"]), sp("olive oil", 0.5, "tbsp", "Oils", 0.08), sp("garlic", 0.2, "clove", "Produce", 0.02)],
    mix: "Finely chop the basil, sunflower seeds, and garlic, then stir in the Parmesan, olive oil, and a pinch of salt. Add a spoon of warm water if it is too thick to spoon.",
  },
  "soy-ginger": {
    id: "soy-ginger", name: "Soy Ginger", style: "Soy Ginger", cuisine: "East Asian",
    items: [sp("tamari (gluten-free soy sauce)", 0.5, "tbsp", "Condiments", 0.06, ["soy"]), sp("rice vinegar", 0.3, "tbsp", "Condiments", 0.04), sp("maple syrup", 0.2, "tbsp", "Spreads", 0.08), sp("fresh ginger", 0.25, "tsp", "Produce", 0.04), sp("garlic", 0.25, "clove", "Produce", 0.03)],
    mix: "Stir the tamari, rice vinegar, maple syrup, grated ginger, and minced garlic with 1 tablespoon of water per serving. Taste and adjust with a little more maple syrup if it is too salty.",
  },
  "miso-sesame": {
    id: "miso-sesame", name: "Miso Sesame", style: "Miso Sesame", cuisine: "Japanese-inspired",
    items: [sp("white miso paste", 0.4, "tbsp", "Refrigerated", 0.10, ["soy"]), sp("toasted sesame oil", 0.25, "tbsp", "Oils", 0.08, ["sesame"]), sp("rice vinegar", 0.25, "tbsp", "Condiments", 0.03), sp("fresh ginger", 0.2, "tsp", "Produce", 0.03), sp("water", 1, "tbsp", "Other", 0)],
    mix: "Whisk the miso, sesame oil, rice vinegar, grated ginger, and warm water until smooth. Miso is salty and savory, so taste before adding any extra salt.",
  },
  "creamy-tomato": {
    id: "creamy-tomato", name: "Creamy Tomato", style: "Creamy Tomato", cuisine: "Italian-American",
    items: [sp("canned crushed tomatoes", 0.35, "cup", "Canned goods", 0.16), sp("cream cheese", 0.5, "tbsp", "Dairy", 0.08, ["dairy"], ["dairy"]), sp("Parmesan cheese", 0.3, "tbsp", "Dairy", 0.11, ["dairy"], ["dairy"]), sp("garlic", 0.25, "clove", "Produce", 0.03), sp("dried basil", 0.2, "tsp", "Spices", 0.02)],
    mix: "Warm the crushed tomatoes, garlic, and basil together, then whisk in the cream cheese and Parmesan until melted and smooth. Add a pinch of salt and a little water if it is thick.",
  },
  chimichurri: {
    id: "chimichurri", name: "Chimichurri", style: "Chimichurri", cuisine: "South American",
    items: [sp("fresh parsley", 0.25, "cup", "Produce", 0.18), sp("olive oil", 0.5, "tbsp", "Oils", 0.08), sp("red wine vinegar", 0.3, "tbsp", "Condiments", 0.04), sp("garlic", 0.2, "clove", "Produce", 0.02), sp("dried oregano", 0.2, "tsp", "Spices", 0.02)],
    mix: "Finely chop the parsley and garlic, then stir in the olive oil, vinegar, oregano, a pinch of salt, and chili flakes. Let it stand 5 minutes so the herbs soften into the oil.",
  },
  "salsa-verde": {
    id: "salsa-verde", name: "Salsa Verde", style: "Salsa Verde", cuisine: "Mexican",
    items: [sp("salsa verde", 0.4, "cup", "Condiments", 0.28), sp("lime", 0.15, "each", "Produce", 0.09), sp("fresh cilantro", 0.25, "tbsp", "Produce", 0.03), sp("ground cumin", 0.15, "tsp", "Spices", 0.02)],
    mix: "Stir the salsa verde with the lime juice, chopped cilantro, cumin, and a pinch of salt. It should taste bright and slightly tart, which balances rich fillings.",
  },
  "balsamic-herb": {
    id: "balsamic-herb", name: "Balsamic Herb", style: "Balsamic Herb", cuisine: "Mediterranean",
    items: [sp("balsamic vinegar", 0.4, "tbsp", "Condiments", 0.06), sp("olive oil", 0.4, "tbsp", "Oils", 0.06), sp("garlic", 0.2, "clove", "Produce", 0.02), sp("dried thyme", 0.2, "tsp", "Spices", 0.03), sp("maple syrup", 0.15, "tbsp", "Spreads", 0.06)],
    mix: "Whisk the balsamic vinegar, olive oil, minced garlic, thyme, maple syrup, and a pinch of salt until slightly thick. The maple syrup balances the sharp vinegar.",
  },
  "avocado-lime": {
    id: "avocado-lime", name: "Avocado Lime", style: "Avocado Lime", cuisine: "Mexican-inspired",
    items: [sp("ripe avocado", 0.25, "each", "Produce", 0.30), sp("lime", 0.25, "each", "Produce", 0.15), sp("fresh cilantro", 0.25, "tbsp", "Produce", 0.03), sp("water", 0.5, "tbsp", "Other", 0)],
    mix: "Mash the avocado with the lime juice, chopped cilantro, a pinch of salt, and 1 tablespoon of water per serving until creamy but still a little chunky.",
  },
  "maple-dijon": {
    id: "maple-dijon", name: "Maple Dijon", style: "Maple Dijon", cuisine: "American",
    items: [sp("Dijon mustard", 0.4, "tbsp", "Condiments", 0.05), sp("maple syrup", 0.35, "tbsp", "Spreads", 0.14), sp("apple cider vinegar", 0.25, "tbsp", "Condiments", 0.03), sp("olive oil", 0.3, "tbsp", "Oils", 0.05)],
    mix: "Whisk the mustard, maple syrup, vinegar, olive oil, and a pinch of salt until smooth. It should be tangy with a mellow sweetness that caramelizes nicely in a hot pan.",
  },
  "harissa-lemon": {
    id: "harissa-lemon", name: "Harissa Lemon", style: "Harissa Lemon", cuisine: "North African",
    items: [sp("harissa paste", 0.4, "tbsp", "Condiments", 0.14), sp("lemon", 0.25, "each", "Produce", 0.12), sp("olive oil", 0.5, "tbsp", "Oils", 0.08), sp("ground cumin", 0.2, "tsp", "Spices", 0.03)],
    mix: "Stir the harissa, lemon juice, olive oil, cumin, and a pinch of salt. Harissa heat varies by brand, so taste a dab first and use less if it is very spicy.",
  },
  "ginger-scallion": {
    id: "ginger-scallion", name: "Ginger Scallion", style: "Ginger Scallion", cuisine: "East Asian",
    items: [sp("scallions", 0.5, "each", "Produce", 0.10), sp("fresh ginger", 0.3, "tsp", "Produce", 0.04), sp("toasted sesame oil", 0.25, "tbsp", "Oils", 0.08, ["sesame"]), sp("rice vinegar", 0.25, "tbsp", "Condiments", 0.03), sp("tamari (gluten-free soy sauce)", 0.25, "tbsp", "Condiments", 0.03, ["soy"])],
    mix: "Slice the scallions thinly, then stir them with grated ginger, sesame oil, rice vinegar, tamari, and a pinch of salt. The sauce should be fragrant and sharp.",
  },
  "sriracha-lime": {
    id: "sriracha-lime", name: "Sriracha Lime", style: "Sriracha Lime", cuisine: "Fusion",
    items: [sp("mayonnaise", 0.4, "tbsp", "Condiments", 0.07, ["egg"], ["egg"]), sp("sriracha", 0.3, "tbsp", "Condiments", 0.05), sp("lime", 0.15, "each", "Produce", 0.09)],
    mix: "Stir the mayonnaise, sriracha, lime juice, and a spoon of water until drizzle-able. Taste and add more sriracha if you want a stronger kick.",
  },
  "tomato-broth": {
    id: "tomato-broth", name: "Tomato Herb Broth", style: "Tomato Herb", cuisine: "Mediterranean",
    items: [sp("vegetable broth", 1, "cup", "Canned goods", 0.35), sp("canned diced tomatoes", 0.3, "cup", "Canned goods", 0.15), sp("garlic", 0.2, "clove", "Produce", 0.02), sp("dried oregano", 0.2, "tsp", "Spices", 0.02), sp("olive oil", 0.25, "tbsp", "Oils", 0.04)],
    mix: "Stir the broth, diced tomatoes with their juice, minced garlic, oregano, olive oil, and black pepper in a bowl or measuring cup. Taste and add salt only if the broth is unsalted.",
  },
  "coconut-lime": {
    id: "coconut-lime", name: "Coconut Lime", style: "Coconut Lime", cuisine: "Southeast Asian",
    items: [sp("canned coconut milk", 0.4, "cup", "Canned goods", 0.34), sp("vegetable broth", 0.5, "cup", "Canned goods", 0.18), sp("lime", 0.2, "each", "Produce", 0.12), sp("fresh ginger", 0.2, "tsp", "Produce", 0.03), sp("tamari (gluten-free soy sauce)", 0.2, "tbsp", "Condiments", 0.03, ["soy"])],
    mix: "Whisk the coconut milk, broth, lime juice, grated ginger, tamari, and a pinch of salt. Shake the coconut can first so the cream is evenly mixed.",
  },
  "lemon-dill": {
    id: "lemon-dill", name: "Lemon Dill", style: "Lemon Dill", cuisine: "Greek-inspired",
    items: [sp("lemon", 0.25, "each", "Produce", 0.12), sp("olive oil", 0.4, "tbsp", "Oils", 0.06), sp("dried dill", 0.25, "tsp", "Spices", 0.03), sp("garlic", 0.2, "clove", "Produce", 0.02)],
    mix: "Whisk the lemon juice, olive oil, dried dill, minced garlic, a pinch of salt, and black pepper. Let it sit 5 minutes so the dill softens.",
  },
  "spiced-tomato": {
    id: "spiced-tomato", name: "Spiced Tomato", style: "Spiced Tomato", cuisine: "Indian-inspired",
    items: [sp("canned crushed tomatoes", 0.35, "cup", "Canned goods", 0.16), sp("canned coconut milk", 0.25, "cup", "Canned goods", 0.22), sp("garam masala", 0.4, "tsp", "Spices", 0.05), sp("garlic", 0.25, "clove", "Produce", 0.03), sp("fresh ginger", 0.2, "tsp", "Produce", 0.03)],
    mix: "Stir the crushed tomatoes, coconut milk, garam masala, minced garlic, grated ginger, and a pinch of salt. The spices bloom best when the sauce simmers for a few minutes.",
  },
  "cinnamon-vanilla": {
    id: "cinnamon-vanilla", name: "Cinnamon Vanilla", style: "Cinnamon Vanilla", cuisine: "Breakfast",
    items: [sp("ground cinnamon", 0.25, "tsp", "Spices", 0.03), sp("vanilla extract", 0.15, "tsp", "Baking", 0.08), sp("maple syrup", 0.3, "tbsp", "Spreads", 0.12)],
    mix: "Stir the cinnamon, vanilla, maple syrup, and a tiny pinch of salt into the base until smooth and fragrant. Cinnamon can clump, so break up any lumps with the back of the spoon.",
  },
  cocoa: {
    id: "cocoa", name: "Chocolate Cocoa", style: "Chocolate Cocoa", cuisine: "Breakfast",
    items: [sp("unsweetened cocoa powder", 0.35, "tbsp", "Baking", 0.06), sp("maple syrup", 0.35, "tbsp", "Spreads", 0.14)],
    mix: "Whisk the cocoa powder with the maple syrup and 1 tablespoon of warm water per serving until it forms a smooth, glossy syrup. Add a pinch of salt to make the chocolate taste deeper.",
  },
  berry: {
    id: "berry", name: "Berry Swirl", style: "Berry Swirl", cuisine: "Breakfast",
    items: [sp("berry jam", 0.4, "tbsp", "Spreads", 0.14), sp("lemon", 0.1, "each", "Produce", 0.05)],
    mix: "Stir the berry jam with the lemon juice and a spoon of warm water until it loosens into a spoonable swirl. Taste and add a drop more lemon if the jam is very sweet.",
  },
  "honey-cinnamon": {
    id: "honey-cinnamon", name: "Honey Cinnamon", style: "Honey Cinnamon", cuisine: "Breakfast",
    items: [sp("honey", 0.4, "tbsp", "Spreads", 0.12, [], ["honey"]), sp("ground cinnamon", 0.25, "tsp", "Spices", 0.03)],
    mix: "Warm the honey for 10 seconds if it is thick, then stir in the cinnamon and a tiny pinch of salt. Drizzle it in ribbons rather than stirring it all the way in.",
  },
  "peanut-maple": {
    id: "peanut-maple", name: "Peanut Maple", style: "Peanut Maple", cuisine: "Breakfast",
    items: [sp("peanut butter", 0.5, "tbsp", "Spreads", 0.11, ["peanut"]), sp("maple syrup", 0.3, "tbsp", "Spreads", 0.12), sp("vanilla extract", 0.1, "tsp", "Baking", 0.05)],
    mix: "Stir the peanut butter, maple syrup, vanilla, and 1 tablespoon of warm water per serving until pourable. Keep stirring; it will smooth out as the peanut butter loosens.",
  },
  "apple-pie": {
    id: "apple-pie", name: "Apple Pie", style: "Apple Pie", cuisine: "Breakfast",
    items: [sp("unsweetened applesauce", 0.35, "cup", "Canned goods", 0.18), sp("ground cinnamon", 0.25, "tsp", "Spices", 0.03), sp("ground nutmeg", 0.08, "tsp", "Spices", 0.03)],
    mix: "Stir the applesauce, cinnamon, nutmeg, and a tiny pinch of salt together. It should be thick like a compote; add a spoon of water only if it is stiff.",
  },
};

/* ------------------------------- Toppings ------------------------------ */

export const TOPPINGS: Record<string, ToppingItem> = {
  scallions: { id: "scallions", title: "Scallions", items: [sp("scallions", 0.25, "each", "Produce", 0.06)], finish: "Scatter the sliced scallions over the top for a fresh onion bite and a little green color." },
  cilantro: { id: "cilantro", title: "Cilantro", items: [sp("fresh cilantro", 0.25, "tbsp", "Produce", 0.04)], finish: "Finish with chopped cilantro; add it off the heat so its bright, citrusy flavor stays fresh." },
  basil: { id: "basil", title: "Fresh Basil", items: [sp("fresh basil", 0.1, "cup", "Produce", 0.12)], finish: "Tear the basil leaves over the hot dish at the last second so they wilt slightly but keep their perfume." },
  parsley: { id: "parsley", title: "Parsley", items: [sp("fresh parsley", 0.25, "tbsp", "Produce", 0.04)], finish: "Sprinkle the chopped parsley on top for a clean, grassy finish." },
  "lemon-wedge": { id: "lemon-wedge", title: "Lemon Wedge", items: [sp("lemon", 0.25, "each", "Produce", 0.12)], finish: "Serve with a lemon wedge so each person can add a last squeeze of acidity at the table." },
  "lime-wedge": { id: "lime-wedge", title: "Lime Wedge", items: [sp("lime", 0.25, "each", "Produce", 0.15)], finish: "Serve with lime wedges; a squeeze of lime at the table wakes up the whole dish." },
  "sesame-seeds": { id: "sesame-seeds", title: "Sesame Seeds", items: [sp("toasted sesame seeds", 0.4, "tsp", "Spices", 0.05, ["sesame"])], finish: "Sprinkle the toasted sesame seeds over the top for a nutty crunch." },
  peanuts: { id: "peanuts", title: "Crushed Peanuts", items: [sp("roasted peanuts", 0.4, "tbsp", "Spreads", 0.09, ["peanut"])], finish: "Scatter the crushed peanuts over the top for salty crunch; add them at the table so they stay crisp." },
  pepitas: { id: "pepitas", title: "Pepitas", items: [sp("pumpkin seeds", 0.4, "tbsp", "Spreads", 0.11)], finish: "Top with pepitas for a toasted, nutty crunch that holds up well in leftovers." },
  feta: { id: "feta", title: "Feta", items: [sp("feta cheese", 0.4, "tbsp", "Dairy", 0.15, ["dairy"], ["dairy"])], finish: "Crumble the feta over the hot food so it softens a little but keeps its salty tang." },
  cheddar: { id: "cheddar", title: "Cheddar", items: [sp("shredded cheddar cheese", 0.4, "cup", "Dairy", 0.18, ["dairy"], ["dairy"])], finish: "Sprinkle the cheddar over the hot dish and let it melt for a minute before serving." },
  yogurt: { id: "yogurt", title: "Yogurt Drizzle", items: [sp("plain Greek yogurt", 0.25, "cup", "Dairy", 0.22, ["dairy"], ["dairy"])], finish: "Spoon the cool yogurt over the top in thin swooshes; it balances heat and adds creaminess." },
  "sour-cream": { id: "sour-cream", title: "Sour Cream", items: [sp("sour cream", 0.25, "tbsp", "Dairy", 0.06, ["dairy"], ["dairy"])], finish: "Add a cool spoon of sour cream on top to mellow the spices." },
  avocado: { id: "avocado", title: "Avocado", items: [sp("ripe avocado", 0.25, "each", "Produce", 0.30)], finish: "Fan the avocado slices on top and season them with a tiny pinch of salt." },
  jalapenos: { id: "jalapenos", title: "Pickled Jalapeños", items: [sp("pickled jalapeños", 0.4, "tbsp", "Condiments", 0.06)], finish: "Add a few pickled jalapeños for a sharp, vinegary heat; serve them on the side for anyone who wants less spice." },
  "crispy-chickpeas": { id: "crispy-chickpeas", title: "Crispy Chickpeas", items: [sp("crispy chickpeas", 1, "tbsp", "Snacks", 0.10)], finish: "Finish with crispy chickpeas for a satisfying crunch against the softer ingredients." },
  granola: { id: "granola", title: "Granola", items: [sp("granola", 0.25, "cup", "Breakfast", 0.25, ["gluten"], ["honey"])], finish: "Add the granola just before eating so it stays crunchy instead of softening in the moisture." },
  seeds: { id: "seeds", title: "Sunflower Seeds", items: [sp("sunflower seeds", 0.4, "tbsp", "Spreads", 0.06)], finish: "Sprinkle the sunflower seeds on top for a light, salty crunch." },
  "tortilla-chips": { id: "tortilla-chips", title: "Tortilla Chips", items: [sp("baked tortilla chips", 0.5, "oz", "Snacks", 0.20)], finish: "Serve the chips on the side so they stay crisp for dipping." },
  "carrot-sticks": { id: "carrot-sticks", title: "Carrot Sticks", items: [sp("carrot sticks", 0.75, "cup", "Produce", 0.25)], finish: "Arrange the carrot sticks around the bowl for a cool, sweet crunch." },
  "cucumber-slices": { id: "cucumber-slices", title: "Cucumber Slices", items: [sp("cucumber slices", 0.75, "cup", "Produce", 0.25)], finish: "Serve with cucumber slices for a fresh, watery crunch that balances a rich dip." },
  "pepper-strips": { id: "pepper-strips", title: "Bell Pepper Strips", items: [sp("bell pepper strips", 0.75, "cup", "Produce", 0.30)], finish: "Add bell pepper strips for a sweet, crisp dipper." },
  "pita-chips": { id: "pita-chips", title: "Pita Chips", items: [sp("pita chips", 1, "oz", "Snacks", 0.30, ["gluten"])], finish: "Serve the pita chips beside the dip so they stay crunchy." },
};

/**
 * Food families for parts that can repeat the same food in another form, such as
 * cucumber and cucumber slices. One dish may not use two ids that share a family.
 */
export const SAME_FOOD_FAMILIES: Record<string, string[]> = {
  "bell-pepper": ["bell-pepper"],
  "pepper-strips": ["bell-pepper"],
  carrots: ["carrots"],
  "carrot-sticks": ["carrots"],
  cucumber: ["cucumber"],
  "cucumber-slices": ["cucumber"],
  "corn-tortillas": ["corn"],
  corn: ["corn"],
  chickpeas: ["chickpeas"],
  "crispy-chickpeas": ["chickpeas"],
  "peanut-butter": ["peanut"],
  "peanut-maple": ["peanut"],
  peanuts: ["peanut"],
  "sunflower-butter": ["sunflower"],
  seeds: ["sunflower"],
  "tomato-basil": ["tomato", "basil"],
  "creamy-tomato": ["tomato"],
  "spiced-tomato": ["tomato"],
  "tomato-broth": ["tomato"],
  "cherry-tomatoes": ["tomato"],
  pesto: ["basil"],
  basil: ["basil"],
  "avocado-lime": ["avocado"],
  "dip-avocado": ["avocado"],
  avocado: ["avocado"],
  "slaw-mix": ["cabbage"],
  cabbage: ["cabbage"],
  "shredded-kale": ["kale"],
  kale: ["kale"],
  "baby-spinach": ["spinach"],
  spinach: ["spinach"],
  "eggbase-eggs": ["egg"],
  "eggbase-whites": ["egg"],
  eggs: ["egg"],
  "hard-boiled-eggs": ["egg"],
};

export const SAUCE_LIST = Object.values(SAUCES);
export const TOPPING_LIST = Object.values(TOPPINGS);
export const PROTEIN_LIST = Object.values(PROTEINS);
export const READY_PROTEIN_LIST = PROTEIN_LIST.filter((item) => Boolean(item.noCook));
export const MICRO_PROTEIN_LIST = PROTEIN_LIST.filter((item) => item.id !== "halloumi" && (Boolean(item.micro) || !item.raw) && !["chicken-breast", "chicken-thigh", "ground-turkey", "ground-beef", "beef-strips", "salmon", "cod", "shrimp", "tempeh"].includes(item.id));
export const VEG_PROTEIN_LIST = PROTEIN_LIST.filter((item) => item.id !== "hard-boiled-eggs" && item.id !== "canned-tuna" && item.id !== "canned-salmon" && item.id !== "eggs");
