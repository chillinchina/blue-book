/** Generated recipe formats, part C: cold breakfasts, salads, wraps, and microwave bowls. */
import { BASES, SAUCES, TOPPINGS, FRUITS, sp, type ProteinItem } from "./recipeData";
import {
  BOOSTS, GREENS_BASES, RAW_VEGGIES, READY,
  baseCookText, clean, finishSteps, ingredientsFor, prepStep, proteinText, saucePhrase, sauceStep,
  type RecipeFormat, type Selection,
} from "./recipeEngine";

const B = BASES, V = FRUITS, S = SAUCES, T = TOPPINGS;
const BREAKFAST_TOPPINGS = [T.granola, T.seeds, T.pepitas, T.peanuts];
const BREAKFAST_SAUCES = [S["cinnamon-vanilla"], S.cocoa, S.berry, S["honey-cinnamon"], S["peanut-maple"], S["apple-pie"]];

const BREAKFAST_PROTEINS: ProteinItem[] = [
  {
    id: "gy-add", title: "Greek Yogurt", name: "plain Greek yogurt", unit: "cup", qty: 0.5, aisle: "Dairy", cost: 0.45,
    raw: false, allergens: ["dairy"], animal: ["dairy"], prep: "Spoon the cold yogurt into a bowl and stir until smooth",
    noCook: "Whisk the Greek yogurt into the oat mixture for creaminess and protein.",
    micro: "Stir the Greek yogurt in after cooking so it stays smooth and does not curdle.",
  },
  {
    id: "py-add", title: "Plant Yogurt", name: "unsweetened plant yogurt", unit: "cup", qty: 0.5, aisle: "Refrigerated", cost: 0.52,
    raw: false, prep: "Stir the cold plant yogurt until smooth",
    noCook: "Whisk the plant yogurt into the oat mixture for creaminess.",
    micro: "Stir the plant yogurt in after cooking so it stays smooth.",
  },
  {
    id: "cc-add", title: "Cottage Cheese", name: "low-fat cottage cheese", unit: "cup", qty: 0.35, aisle: "Dairy", cost: 0.35,
    raw: false, allergens: ["dairy"], animal: ["dairy"], prep: "Spoon the cottage cheese into a bowl and break up large curds",
    noCook: "Mash the cottage cheese into the oat mixture for extra protein.",
    micro: "Stir the cottage cheese into the hot oats until melted and creamy.",
  },
];

const breakfastVeggies = [...V];

const overnightOats: RecipeFormat = {
  id: "overnight-oats", label: "Overnight Oats & Chia", cuisine: "Breakfast", mealType: "breakfast",
  equipment: ["no_cook", "mini_fridge"], servings: 4, prepMinutes: 12,
  bases: [B["rolled-oats"], B["quick-oats"], B.chia],
  proteins: BREAKFAST_PROTEINS,
  veggies: breakfastVeggies,
  sauces: BREAKFAST_SAUCES,
  toppings: BREAKFAST_TOPPINGS,
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 4, {
      addOil: false, pepper: false, extra: [sp("unsweetened oat milk", 0.75, "cup", "Refrigerated", 0.30)],
    });
    const baseName = c.base.items[0].name;
    const steps = [
      prepStep(c, "Wash 4 jars or containers with lids. Keep the milk and yogurt cold while you prep."),
      sauceStep(c),
      { text: `Mix the base: In a large bowl, whisk the oat milk with the ${c.protein.name} until smooth. Stir in the ${baseName} and a pinch of salt until every piece is moistened. If using chia seeds, wait 2 minutes and stir again to break up clumps.`, minutes: 5 },
      { text: `Flavor and layer: Stir the sauce into the mixture, saving a spoonful for the top if you want a swirl. Divide half the fruit between the 4 jars, spoon in the oat mixture, then top with the remaining fruit. Leave ½ inch of space at the top because oats and chia swell.`, minutes: 5 },
      { text: "Chill: Seal the jars and refrigerate at least 4 hours, or overnight, until the oats are soft and the mixture is cold and thick. Chia pudding needs at least 2 hours. Do not leave jars at room temperature." },
      { text: "Stir and loosen: Stir each jar well before eating. Taste; add a drizzle of maple syrup if the fruit is tart, or a pinch of salt if it tastes flat. Loosen with a splash of oat milk if it is thicker than you like." },
      ...finishSteps(
        `Top each jar with the ${c.topping.title.toLowerCase()} just before eating. ${c.topping.finish}`,
        "Keep sealed jars in the fridge up to 4 days. Do not freeze.",
        "Eat cold. Add a splash of milk and stir well if it has thickened.",
        { hot: false, tasteText: "Taste and adjust: Stir well and taste. Add a little maple syrup if the fruit is tart, a pinch of salt if the bowl tastes flat, or a spoon of oat milk if it is too thick." },
      ),
    ];
    // finishSteps adds a taste step, so drop the duplicate "stir and loosen" step.
    const compact = [steps[0], steps[1], steps[2], steps[3], steps[4], ...steps.slice(6)];
    return {
      name: `${c.sauce.style} ${c.protein.title} ${c.base.title} Jars with ${c.veg.title} & ${c.topping.title}`,
      description: clean(`Four make-ahead jars of creamy ${c.base.short} with ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "flavor")}. Mix them tonight and breakfast is ready when you are.`),
      ingredients, costPerServing, diets, steps: compact, storage: "Fridge up to 4 days in sealed jars; do not freeze.", reheat: "Eat cold; loosen with a splash of milk.",
      prepMinutes: 12, cookMinutes: 0, tags: ["no-cook", "overnight", "meal prep"],
    };
  },
};

const yogurtBowl: RecipeFormat = {
  id: "yogurt-bowl", label: "Yogurt Bowl", cuisine: "Breakfast", mealType: "breakfast",
  equipment: ["no_cook", "mini_fridge"], servings: 2, prepMinutes: 8,
  bases: [B["greek-yogurt"], B["plant-yogurt"], B["cottage-cheese"]],
  proteins: BOOSTS,
  veggies: breakfastVeggies,
  sauces: BREAKFAST_SAUCES,
  toppings: BREAKFAST_TOPPINGS,
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 2, { addOil: false, pepper: false });
    const steps = [
      prepStep(c, "Chill 2 bowls in the fridge for 5 minutes if you like a cold, firm bowl. Keep the base and fruit cold until you assemble."),
      sauceStep(c),
      { text: `Spoon the base: Divide the ${c.base.items[0].name} between the 2 bowls and smooth the tops. If using cottage cheese, drain off any watery liquid first.`, minutes: 3 },
      { text: `Add the protein: ${proteinText(c.protein, "nocook")} If using protein powder, whisk it with 1 tablespoon of milk first so it stays smooth instead of clumping.`, minutes: 2 },
      { text: `Layer fruit and flavor: Arrange the ${c.veg.name} over the bowls. Spoon the sauce over in ribbons, pushing it gently into the base in a few places so each spoonful gets a swirl.`, minutes: 3 },
      ...finishSteps(
        `Finish with the ${c.topping.title.toLowerCase()} just before serving so it stays crunchy. ${c.topping.finish}`,
        "Fridge up to 2 days without toppings in a sealed container; add crunchy toppings just before eating.",
        "Eat cold. Stir and add a spoon of yogurt if it has separated.",
        { hot: false, tasteText: "Taste and adjust: Taste a spoonful. Add a pinch of salt if it tastes flat, a small drizzle of maple syrup if the fruit is tart, or a squeeze of lemon if it needs brightness." },
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} ${c.base.title} Bowl with ${c.veg.title} & ${c.topping.title}`,
      description: clean(`A thick, spoonable bowl of ${c.base.short} layered with ${c.veg.name}, ${c.protein.name}, and ${saucePhrase(c.sauce.name, "swirl")}. It takes minutes, needs no stove, and keeps you full through a morning class.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 2 days without toppings.", reheat: "Eat cold.",
      prepMinutes: 8, cookMinutes: 0, tags: ["no-cook", "breakfast", "fast"],
    };
  },
};

const microwaveOatmeal: RecipeFormat = {
  id: "microwave-oatmeal", label: "Microwave Oatmeal", cuisine: "Breakfast", mealType: "breakfast",
  equipment: ["microwave"], servings: 1, prepMinutes: 5,
  bases: [B["rolled-oats"], B["quick-oats"]],
  proteins: BOOSTS,
  veggies: breakfastVeggies,
  sauces: BREAKFAST_SAUCES,
  toppings: BREAKFAST_TOPPINGS,
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 1, {
      addOil: false, pepper: false, extra: [sp("unsweetened oat milk", 0.9, "cup", "Refrigerated", 0.36)],
    });
    const baseName = c.base.items[0].name;
    const steps = [
      prepStep(c, "Use a deep microwave-safe bowl at least twice the size of the ingredients, because oatmeal foams up as it cooks."),
      sauceStep(c),
      { text: `Mix the base: Stir the ${baseName} with the oat milk and a pinch of salt in the bowl. For rolled oats, let it stand 3 minutes so they hydrate and cook more evenly; for quick oats, 1 minute is enough.`, minutes: 3 },
      { text: `Microwave in bursts: Microwave on high 90 seconds. Stop, stir well, then microwave 45–60 seconds more until the oats are thick, creamy, and steaming. Stir in the protein after cooking: ${proteinText(c.protein, "micro")} Let the bowl stand 2 minutes; it will be very hot.`, minutes: 3 },
      { text: "Swirl the flavor: Stir the sauce through the oatmeal in ribbons, saving a little for the top. If it is too thick, stir in a splash of oat milk.", minutes: 1 },
      ...finishSteps(
        `Arrange the ${c.veg.name} over the top, add the ${c.topping.title.toLowerCase()}, and let the bowl sit 1 minute before eating so the fruit warms slightly and the toppings stay crisp. ${c.topping.finish}`,
        "Cool within 2 hours, then refrigerate up to 2 days in a sealed container. Do not freeze.",
        "Microwave 60–90 seconds with a splash of oat milk, stir halfway, until steaming hot.",
        { hot: false, tasteText: "Taste and adjust: Add a pinch of salt if it tastes flat, a drizzle of maple syrup if the fruit is tart, or a splash of oat milk if it is thicker than you like." },
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} Microwave ${c.base.title} with ${c.veg.title} & ${c.topping.title}`,
      description: clean(`A hot, creamy bowl of ${c.base.short} with ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "swirl")}, made in one bowl in the microwave. Standing time lets the oats finish thickening without boiling over.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge up to 2 days; do not freeze.", reheat: "Microwave 60–90 seconds with a splash of milk.",
      prepMinutes: 5, cookMinutes: 5, tags: ["microwave", "breakfast", "fast"],
    };
  },
};

const saladBowl: RecipeFormat = {
  id: "salad-bowl", label: "Salad Bowl", cuisine: "Fresh", mealType: "lunch",
  equipment: ["no_cook", "mini_fridge"], servings: 2, prepMinutes: 14,
  bases: GREENS_BASES,
  proteins: READY,
  veggies: RAW_VEGGIES,
  sauces: [S["lemon-tahini"], S["avocado-lime"], S["balsamic-herb"], S.chimichurri, S["garlic-herb"], S.pesto, S["maple-dijon"], S["miso-sesame"], S["harissa-lemon"], S["lemon-dill"]],
  toppings: [T.pepitas, T.feta, T.avocado, T.seeds, T["crispy-chickpeas"]],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 2, { addOil: false });
    const steps = [
      prepStep(c, "Pat every ingredient very dry so the dressing clings instead of pooling at the bottom of the bowl."),
      sauceStep(c, "If the dressing seems thick, whisk in water 1 teaspoon at a time until it drizzles from a spoon."),
      { text: `Chill the base: ${baseCookText(c.base, "nocook")} Leave it in the fridge while you finish the vegetables so the leaves stay crisp.`, minutes: 5 },
      { text: `Build the bowl: Put the chilled ${c.base.short} in a large bowl. Add the ${c.veg.name} and ${c.protein.name} in sections or toss them together; keep heavy pieces at the bottom and delicate leaves on top.`, minutes: 3 },
      { text: "Dress lightly: Drizzle half the dressing over the bowl and toss gently with tongs or two forks for 30 seconds until the leaves glisten. Add the rest a spoonful at a time; you may not need every drop.", minutes: 2 },
      { text: `Taste and adjust: Taste a leaf coated in dressing. Add a pinch of salt, a squeeze of lemon or lime, or a grind of black pepper. If it tastes flat, it usually needs salt or acid, not more oil.`, minutes: 1 },
      ...finishSteps(
        `Add half the ${c.topping.title.toLowerCase()}, toss once, then scatter the rest on top. ${c.topping.finish}`,
        "Store undressed in a sealed container up to 2 days; keep dressing separate. Eat within 2 hours once dressed.",
        "Eat cold. Refresh with a squeeze of lemon or lime and a pinch of salt.",
        { hot: false, tasteText: "Taste and adjust: Taste before serving and add salt, pepper, or a squeeze of lemon or lime as needed." },
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title} Salad with ${c.base.title} & ${c.topping.title}`,
      description: clean(`A crisp, cold salad bowl with ${c.base.short}, ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "dressing")}. Dressing the leaves lightly and adding crunchy toppings last keeps every bite fresh.`),
      ingredients, costPerServing, diets, steps, storage: "Store undressed up to 2 days; eat within 2 hours once dressed.", reheat: "Eat cold.",
      prepMinutes: 14, cookMinutes: 0, tags: ["no-cook", "salad", "fresh"],
    };
  },
};

const BREAD_LABEL: Record<string, string> = {
  "flour-tortillas": "Flour Tortilla Wrap",
  "corn-tortillas": "Corn Tortilla Wrap",
  pita: "Pita Pocket",
};

const wrapPita: RecipeFormat = {
  id: "wrap-pita", label: "Wrap or Pita", cuisine: "Fresh", mealType: "lunch",
  equipment: ["no_cook", "mini_fridge"], servings: 2, prepMinutes: 12,
  bases: [B["flour-tortillas"], B["corn-tortillas"], B.pita],
  proteins: READY,
  veggies: RAW_VEGGIES,
  sauces: [S["garlic-herb"], S["lemon-tahini"], S.chipotle, S["avocado-lime"], S.pesto, S["salsa-verde"], S["sriracha-lime"], S["balsamic-herb"], S.chimichurri],
  toppings: [T.cilantro, T.feta, T.scallions, T.jalapenos, T.avocado],
  build(c: Selection) {
    const { ingredients, costPerServing, diets } = ingredientsFor(c, 2, { addOil: false });
    const label = BREAD_LABEL[c.base.id] ?? c.base.title;
    const steps = [
      prepStep(c, "Keep the tortillas or pita covered with a clean towel so they do not dry out while you prep."),
      sauceStep(c, "If the sauce is thin, stir in a spoon of yogurt or mashed avocado to thicken it so it does not soak the bread."),
      { text: `Make the filling: In a bowl, toss the ${c.veg.name} and ${c.protein.name} with half the sauce and a pinch of salt and pepper. Taste a piece; it should be well seasoned because the bread is plain.`, minutes: 4 },
      { text: `Soften the bread: If you have a skillet or hot plate, warm the ${c.base.short} in a dry pan 20–30 seconds per side until pliable; for pita, warm 1 minute per side. If you have no stove, skip this step and keep the bread covered at room temperature.`, minutes: 3 },
      { text: `Fill the wraps: Lay each tortilla flat, or open each pita pocket. Spoon the filling onto the lower third of the tortilla, leaving a 1-inch border, or into the pita. Spoon the remaining sauce over the filling and add the ${c.topping.title.toLowerCase()}.`, minutes: 4 },
      { text: "Roll and press: Fold the sides of the tortilla inward, then roll tightly from the bottom. For pita, press gently so the filling settles. Cut in half on a diagonal so the layers show.", minutes: 2 },
      { text: "Taste and adjust: Taste a bite. Add hot sauce, a squeeze of lemon or lime, or a pinch of salt if it needs it. If the wrap feels dry, spoon over a little extra sauce.", minutes: 1 },
      ...finishSteps(
        `Serve right away while the bread is soft, with any extra sauce on the side. ${c.topping.finish}`,
        "Refrigerate wrapped tightly up to 1 day; the bread softens as it sits. Store filling separately up to 3 days for packing ahead.",
        "Eat cold, or warm a flour tortilla wrap in a dry skillet 2 minutes per side.",
        { hot: false, tasteText: "Taste and adjust: Taste the filling before rolling; add salt, pepper, or hot sauce as needed." },
      ),
    ];
    return {
      name: `${c.sauce.style} ${c.protein.title} & ${c.veg.title} ${label} with ${c.topping.title}`,
      description: clean(`A soft ${label.toLowerCase()} packed with ${c.protein.name}, ${c.veg.name}, and ${saucePhrase(c.sauce.name, "sauce")}. Tossing the filling with sauce first seasons every bite and keeps the bread from getting soggy.`),
      ingredients, costPerServing, diets, steps, storage: "Fridge wrapped up to 1 day; filling separate up to 3 days.", reheat: "Eat cold, or warm a flour tortilla wrap in a dry skillet.",
      prepMinutes: 12, cookMinutes: 0, tags: ["no-cook", "wrap", "lunch"],
    };
  },
};

export { overnightOats, yogurtBowl, microwaveOatmeal, saladBowl, wrapPita };
export const FORMATS_C: RecipeFormat[] = [overnightOats, yogurtBowl, microwaveOatmeal, saladBowl, wrapPita];
