/** Generated recipe formats, part B: tacos, loaded potatoes, sheet pan, egg skillet, fried rice. */
import { BASES, PROTEINS, VEGGIES, SAUCES, TOPPINGS, sp } from "./recipeData";
import {
  baseCookText, clean, finishSteps, ingredientsFor, prepStep, proteinText, saucePhrase, sauceStep, vegPan, vegOven,
  type RecipeFormat, type Selection,
} from "./recipeEngine";

const B = BASES, P = PROTEINS, V = VEGGIES, S = SAUCES, T = TOPPINGS;
const STORE_HOT = "Fridge up to 4 days in sealed containers; freeze up to 2 months.";
const REHEAT_HOT = "Reheat on the stove or in the microwave until steaming hot all the way through (165°F / 74°C), adding a splash of water if it looks dry.";

const tacos: RecipeFormat = {
  id: "tacos", label: "Tacos", cuisine: "Mexican-inspired", mealType: "dinner",
  equipment: ["full_kitchen", "hot_plate"], servings: 4, prepMinutes: 12,
  bases: [B["corn-tortillas"], B["flour-tortillas"]],
  proteins: [P["chicken-breast"], P["chicken-thigh"], P["ground-beef"], P["ground-turkey"], P.shrimp, P["black-beans"], P.chickpeas, P.tofu, P.paneer, P.salmon],
  veggies: [V.cabbage, V["cherry-tomatoes"], V["bell-pepper"], V.onion, V.corn, V.carrots, V.zucchini, V.mushrooms, V.kale],
  sauces: [S["salsa-verde"], S.chipotle, S["avocado-lime"], S["sriracha-lime"], S.chimichurri],
  toppings: [T.cilantro, T.feta, T.avocado, T.jalapenos, T["lime-wedge"]],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4);
    const steps = [
      prepStep(c, "Keep the tortillas wrapped in a clean towel so they stay soft while you cook the filling."),
      sauceStep(c),
      { text: `Cook the ${c.protein.name}: ${proteinText(c.protein, "pan")} Move it to a bowl and cover it loosely with foil or a plate.`, minutes: 10 },
      { text: `Cook the ${c.veg.name}: ${vegPan(c.veg)} Add the cooked vegetables to the bowl with the protein and toss together.`, minutes: 8 },
      { text: `Warm the tortillas: Wipe the pan clean and set it over medium heat. ${baseCookText(c.base, "pan")} Keep them wrapped until you fill them.`, minutes: 4 },
      { text: `Build the tacos: Lay a warm tortilla in your hand or on a plate. Spoon a small scoop of the filling down the center; do not overfill or it will fall apart. Repeat with the rest, then drizzle with the sauce and add the ${c.topping.title.toLowerCase()}.`, minutes: 3 },
      ...finishSteps(
        `Put 2–3 tacos on each plate, pass the remaining sauce at the table, and serve right away while the tortillas are warm. ${c.topping.finish}`,
        "Keep the filling and tortillas in separate containers. Fridge filling up to 4 days; tortillas up to 1 week at room temperature.",
        "Reheat the filling in a skillet or microwave until steaming hot (165°F / 74°C). Warm fresh tortillas in a dry skillet until pliable.",
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title} Tacos with ${c.topping.title}`,
      description: clean(`Soft, warm tortillas filled with ${c.protein.name} and ${c.veg.name}, finished with a bright ${c.sauce.name.toLowerCase()} sauce. Cooking the filling in one pan keeps the work small and the flavor big.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 4 days in sealed containers.", reheat: "Reheat filling until steaming hot (165°F / 74°C); warm tortillas fresh.",
      prepMinutes: 12, cookMinutes: 28, tags: ["tacos", "hands-on"],
    };
  },
};

const loadedPotato: RecipeFormat = {
  id: "loaded-potato", label: "Loaded Potato", cuisine: "Comfort", mealType: "dinner",
  equipment: ["full_kitchen"], servings: 4, prepMinutes: 10,
  bases: [B.potato, B["sweet-potato"]],
  proteins: [P["black-beans"], P.chickpeas, P["white-beans"], P["chicken-breast"], P["ground-turkey"], P.tofu, P.paneer, P.lentils],
  veggies: [V.broccoli, V.spinach, V.kale, V.mushrooms, V["cherry-tomatoes"], V.corn, V.peas, V["bell-pepper"], V["green-beans"]],
  sauces: [S["garlic-herb"], S.chipotle, S["avocado-lime"], S["salsa-verde"], S["tomato-basil"], S["miso-sesame"], S["lemon-tahini"], S["balsamic-herb"]],
  toppings: [T.scallions, T.cheddar, T["sour-cream"], T.jalapenos, T["crispy-chickpeas"]],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4);
    const steps = [
      prepStep(c, "Heat the oven to 425°F (220°C) with a rack in the middle. Scrub the potatoes and prick them all over with a fork so steam can escape."),
      { text: `Bake the potatoes: ${baseCookText(c.base, "oven")} While they bake, prepare the filling so everything is ready when they come out.`, minutes: c.base.cookMinutes },
      sauceStep(c),
      { text: `Cook the ${c.protein.name}: ${proteinText(c.protein, "pan")} Keep it warm over low heat while the potatoes finish.`, minutes: 9 },
      { text: `Cook the ${c.veg.name}: ${vegPan(c.veg)} Season with a pinch of salt and set aside. If the potatoes are still firm, rewarm the filling for a minute before serving.`, minutes: 8 },
      { text: `Split and load: Use a clean towel to hold each hot potato. Score it lengthwise with a knife and push the ends inward to open a wide pocket. Fluff the inside with a fork and season with salt and pepper. Spoon in the protein, then the vegetables, drizzle over the sauce, and add the ${c.topping.title.toLowerCase()}.`, minutes: 4 },
      ...finishSteps(
        `Serve each potato on its own plate or bowl with any extra sauce on the side. ${c.topping.finish}`,
        "Fridge up to 4 days in sealed containers. Store fillings and potatoes separately if you can; freeze up to 2 months.",
        "Reheat the potato in the oven at 375°F for 12–15 minutes or microwave 2–3 minutes until steaming hot (165°F / 74°C). Add fresh toppings after reheating.",
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} Loaded ${c.base.title} with ${c.veg.title} & ${c.topping.title}`,
      description: clean(`Crisp-skinned ${c.base.short} split open and piled with ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "sauce")}. The oven gives the skin a salty crunch while the inside turns fluffy and soft.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 4 days; freeze up to 2 months.", reheat: "Oven 375°F 12–15 minutes or microwave 2–3 minutes until 165°F.",
      prepMinutes: 10, cookMinutes: 65, tags: ["baked potato", "comfort"],
    };
  },
};

const sheetPan: RecipeFormat = {
  id: "sheet-pan", label: "Sheet-Pan Dinner", cuisine: "Roasted", mealType: "dinner",
  equipment: ["full_kitchen"], servings: 4, prepMinutes: 15,
  bases: [B.potato, B["sweet-potato"]],
  proteins: [P["chicken-breast"], P["chicken-thigh"], P.salmon, P.cod, P.shrimp, P.tofu, P.chickpeas, P.halloumi, P.paneer, P.seitan, P.tempeh],
  veggies: [V.broccoli, V.cauliflower, V["bell-pepper"], V.zucchini, V.carrots, V["green-beans"], V["brussels-sprouts"], V["butternut-squash"], V.onion, V["cherry-tomatoes"], V.asparagus],
  sauces: [S["garlic-herb"], S.pesto, S["harissa-lemon"], S["balsamic-herb"], S["honey-mustard"], S["maple-dijon"], S["lemon-dill"], S.chimichurri],
  toppings: [T.feta, T.parsley, T["lemon-wedge"], T.pepitas],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4, {
      extra: [sp("olive oil", 0.35, "tbsp", "Oils", 0.05)],
    });
    const steps = [
      prepStep(c, "Heat the oven to 425°F (220°C) and put a large rimmed sheet pan inside to get hot. Keep raw meat and fish away from the vegetables on their boards; they will share the hot pan."),
      sauceStep(c),
      { text: `Season the base and vegetables: Carefully pull the hot sheet pan out of the oven. Cut the potatoes into ¾-inch cubes (no need to peel) and spread them on the pan with the ${c.veg.name}. Drizzle with the oil, sprinkle with salt and pepper, and toss with half the sauce. Spread everything in a single layer with a little space between pieces so it roasts instead of steaming.`, minutes: 8 },
      { text: "Start roasting: Roast the potatoes and vegetables 15 minutes without opening the oven, so they begin to brown and soften.", minutes: 15 },
      { text: `Add the protein and finish roasting: Pull the pan out and turn the vegetables with a spatula. Add the ${c.protein.name}: ${proteinText(c.protein, "oven")} Return the pan to the oven until the protein is cooked through and the potatoes are golden and fork-tender. If the protein is done first, move it to a plate and cover it, then give the vegetables 5–8 more minutes if needed.`, minutes: 16 },
      { text: "Finish on the pan: Drizzle the remaining sauce over the hot pan and scrape up the browned bits with a spatula so the vegetables pick up all the flavor. Squeeze over a lemon or lime wedge if you have one.", minutes: 2 },
      ...finishSteps(
        `Divide the roasted potatoes, vegetables, and protein between warm plates, spooning the pan juices over the top. ${c.topping.finish}`,
        STORE_HOT,
        "Reheat on a sheet pan at 400°F for 8–10 minutes, or microwave 2–3 minutes until steaming hot (165°F / 74°C).",
      ),
    ];
    return {
      name: `${c.sauce.style} Sheet-Pan ${c.protein.title}, ${c.base.title} & ${c.veg.title} with ${c.topping.title}`,
      description: clean(`One hot sheet pan does almost all the work: crisp-edged ${c.base.short}, caramelized ${c.veg.name}, and ${c.protein.name} roasted with ${saucePhrase(c.sauce.name, "glaze")}. Spread the pieces out for browning, not crowding.`),
      ingredients, costPerServing, diets, steps, storage: STORE_HOT, reheat: "Reheat at 400°F 8–10 minutes or microwave 2–3 minutes until 165°F.",
      prepMinutes: 15, cookMinutes: 35, tags: ["sheet pan", "one pan"],
    };
  },
};

const eggSkillet: RecipeFormat = {
  id: "egg-skillet", label: "Egg Skillet", cuisine: "Breakfast", mealType: "breakfast",
  equipment: ["full_kitchen", "hot_plate"], servings: 3, prepMinutes: 8,
  bases: [B["eggbase-eggs"], B["eggbase-whites"], B["eggbase-cottage"]],
  proteins: [P.chickpeas, P["black-beans"], P["white-beans"], P.lentils, P.paneer, P.halloumi, P.edamame, P["canned-salmon"]],
  veggies: [V.spinach, V.kale, V["bell-pepper"], V.mushrooms, V["cherry-tomatoes"], V.zucchini, V.broccoli, V.onion, V.asparagus, V.peas, V["bok-choy"]],
  sauces: [S["garlic-herb"], S.chipotle, S.pesto, S["harissa-lemon"], S["salsa-verde"], S["balsamic-herb"], S.chimichurri, S["lemon-dill"]],
  toppings: [T.scallions, T.feta, T.avocado, T.cheddar, T.parsley],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 3);
    const steps = [
      prepStep(c, "Put a nonstick or well-seasoned skillet over medium heat and add the oil. Crack the eggs into a bowl and beat them well before the pan gets hot."),
      sauceStep(c),
      { text: `Cook the ${c.protein.name} first: ${proteinText(c.protein, "pan")} Transfer it to a plate and keep it warm; you will stir it back in at the end.`, minutes: 7 },
      { text: `Cook the ${c.veg.name}: ${vegPan(c.veg)} Spread the vegetables in an even layer in the pan and lower the heat to medium-low.`, minutes: 7 },
      { text: `Add the eggs: Scatter the warm ${c.protein.name} over the vegetables, then give the egg mixture one more quick whisk and pour it evenly over the top. Let it set 30 seconds, then push the set edges toward the center with a spatula. Cook 4–6 minutes until the center is set and no runny egg whites remain (160°F / 71°C). For a firm frittata top, cover the pan for the last 2 minutes; for a soft scramble, stir gently in large curds.`, minutes: 6 },
      { text: "Warm the sauce: Turn off the heat. Spoon the sauce over the eggs, cover, and let it warm through for 1 minute so the flavors meld without breaking the eggs.", minutes: 1 },
      ...finishSteps(
        `Slide the skillet onto a board and cut it into wedges, or scoop the scramble onto plates. ${c.topping.finish} Serve hot with the sauce spooned over each portion.`,
        "Fridge up to 3 days in a sealed container. Do not freeze cooked eggs.",
        "Reheat gently in a covered skillet over low heat or microwave 45–60 seconds until steaming hot; do not overcook or the eggs turn rubbery.",
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.base.title} Skillet with ${c.veg.title}, ${c.protein.title} & ${c.topping.title}`,
      description: clean(`A tender, savory egg skillet with ${c.veg.name}, ${c.protein.name}, and ${saucePhrase(c.sauce.name, "sauce")}. The eggs are cooked gently over medium-low heat so they stay soft while the vegetables and protein get golden.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 3 days; do not freeze.", reheat: "Reheat gently until steaming hot; do not overcook.",
      prepMinutes: 8, cookMinutes: 22, tags: ["eggs", "breakfast"],
    };
  },
};

const friedRice: RecipeFormat = {
  id: "fried-rice", label: "Fried Rice", cuisine: "East Asian-inspired", mealType: "dinner",
  equipment: ["full_kitchen", "hot_plate"], servings: 4, prepMinutes: 12,
  bases: [B["cooked-rice"]],
  proteins: [P.eggs, P["chicken-breast"], P["chicken-thigh"], P.shrimp, P.tofu, P.tempeh, P.chickpeas, P.edamame, P.seitan],
  veggies: [V.peas, V.carrots, V.corn, V.broccoli, V.cabbage, V["bell-pepper"], V["snap-peas"], V["bok-choy"], V.mushrooms, V["green-beans"], V.onion],
  sauces: [S["soy-ginger"], S["miso-sesame"], S["peanut-lime"], S["sriracha-lime"], S["ginger-scallion"]],
  toppings: [T.scallions, T["sesame-seeds"], T.peanuts, T.cilantro, T["lime-wedge"]],
  build(c: Selection) {
    const proteinScale = c.protein.id === "eggs" ? 0.5 : 1;
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4, { proteinQtyScale: proteinScale });
    const steps = [
      prepStep(c, "Fried rice cooks in minutes, so keep every ingredient beside the stove before you turn on the heat."),
      sauceStep(c),
      { text: `Cook the ${c.protein.name}: ${proteinText(c.protein, "pan")} Break any large pieces into bites and transfer to a plate. Leave the pan over medium-high heat.`, minutes: 9 },
      { text: `Cook the ${c.veg.name}: ${vegPan(c.veg)} Push the vegetables to one side of the pan.`, minutes: 7 },
      { text: "Add the rice: Add the cold rice and 1 tablespoon of water. Break up any clumps with a spatula and toss with the vegetables 3–4 minutes until every grain is hot and coated in oil. Press the rice flat against the pan for 30 seconds at a time to get a few crisp golden spots, then toss again.", minutes: 4 },
      { text: `Return the ${c.protein.name} to the pan. Pour the sauce around the edge of the pan, not over the middle, and toss 1–2 minutes until everything is evenly coated and steaming hot.`, minutes: 2 },
      ...finishSteps(
        `Spoon the fried rice into bowls and top with the ${c.topping.title.toLowerCase()}. ${c.topping.finish}`,
        "Cool within 2 hours, then refrigerate up to 3 days in a sealed container. Do not freeze.",
        "Reheat in a hot skillet 3–4 minutes or microwave 2–3 minutes with a splash of water until steaming hot (165°F / 74°C).",
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title} Fried Rice with ${c.topping.title}`,
      description: clean(`A fast, savory fried rice with ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "sauce")}. Chilled rice keeps the grains separate, and a hot pan gives them crisp golden edges.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 3 days; do not freeze.", reheat: "Reheat until steaming hot (165°F / 74°C).",
      prepMinutes: 12, cookMinutes: 25, tags: ["fried rice", "leftovers"],
    };
  },
};

export const FORMATS_B: RecipeFormat[] = [tacos, loadedPotato, sheetPan, eggSkillet, friedRice];
