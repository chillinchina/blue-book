/** Generated recipe formats, part D: microwave bowls, casseroles, stuffed peppers, hash, mug eggs, dips. */
import { BASES, PROTEINS, VEGGIES, SAUCES, TOPPINGS, sp } from "./recipeData";
import {
  DIP_ADDINS, DIP_VEGGIES, MICRO_READY, clean, finishSteps, ingredientsFor, prepStep, proteinText, saucePhrase, sauceStep,
  vegMicro, vegPan, baseCookText,
  type RecipeFormat, type Selection,
} from "./recipeEngine";

const B = BASES, P = PROTEINS, V = VEGGIES, S = SAUCES, T = TOPPINGS;
const STORE_HOT = "Fridge up to 4 days in sealed containers; freeze up to 2 months.";
const REHEAT_HOT = "Reheat until steaming hot all the way through (165°F / 74°C), adding a splash of water if it looks dry.";

const microwaveRiceBowl: RecipeFormat = {
  id: "microwave-rice-bowl", label: "Microwave Rice Bowl", cuisine: "Dorm-friendly", mealType: "lunch",
  equipment: ["microwave"], servings: 1, prepMinutes: 6,
  bases: [B["rice-pouch"], B["cooked-rice"]],
  proteins: MICRO_READY,
  veggies: [V.broccoli, V["bell-pepper"], V.spinach, V.kale, V.carrots, V["snap-peas"], V.cabbage, V["cherry-tomatoes"], V.corn, V.peas, V.mushrooms, V["green-beans"]],
  sauces: [S["miso-sesame"], S["soy-ginger"], S["peanut-lime"], S["salsa-verde"], S["garlic-herb"], S.chipotle, S["avocado-lime"], S["lemon-tahini"], S["harissa-lemon"]],
  toppings: [T.scallions, T["sesame-seeds"], T.cilantro, T.cheddar, T["lime-wedge"]],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 1, { addOil: false });
    const baseStep = c.base.id === "cooked-rice"
      ? "Sprinkle the cooked rice with 1 teaspoon of water, cover loosely with a microwave-safe lid or paper towel, and microwave 60–90 seconds until steaming hot."
      : baseCookText(c.base, "micro");
    const steps = [
      prepStep(c, "Use a deep microwave-safe bowl at least twice the size of the food so it does not boil over. Keep a lid or paper towel nearby to cover it."),
      { text: `Heat the base: ${baseStep}`, minutes: 2 },
      sauceStep(c),
      { text: `Warm the ${c.protein.name}: ${proteinText(c.protein, "micro")} If it is not steaming hot yet, microwave 30–60 seconds more, then keep it covered.`, minutes: 2 },
      { text: `Steam the ${c.veg.name}: ${vegMicro(c.veg)} If your bowl is large enough, steam the vegetables right on top of the rice; otherwise use a second microwave-safe bowl and add them after.`, minutes: 4 },
      { text: "Combine and toss: Add the vegetables and protein to the rice if they are in separate bowls. Pour the sauce over the top and microwave 20–30 seconds if the sauce needs warming. Toss well, scraping the sides, and let stand 1 minute so the flavors settle.", minutes: 1 },
      ...finishSteps(
        `Top with the ${c.topping.title.toLowerCase()} and eat straight from the bowl while hot. ${c.topping.finish}`,
        "Cool within 2 hours, then refrigerate up to 3 days in a sealed container. Do not freeze.",
        "Sprinkle with 1 tablespoon of water, cover, and microwave 90 seconds to 2 minutes, stirring halfway, until steaming hot (165°F / 74°C). Reheat only once.",
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title} Microwave Rice Bowl with ${c.topping.title}`,
      description: clean(`A hot rice bowl made with ${c.base.title.toLowerCase()}, ${c.protein.name}, steamed ${c.veg.name}, and ${saucePhrase(c.sauce.name, "sauce")}. One bowl, no stove, and everything is steaming before the microwave beeps.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 3 days; do not freeze.", reheat: "Microwave 90 seconds to 2 minutes until steaming hot (165°F / 74°C).",
      prepMinutes: 6, cookMinutes: 8, tags: ["microwave", "fast", "dorm"],
    };
  },
};

const herbToppings = new Set(["parsley", "basil", "cilantro"]);

function proteinSafeStep(c: Selection): string {
  if (c.protein.raw) {
    return `Cook the ${c.protein.name}: Put a skillet over medium-high heat. Add the ${c.protein.name} and cook 6–8 minutes, breaking up ground meat or turning pieces, until browned and cooked through. Check with a thermometer: poultry 165°F (74°C), ground meat 160°F (71°C), fish 145°F (63°C). Transfer to a plate.`;
  }
  return `Cook the ${c.protein.name}: ${proteinText(c.protein, "pan")} Transfer to a plate.`;
}

const bakedCasserole: RecipeFormat = {
  id: "baked-casserole", label: "Baked Casserole", cuisine: "Comfort", mealType: "dinner",
  equipment: ["full_kitchen"], servings: 4, prepMinutes: 15,
  bases: [B.penne, B.rotini, B["brown-rice"], B["white-rice"], B["egg-noodles"]],
  proteins: [P["chicken-breast"], P["chicken-thigh"], P["ground-turkey"], P["ground-beef"], P.chickpeas, P.tofu, P["white-beans"], P.paneer, P.lentils],
  veggies: [V.broccoli, V.spinach, V.kale, V.mushrooms, V["bell-pepper"], V.zucchini, V.cauliflower, V["cherry-tomatoes"], V.peas, V["green-beans"]],
  sauces: [S["tomato-basil"], S["creamy-tomato"], S.pesto, S.chipotle, S["coconut-curry"], S["garlic-herb"], S["harissa-lemon"]],
  toppings: [T.cheddar, T.feta, T.parsley, T.basil],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4, {
      extra: [sp("vegetable broth", 0.4, "cup", "Canned goods", 0.15)],
    });
    const herb = herbToppings.has(c.topping.id);
    const steps = [
      prepStep(c, "Heat the oven to 375°F (190°C). Lightly oil a 9×13-inch baking dish or two smaller dishes."),
      { text: `Cook the base: ${baseCookText(c.base, "pasta")} Undercook pasta by 1–2 minutes so it does not turn mushy in the oven. Drain and set aside.`, minutes: c.base.cookMinutes },
      sauceStep(c),
      { text: proteinSafeStep(c), minutes: 9 },
      { text: `Cook the ${c.veg.name}: ${vegPan(c.veg)} Cook until crisp-tender; it will finish in the oven. Scrape into the baking dish with the cooked base and protein.`, minutes: 8 },
      { text: "Mix the filling: Pour the sauce and broth into the baking dish. Add half the topping if it is cheese, then stir everything gently until evenly coated. Taste and add salt and pepper; the mixture should be well seasoned and a little saucy.", minutes: 4 },
      { text: `Bake: Spread the mixture evenly. ${herb ? `Bake plain, then add the ${c.topping.title.toLowerCase()} after baking so it stays bright.` : `Scatter the ${c.topping.title.toLowerCase()} evenly over the top.`} Bake 25–30 minutes until the edges bubble and the center is piping hot (165°F / 74°C). If the top browns too fast, cover loosely with foil.`, minutes: 28 },
      { text: "Taste and adjust: Taste a small spoonful from the edge of the dish. Add salt and pepper if the sauce tastes flat, a splash of broth if it looks dry, or a squeeze of lemon if it needs brightness. Stir gently and return to the oven for 2 minutes if you added liquid." },
      { text: `Rest and serve: Rest 5–10 minutes so the filling sets and is easier to scoop. ${c.topping.finish} Scoop into warm bowls and serve.` },
      { text: `Cool and store: Let leftovers cool uncovered 20–30 minutes, then refrigerate in shallow airtight containers within 2 hours. Fridge up to 4 days; freeze up to 2 months. Reheat covered at 350°F for 15–20 minutes or microwave 2–3 minutes until steaming hot (165°F / 74°C).`, minutes: 2 },
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title} ${c.base.title} Casserole with ${c.topping.title}`,
      description: clean(`A bubbling oven casserole of ${c.base.short}, ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "sauce")}. Cooking the base and protein first means the bake only has to meld the flavors and crisp the top.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 4 days; freeze up to 2 months.", reheat: "Oven 350°F covered 15–20 minutes or microwave 2–3 minutes until 165°F.",
      prepMinutes: 15, cookMinutes: Math.max(c.base.cookMinutes + 40, 55), tags: ["casserole", "batch", "comfort"],
    };
  },
};

const stuffedPeppers: RecipeFormat = {
  id: "stuffed-peppers", label: "Stuffed Peppers", cuisine: "Comfort", mealType: "dinner",
  equipment: ["full_kitchen"], servings: 4, prepMinutes: 18,
  bases: [B["brown-rice"], B["white-rice"], B.quinoa, B.couscous],
  proteins: [P["ground-turkey"], P["ground-beef"], P.chickpeas, P["black-beans"], P.tofu, P.lentils, P["white-beans"], P.paneer],
  veggies: [V.spinach, V.kale, V.mushrooms, V["cherry-tomatoes"], V.corn, V.zucchini, V.onion, V.peas, V.carrots],
  sauces: [S["tomato-basil"], S.chipotle, S["salsa-verde"], S["creamy-tomato"], S["harissa-lemon"], S["spiced-tomato"]],
  toppings: [T.cheddar, T.feta, T.cilantro, T.avocado],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4, {
      extra: [sp("bell peppers", 1, "each", "Produce", 0.85), sp("vegetable broth", 0.25, "cup", "Canned goods", 0.10)],
    });
    const fresh = c.topping.id === "cilantro" || c.topping.id === "avocado";
    const cheese = !fresh;
    const steps = [
      prepStep(c, "Heat the oven to 375°F (190°C). Cut the tops off 4 bell peppers and scoop out the seeds and white ribs. Chop the pepper tops and add them to the vegetable mix-in. Trim a thin slice from the bottom of each pepper so it stands upright."),
      { text: `Cook the base: ${baseCookText(c.base, "pot")} Set it aside. If using couscous, fluff it with a fork.`, minutes: c.base.cookMinutes },
      sauceStep(c),
      { text: proteinSafeStep(c), minutes: 9 },
      { text: `Cook the vegetables: ${vegPan(c.veg)} Add the chopped pepper tops for the last 2 minutes.`, minutes: 8 },
      { text: "Mix the filling: In a large bowl, combine the cooked base, protein, vegetables, sauce, broth, and half the topping if it is cheese. Stir until evenly mixed, then taste and add salt and pepper.", minutes: 4 },
      { text: "Stuff the peppers: Stand the peppers in a baking dish. Pack the filling into each pepper, mounding it slightly. Pour ¼ cup of water into the bottom of the dish and cover tightly with foil.", minutes: 5 },
      { text: `Bake: Bake 30–35 minutes until the peppers are tender and the filling reaches 165°F (74°C). Remove the foil; ${fresh ? "bake 5 minutes more to set the top, then add the " + c.topping.title.toLowerCase() + " after baking." : `add the remaining ${c.topping.title.toLowerCase()} and bake 5–8 minutes more until golden.`}`, minutes: 38 },
      { text: `Rest, taste, and serve: Rest 5 minutes so the filling settles. Taste the filling and adjust salt, pepper, or a squeeze of lemon if it needs a lift. ${c.topping.finish} Serve each pepper with spoonfuls of the pan juices.`, minutes: 5 },
      { text: "Cool and store: Let leftovers cool uncovered 20–30 minutes, then refrigerate within 2 hours. Fridge up to 4 days; freeze up to 2 months. Reheat covered at 350°F for 15–20 minutes or microwave 2–3 minutes until steaming hot (165°F / 74°C)." },
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.base.title} Stuffed Peppers with ${c.veg.title} & ${c.topping.title}`,
      description: clean(`Tender bell peppers packed with ${c.base.short}, ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "sauce")}. Baking them covered first steams the peppers soft, then a few minutes uncovered browns the top.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 4 days; freeze up to 2 months.", reheat: "Oven 350°F covered 15–20 minutes or microwave 2–3 minutes until 165°F.",
      prepMinutes: 18, cookMinutes: Math.max(c.base.cookMinutes + 45, 58), tags: ["stuffed peppers", "batch", "comfort"],
    };
  },
};

const breakfastHash: RecipeFormat = {
  id: "breakfast-hash", label: "Breakfast Hash", cuisine: "Diner-style", mealType: "breakfast",
  equipment: ["full_kitchen", "hot_plate"], servings: 4, prepMinutes: 12,
  bases: [B.potato, B["sweet-potato"]],
  proteins: [P.chickpeas, P["black-beans"], P["white-beans"], P.lentils, P.tofu, P.tempeh, P.paneer, P.halloumi],
  veggies: [V["bell-pepper"], V.onion, V.spinach, V.kale, V.mushrooms, V.zucchini, V["cherry-tomatoes"], V.broccoli, V["brussels-sprouts"], V.cabbage],
  sauces: [S.chipotle, S["salsa-verde"], S["garlic-herb"], S["harissa-lemon"], S.pesto, S["avocado-lime"], S["balsamic-herb"]],
  toppings: [T.scallions, T.cheddar, T.avocado, T.jalapenos, T.yogurt],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4);
    const steps = [
      { text: clean(`Prep the hash: Scrub the potatoes (no need to peel), cut them into ½-inch cubes, and soak them in cold water for 5 minutes. Drain and dry them very well so they brown instead of steaming. ${c.veg.prep}. ${c.protein.prep}. Measure the sauce ingredients into a small bowl. Heat a large heavy skillet over medium heat with the oil.`), minutes: 12 },
      { text: "Crisp the potatoes: Add the potatoes to the hot pan in a single layer and season with salt and pepper. Cover and cook 8 minutes without stirring, then uncover and cook 5–8 minutes more, turning every few minutes, until golden and crisp outside and tender inside. Transfer to a plate.", minutes: 15 },
      sauceStep(c),
      { text: `Cook the ${c.protein.name}: ${proteinText(c.protein, "pan")} Move it to the plate with the potatoes.`, minutes: 8 },
      { text: `Cook the ${c.veg.name}: ${vegPan(c.veg)} Add a teaspoon of oil if the pan looks dry.`, minutes: 8 },
      { text: "Bring it together: Return the potatoes and protein to the pan. Pour the sauce over the top and toss 2–3 minutes over medium heat, scraping up the browned bits, until everything is hot and glazed. Add a splash of water if it looks dry.", minutes: 3 },
      ...finishSteps(
        `Divide between warm plates and top with the ${c.topping.title.toLowerCase()}. ${c.topping.finish} A fried egg or hot sauce is a good addition if you have it.`,
        STORE_HOT,
        "Reheat in a hot skillet 4–5 minutes until crisp again, or microwave 2–3 minutes until steaming hot (165°F / 74°C).",
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title} Breakfast Hash with ${c.base.title} & ${c.topping.title}`,
      description: clean(`A crisp, savory skillet of ${c.base.short}, ${c.veg.name}, and ${c.protein.name} glazed with ${saucePhrase(c.sauce.name, "sauce")}. Drying the potatoes well is the secret to golden edges instead of a soggy hash.`),
      ingredients, costPerServing, diets, steps, storage: STORE_HOT, reheat: "Skillet 4–5 minutes or microwave 2–3 minutes until 165°F.",
      prepMinutes: 12, cookMinutes: 40, tags: ["breakfast", "skillet", "batch"],
    };
  },
};

const microwaveEggMug: RecipeFormat = {
  id: "microwave-egg-mug", label: "Microwave Egg Mug", cuisine: "Dorm-friendly", mealType: "breakfast",
  equipment: ["microwave"], servings: 1, prepMinutes: 6,
  bases: [B["eggbase-eggs"], B["eggbase-whites"], B["eggbase-cottage"]],
  proteins: MICRO_READY.filter((item) => ["paneer", "tofu", "seitan", "chickpeas", "black-beans", "white-beans"].includes(item.id)),
  veggies: [V.spinach, V["bell-pepper"], V.mushrooms, V["cherry-tomatoes"], V.zucchini, V.broccoli, V.kale, V.onion, V.peas, V.corn],
  sauces: [S["salsa-verde"], S.chipotle, S.pesto, S["garlic-herb"], S["harissa-lemon"], S["sriracha-lime"], S["avocado-lime"]],
  toppings: [T.cheddar, T.scallions, T.avocado, T.feta, T.cilantro],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 1, {
      addOil: false, extra: [sp("olive oil or nonstick spray", 0.5, "tsp", "Oils", 0.02)],
    });
    const steps = [
      prepStep(c, "Use a large microwave-safe mug or bowl and grease it well with the oil or spray so the egg releases. A bowl gives more room than a mug."),
      sauceStep(c),
      { text: `Pre-cook the vegetables and protein: Put the ${c.veg.name} and ${c.protein.name} in the mug with 1 tablespoon of water. Cover loosely and microwave 60–90 seconds, stirring halfway, until the vegetables are hot and slightly tender and the protein is warm. Carefully drain any extra water.`, minutes: 2 },
      { text: "Add the eggs: Give the egg mixture one more quick whisk, then pour it over the hot vegetables and protein. Stir with a fork, scraping the sides so nothing sticks.", minutes: 1 },
      { text: "Microwave gently: Microwave on high 30 seconds, stop, and stir with a fork. Microwave 20–30 seconds more, then continue in 15-second bursts, stirring between each, until the eggs are just set with no runny liquid left. Do not overcook or they turn rubbery; the center should reach 160°F (71°C).", minutes: 2 },
      { text: "Rest and loosen: Let the mug stand 1 minute; it will be very hot. Run a fork around the edge and fluff the eggs.", minutes: 1 },
      ...finishSteps(
        `Spoon the sauce over the top and add the ${c.topping.title.toLowerCase()}. ${c.topping.finish} Eat straight from the mug while hot.`,
        "Cool within 2 hours, then refrigerate up to 2 days. Best fresh; do not refreeze.",
        "Microwave 30–45 seconds until steaming hot (165°F / 74°C). Reheat only once.",
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.base.title} Mug with ${c.veg.title}, ${c.protein.title} & ${c.topping.title}`,
      description: clean(`A fluffy microwave egg mug with ${c.veg.name}, ${c.protein.name}, and ${saucePhrase(c.sauce.name, "sauce")}. Pre-cooking the vegetables and protein first means the eggs set evenly in short bursts without turning rubbery.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 2 days; best fresh.", reheat: "Microwave 30–45 seconds until 165°F; reheat only once.",
      prepMinutes: 6, cookMinutes: 6, tags: ["microwave", "breakfast", "fast"],
    };
  },
};

const dipDippers: RecipeFormat = {
  id: "dip-dippers", label: "Dip & Dippers", cuisine: "Snack", mealType: "snack",
  equipment: ["no_cook", "mini_fridge"], servings: 4, prepMinutes: 12,
  bases: [B["dip-chickpeas"], B["dip-white-beans"], B["dip-black-beans"], B["dip-avocado"], B["dip-yogurt"]],
  proteins: DIP_ADDINS,
  veggies: DIP_VEGGIES,
  sauces: [S["garlic-herb"], S["lemon-tahini"], S.chipotle, S["avocado-lime"], S["harissa-lemon"], S.chimichurri, S["lemon-dill"], S["miso-sesame"]],
  toppings: [T["tortilla-chips"], T["carrot-sticks"], T["cucumber-slices"], T["pepper-strips"], T["pita-chips"]],
  build(c: Selection) {
    const beanBase = c.base.id !== "dip-avocado" && c.base.id !== "dip-yogurt";
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4, {
      addOil: false,
      extra: beanBase ? [sp("olive oil", 0.3, "tbsp", "Oils", 0.05)] : [],
    });
    const steps = [
      prepStep(c, "Use a medium bowl and a fork or potato masher; a blender or food processor makes the dip smoother if you have one."),
      sauceStep(c),
      { text: `Mash the base: Add the ${c.base.items[0].name} to the bowl and mash or whisk until mostly smooth, leaving a few small pieces for texture.${beanBase ? " Drizzle in the olive oil while mashing so the dip turns silky." : ""}`, minutes: 4 },
      { text: `Mix in the protein and vegetables: Add the ${c.protein.name} and the chopped ${c.veg.name}. ${proteinText(c.protein, "nocook")} Stir until evenly combined, then pour in the sauce and mix well. If the dip is stiff, stir in water 1 tablespoon at a time until it scoops easily.`, minutes: 4 },
      { text: "Season boldly: Taste and add salt, pepper, or a squeeze of lemon or lime if it needs brightness. Season a little more strongly than seems right; flavors mellow in the fridge.", minutes: 2 },
      { text: "Chill: Cover and refrigerate 15–20 minutes so the flavors settle and the dip thickens. This rest is optional if you are in a hurry.", minutes: 15 },
      ...finishSteps(
        `Give the dip a final stir, scrape it into a serving bowl, and arrange the ${c.topping.title.toLowerCase()} around it. ${c.topping.finish}`,
        "Fridge up to 3 days in a sealed container; press plastic wrap onto the surface of avocado dips to slow browning. Do not freeze.",
        "Eat cold. Stir well and add a squeeze of lemon or a spoon of water if it thickens.",
        { hot: false, tasteText: "Taste and adjust: Taste once more after chilling. Add salt, pepper, or a squeeze of lemon or lime if the flavors need a lift." },
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} ${c.base.title} with ${c.veg.title} & ${c.topping.title}`,
      description: clean(`A creamy no-cook ${c.base.title.toLowerCase()} with ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "sauce")}, served with ${c.topping.title.toLowerCase()} for scooping. Chilling briefly lets the flavors settle and thickens the texture.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 3 days; do not freeze.", reheat: "Eat cold.",
      prepMinutes: 12, cookMinutes: 0, tags: ["no-cook", "snack", "dip"],
    };
  },
};

export const FORMATS_D: RecipeFormat[] = [microwaveRiceBowl, bakedCasserole, stuffedPeppers, breakfastHash, microwaveEggMug, dipDippers];

