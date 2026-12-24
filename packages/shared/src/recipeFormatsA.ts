/** Generated recipe formats, part A: grain bowls, stir-fry, curry, soup, pasta. */
import { BASES, PROTEINS, VEGGIES, SAUCES, TOPPINGS, sp } from "./recipeData";
import {
  baseCookText, clean, finishSteps, ingredientsFor, prepStep, proteinText, saucePhrase, sauceStep, vegPan, vegPot,
  type RecipeFormat, type Selection,
} from "./recipeEngine";

const B = BASES, P = PROTEINS, V = VEGGIES, S = SAUCES, T = TOPPINGS;
const STORE_HOT = "Fridge up to 4 days in sealed containers; freeze up to 2 months.";
const REHEAT_HOT = "Reheat on the stove or in the microwave until steaming hot all the way through (165°F / 74°C), adding a splash of water if it looks dry.";

const grainBowl: RecipeFormat = {
  id: "skillet-grain-bowl", label: "Skillet Grain Bowl", cuisine: "Flexible", mealType: "lunch",
  equipment: ["full_kitchen", "hot_plate"], servings: 4, prepMinutes: 12,
  bases: [B["brown-rice"], B["white-rice"], B.quinoa, B.couscous, B.polenta, B["rice-noodles"]],
  proteins: [P["chicken-breast"], P["chicken-thigh"], P["ground-turkey"], P.tofu, P.chickpeas, P["black-beans"], P.shrimp, P.salmon, P.paneer, P.halloumi, P.seitan],
  veggies: [V.broccoli, V["bell-pepper"], V.spinach, V.kale, V.mushrooms, V.zucchini, V.carrots, V.cabbage, V["cherry-tomatoes"], V["snap-peas"], V["brussels-sprouts"], V.asparagus],
  sauces: [S["garlic-herb"], S["lemon-tahini"], S["peanut-lime"], S.chipotle, S["avocado-lime"], S["ginger-scallion"], S["miso-sesame"], S.pesto, S["harissa-lemon"], S["balsamic-herb"], S["soy-ginger"], S.chimichurri],
  toppings: [T.scallions, T.cilantro, T["sesame-seeds"], T.feta, T.avocado, T.pepitas],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4);
    const steps = [
      prepStep(c, "If you only have one burner, cook the base first and set it aside before you start the pan."),
      { text: `Cook the base: ${baseCookText(c.base, "pot")} Keep it covered and warm while you cook the rest.`, minutes: c.base.cookMinutes },
      sauceStep(c),
      { text: `Cook the ${c.protein.name}: ${proteinText(c.protein, "pan")} Move it to a plate and cover it loosely so it stays juicy.`, minutes: 10 },
      { text: `Cook the ${c.veg.name}: ${vegPan(c.veg)}`, minutes: 8 },
      { text: `Bring it together: Return the cooked ${c.base.short} to the pan (or divide it between bowls) and add the ${c.protein.name} and ${c.veg.name}. Pour over the sauce and toss 1–2 minutes over medium heat until everything is glossy and hot. Scrape up the browned bits from the bottom of the pan; they carry a lot of flavor.`, minutes: 2 },
      ...finishSteps(
        `Divide between 4 bowls, spooning any sauce left in the pan over the top. ${c.topping.finish} Serve hot.`,
        STORE_HOT,
        REHEAT_HOT,
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} ${c.base.title} Bowl with ${c.veg.title} & ${c.topping.title}`,
      description: clean(`A balanced grain bowl with ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "sauce")} that ties everything together. The base stays fluffy while the protein browns and the vegetables keep a little bite.`),
      ingredients, costPerServing, diets, steps, storage: STORE_HOT, reheat: REHEAT_HOT,
      prepMinutes: 12, cookMinutes: Math.max(c.base.cookMinutes + 12, 25), tags: ["bowl", "meal prep"],
    };
  },
};

const stirFry: RecipeFormat = {
  id: "stir-fry", label: "Stir-Fry", cuisine: "East Asian-inspired", mealType: "dinner",
  equipment: ["full_kitchen", "hot_plate"], servings: 4, prepMinutes: 14,
  bases: [B["brown-rice"], B["white-rice"], B["rice-noodles"]],
  proteins: [P["chicken-breast"], P["chicken-thigh"], P.tofu, P.tempeh, P.chickpeas, P.shrimp, P["beef-strips"], P.edamame, P.seitan],
  veggies: [V.broccoli, V["bell-pepper"], V.carrots, V["snap-peas"], V.cabbage, V["bok-choy"], V.mushrooms, V["green-beans"], V.onion, V.asparagus],
  sauces: [S["soy-ginger"], S["peanut-lime"], S["miso-sesame"], S["ginger-scallion"], S["sriracha-lime"]],
  toppings: [T.scallions, T["sesame-seeds"], T.peanuts, T.cilantro, T["lime-wedge"]],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4);
    const steps = [
      prepStep(c, "Stir-frying moves fast, so put everything beside the stove before the pan gets hot."),
      { text: `Cook the base first: ${baseCookText(c.base, "pot")} Toss the drained base with a tiny drop of oil so it does not clump, and set it aside. If you have only one burner, wipe the pan clean before continuing.`, minutes: c.base.cookMinutes },
      sauceStep(c),
      { text: `Cook the ${c.protein.name}: Heat the pan over medium-high heat until a drop of water sizzles. ${proteinText(c.protein, "pan")} Spread it in a single layer first so it browns instead of steaming. Transfer to a plate.`, minutes: 9 },
      { text: `Stir-fry the ${c.veg.name}: ${vegPan(c.veg)} Keep the vegetables moving so they char in spots but stay crisp.`, minutes: 7 },
      { text: `Bring it together: Return the protein and the cooked ${c.base.short} to the pan. Pour the sauce down the side of the hot pan, not over the middle, and toss 1–2 minutes until the sauce clings and everything is piping hot. If it looks dry, add a tablespoon of water.`, minutes: 2 },
      ...finishSteps(
        `Pile the stir-fry into bowls or plates and spoon over any sauce left in the pan. ${c.topping.finish} Serve right away while the vegetables are still crisp-tender.`,
        STORE_HOT,
        REHEAT_HOT,
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title} Stir-Fry over ${c.base.short} with ${c.topping.title}`,
      description: clean(`A fast, glossy stir-fry of ${c.protein.name} and ${c.veg.name} over ${c.base.short}. High heat gives the edges a light char, while the ${c.sauce.name.toLowerCase()} sauce coats every piece without making the vegetables soggy.`),
      ingredients, costPerServing, diets, steps, storage: STORE_HOT, reheat: REHEAT_HOT,
      prepMinutes: 14, cookMinutes: Math.max(c.base.cookMinutes + 12, 22), tags: ["stir-fry", "fast"],
    };
  },
};

const curryPot: RecipeFormat = {
  id: "curry-pot", label: "Curry Pot", cuisine: "Global", mealType: "dinner",
  equipment: ["full_kitchen", "hot_plate"], servings: 4, prepMinutes: 12,
  bases: [B["white-rice"], B["brown-rice"], B.quinoa, B["rice-noodles"]],
  proteins: [P.chickpeas, P["chicken-breast"], P["chicken-thigh"], P.tofu, P.paneer, P.lentils, P.shrimp, P.tempeh],
  veggies: [V.spinach, V.cauliflower, V.broccoli, V["bell-pepper"], V.carrots, V.peas, V["green-beans"], V.eggplant, V["cherry-tomatoes"], V.kale],
  sauces: [S["coconut-curry"], S["spiced-tomato"], S["peanut-lime"], S["miso-sesame"], S["coconut-lime"]],
  toppings: [T.cilantro, T.peanuts, T["lime-wedge"], T.yogurt, T.scallions],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4);
    const steps = [
      prepStep(c, "Cook the base first, keep it warm, and reuse the same pot for the curry."),
      { text: `Cook the base: ${baseCookText(c.base, "pot")} Set it aside in a serving bowl and cover it. Leave the pot on the stove for the curry.`, minutes: c.base.cookMinutes },
      sauceStep(c),
      { text: `Start the curry: Put the pot over medium heat. Pour in the sauce mixture and bring it to a gentle bubble, scraping the bottom of the pot. Add the ${c.protein.name}: ${proteinText(c.protein, "pot")}`, minutes: 8 },
      { text: `Simmer the vegetables: ${vegPot(c.veg)} Keep the heat at a gentle simmer rather than a hard boil so the sauce does not scorch.`, minutes: 8 },
      { text: `Thicken and season: Simmer uncovered another 5–8 minutes, stirring every couple of minutes, until the sauce coats the back of a spoon and the flavors taste rounded. If it gets too thick, stir in water 2 tablespoons at a time.`, minutes: 6 },
      ...finishSteps(
        `Spoon the curry over the cooked ${c.base.short} in bowls or plates, making sure each portion gets plenty of sauce. ${c.topping.finish}`,
        STORE_HOT,
        REHEAT_HOT,
      ),
    ];
    const curryWord = /curry/i.test(c.sauce.style) ? "" : " Curry";
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title}${curryWord} with ${c.base.short} & ${c.topping.title}`,
      description: clean(`A simmered one-pot curry with ${c.protein.name}, ${c.veg.name}, and a fragrant ${c.sauce.name.toLowerCase()} sauce. Simmering gently melds the spices and softens the vegetables without breaking them apart.`),
      ingredients, costPerServing, diets, steps, storage: STORE_HOT, reheat: REHEAT_HOT,
      prepMinutes: 12, cookMinutes: Math.max(c.base.cookMinutes + 18, 32), tags: ["curry", "one pot"],
    };
  },
};

const soupBroth: Record<string, number> = {
  "tomato-broth": 0.75, "coconut-lime": 0.75, "coconut-curry": 1.25, "miso-sesame": 1.75, "lemon-dill": 1.75,
};

const heartySoup: RecipeFormat = {
  id: "hearty-soup", label: "Hearty Soup", cuisine: "Comfort", mealType: "dinner",
  equipment: ["full_kitchen", "hot_plate"], servings: 4, prepMinutes: 12,
  bases: [B["brown-rice"], B["rice-noodles"], B.penne, B.potato, B["white-rice"]],
  proteins: [P.chickpeas, P.lentils, P["chicken-breast"], P["ground-turkey"], P["white-beans"], P["kidney-beans"], P.tofu, P.tempeh],
  veggies: [V.carrots, V.spinach, V.kale, V.cabbage, V.mushrooms, V["green-beans"], V.peas, V["cherry-tomatoes"], V.broccoli],
  sauces: [S["tomato-broth"], S["coconut-lime"], S["lemon-dill"], S["miso-sesame"], S["coconut-curry"]],
  toppings: [T.parsley, T["lemon-wedge"], T.pepitas, T.scallions, T.cilantro],
  build(c: Selection) {
    const extraBroth = soupBroth[c.sauce.id] ?? 1;
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4, {
      extra: [sp("vegetable broth", extraBroth, "cup", "Canned goods", 0.26)],
    });
    const steps = [
      prepStep(c, "Use the biggest pot you have; soup needs room to bubble without boiling over."),
      sauceStep(c, `Add ${extraBroth * 4} cups of vegetable broth (${extraBroth} cup per serving) and stir well. Taste the broth before it goes in the pot; it should already be savory, not watery.`),
      { text: `Start the soup: Pour the broth mixture into the large pot and bring it to a boil over medium-high heat. Add the ${c.base.short} and stir once so nothing sticks to the bottom. Lower the heat to a steady simmer.`, minutes: c.base.cookMinutes },
      { text: `Add the protein: Add the ${c.protein.name}. ${proteinText(c.protein, "pot")}`, minutes: 10 },
      { text: `Add the vegetables: ${vegPot(c.veg)} Return the soup to a gentle bubble and stir in a pinch of salt and pepper.`, minutes: 9 },
      { text: `Simmer until tender: Cook 8–10 minutes more, stirring occasionally, until the base is soft, the vegetables are tender, and the broth tastes full, not flat. If it gets too thick, add hot water a splash at a time.`, minutes: 9 },
      ...finishSteps(
        `Ladle into deep bowls, making sure each bowl gets some of the protein, vegetables, and base. ${c.topping.finish}`,
        "Fridge up to 5 days in sealed containers; freeze up to 3 months. Leave space at the top of jars if freezing.",
        "Reheat gently on the stove or in the microwave until steaming hot (165°F / 74°C). Add a splash of water or broth if it has thickened.",
      ),
    ];
    return {
      name: `Hearty ${c.protein.title} & ${c.veg.title} Soup with ${c.base.short} & ${c.topping.title}`,
      description: clean(`A big, filling pot of soup with ${c.protein.name}, ${c.veg.name}, and ${c.base.short} in ${saucePhrase(c.sauce.name, "broth")}. It is built to make leftovers taste even better the next day.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 5 days; freeze up to 3 months.", reheat: "Reheat until steaming hot (165°F / 74°C); add water if thick.",
      prepMinutes: 12, cookMinutes: Math.max(c.base.cookMinutes + 25, 40), tags: ["soup", "batch", "freezer"],
    };
  },
};

const pastaSkillet: RecipeFormat = {
  id: "pasta-skillet", label: "Pasta Skillet", cuisine: "Italian-inspired", mealType: "dinner",
  equipment: ["full_kitchen", "hot_plate"], servings: 4, prepMinutes: 10,
  bases: [B.penne, B.rotini, B["rice-noodles"], B["egg-noodles"]],
  proteins: [P["chicken-breast"], P["chicken-thigh"], P["ground-turkey"], P["ground-beef"], P.shrimp, P.tofu, P.chickpeas, P["white-beans"], P.paneer, P.salmon],
  veggies: [V.broccoli, V.spinach, V.kale, V["cherry-tomatoes"], V.mushrooms, V.zucchini, V["bell-pepper"], V.peas, V.asparagus, V.cabbage],
  sauces: [S["garlic-herb"], S["tomato-basil"], S["creamy-tomato"], S.pesto, S["harissa-lemon"], S["balsamic-herb"], S["lemon-dill"], S.chipotle],
  toppings: [T.basil, T.feta, T.parsley, T["lemon-wedge"], T.cheddar],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4);
    const steps = [
      prepStep(c, "Start a large pot of generously salted water for the pasta before you chop anything else. If you have only one burner, cook the pasta first and reuse the pot as a skillet."),
      { text: `Cook the pasta: ${baseCookText(c.base, "pasta")} Reserve extra pasta water if the sauce is thick, then keep the pasta warm.`, minutes: c.base.cookMinutes },
      sauceStep(c),
      { text: `Cook the ${c.protein.name}: ${proteinText(c.protein, "pan")} Transfer to a plate, leaving the flavorful browned bits in the pan.`, minutes: 9 },
      { text: `Cook the ${c.veg.name}: ${vegPan(c.veg)} Scrape up the browned bits with a splash of water as the vegetables cook.`, minutes: 8 },
      { text: `Toss everything together: Return the protein and cooked ${c.base.short} to the pan. Pour in the sauce and toss over medium heat 2–3 minutes until every piece is coated and steaming hot. Add reserved pasta water one splash at a time if it looks dry; for cheesy sauces, stir until melted and glossy.`, minutes: 3 },
      ...finishSteps(
        `Twirl or spoon the pasta into warm bowls and scrape the pan sauce over each portion. ${c.topping.finish}`,
        STORE_HOT,
        REHEAT_HOT,
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title} ${c.base.title} Skillet with ${c.topping.title}`,
      description: clean(`A one-pan pasta skillet with ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "sauce")} that clings to every bite. Cooking the sauce with the pasta gives it body without a long simmer.`),
      ingredients, costPerServing, diets, steps, storage: STORE_HOT, reheat: REHEAT_HOT,
      prepMinutes: 10, cookMinutes: Math.max(c.base.cookMinutes + 15, 28), tags: ["pasta", "one pan"],
    };
  },
};

export const FORMATS_A: RecipeFormat[] = [grainBowl, stirFry, curryPot, heartySoup, pastaSkillet];
