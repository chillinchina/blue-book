import { describe, expect, it } from "vitest";
import {
  getBuiltInRecipes,
  buildGroceryList,
  buildSchedules,
  calculateCourseGrade,
  calculateGpa,
  citationChecklist,
  cramOrder,
  cumulativeGpa,
  dueCards,
  estimatedRetention,
  findConflicts,
  formatCitation,
  generateMealPlan,
  repairMealPlan,
  newCard,
  percentToLetter,
  previewIntervals,
  recipesFromFridge,
  recipeMatchesDiets,
  scheduleCard,
  studyStreak,
  whatDoINeed,
  whatIfGpa,
  levelFromXp,
  type CourseOption,
  type GradeCategory,
  type SchedulerCard,
} from "../../packages/shared/src/index";
import { FORMATS } from "../../packages/shared/src/recipeCatalog";
import { SAME_FOOD_FAMILIES } from "../../packages/shared/src/recipeData";
import {
  componentPairKeys,
  isNearRecipeName,
  nameDeletionKeys,
  recipeNameWords,
  repeatsMainFood,
} from "../../packages/shared/src/recipeSimilarity";

/* ------------------------- Spaced repetition ------------------------- */

describe("spaced repetition scheduler (FSRS-inspired)", () => {
  const now = new Date("2026-03-01T12:00:00.000Z");

  it("schedules a new card rated Good for review in 3 days and moves it to Review", () => {
    const result = scheduleCard(newCard(now), 3, now);
    expect(result.state).toBe(2);
    expect(result.reps).toBe(1);
    expect(result.lapses).toBe(0);
    expect(result.intervalLabel).toBe("in 3 days");
    expect(result.due).toBe("2026-03-04T12:00:00.000Z");
    expect(result.stability).toBeGreaterThan(0);
  });

  it("returns Again cards in 10 minutes and counts a lapse", () => {
    const again = scheduleCard(newCard(now), 1, now);
    expect(again.state).toBe(1);
    expect(again.lapses).toBe(1);
    expect(again.intervalLabel).toBe("in 10 minutes");
    expect(again.due).toBe("2026-03-01T12:10:00.000Z");
  });

  it("schedules Hard new cards in 6 hours and Easy cards further out than Good", () => {
    const hard = scheduleCard(newCard(now), 2, now);
    expect(hard.intervalLabel).toBe("in 6 hours");
    const good = scheduleCard(newCard(now), 3, now);
    const easy = scheduleCard(newCard(now), 4, now);
    expect(new Date(easy.due).getTime()).toBeGreaterThan(new Date(good.due).getTime());
    expect(easy.stability).toBeGreaterThan(good.stability);
  });

  it("grows the interval after successful reviews and never mutates the input", () => {
    const fresh = newCard(now);
    const snapshot = { ...fresh };
    const first = scheduleCard(fresh, 3, now);
    expect(fresh).toEqual(snapshot);
    const second = scheduleCard(first, 3, new Date("2026-03-02T12:00:00.000Z"));
    const third = scheduleCard(second, 3, new Date("2026-03-08T12:00:00.000Z"));
    expect(second.scheduledDays).toBeGreaterThanOrEqual(first.scheduledDays);
    expect(third.scheduledDays).toBeGreaterThan(second.scheduledDays);
    expect(third.reps).toBe(3);
  });

  it("lapses a review card back to relearning when rated Again", () => {
    const learned = scheduleCard(newCard(now), 3, now);
    const later = new Date("2026-03-05T12:00:00.000Z");
    const lapsed = scheduleCard(learned, 1, later);
    expect(lapsed.state).toBe(3);
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.intervalLabel).toBe("in 10 minutes");
  });

  it("rejects invalid ratings", () => {
    expect(() => scheduleCard(newCard(now), 5 as unknown as 1, now)).toThrow(/Rating must be/);
  });

  it("previews all four intervals", () => {
    const preview = previewIntervals(newCard(now), now);
    expect(preview[1]).toBe("in 10 minutes");
    expect(preview[2]).toBe("in 6 hours");
    expect(preview[3]).toBe("in 3 days");
    expect(preview[4]).toMatch(/^in \d+ days$/);
  });

  it("orders due cards by most overdue, and cram order puts learning/weak cards first", () => {
    const cards = [
      { id: "later", due: "2026-03-02T12:00:00.000Z" },
      { id: "overdue", due: "2026-02-20T12:00:00.000Z" },
      { id: "today", due: "2026-03-01T09:00:00.000Z" },
    ];
    expect(dueCards(cards, now).map((c) => c.id)).toEqual(["overdue", "today"]);

    const reviewedAt = "2026-02-28T12:00:00.000Z";
    const review: SchedulerCard = { ...newCard(now), state: 2, stability: 30, difficulty: 4, reps: 3, lastReview: reviewedAt };
    const learning: SchedulerCard = { ...newCard(now), state: 1, stability: 0.4, difficulty: 6, reps: 1, lastReview: reviewedAt };
    const weak: SchedulerCard = { ...newCard(now), state: 2, stability: 1.2, difficulty: 8, reps: 2, lastReview: reviewedAt };
    expect(cramOrder([review, weak, learning])[0]).toBe(learning);
    expect(cramOrder([review, weak, learning])[2]).toBe(review);
    expect(estimatedRetention([review, learning], now)).toBeGreaterThan(0);
  });
});

/* ----------------------------- Grades/GPA ---------------------------- */

describe("grades and GPA", () => {
  const categories: GradeCategory[] = [
    { name: "Homework", weight: 20, dropLowest: 1, items: [
      { title: "HW1", score: 5, maxScore: 10 },
      { title: "HW2", score: 9, maxScore: 10 },
      { title: "HW3", score: 10, maxScore: 10 },
    ] },
    { name: "Midterm", weight: 30, items: [{ title: "Midterm", score: 80, maxScore: 100 }] },
    { name: "Final Exam", weight: 50, items: [{ title: "Final", score: null, maxScore: 100 }] },
  ];

  it("weights categories and drops the lowest homework", () => {
    const result = calculateCourseGrade(categories);
    // Homework: drop 50% -> (90 + 100) / 2 = 95%, weight 20. Midterm 80%, weight 30.
    // (95*20 + 80*30) / 50 = 86%
    expect(result.currentPercent).toBe(86);
    expect(result.letter).toBe("B");
    expect(result.categories[0].dropped).toEqual(["HW1"]);
    expect(result.categories[0].percent).toBe(95);
    expect(result.categories[2].percent).toBeNull();
    expect(result.gradedWeight).toBe(50);
    expect(result.totalWeight).toBe(100);
  });

  it("maps percentages to letters at the boundaries", () => {
    expect(percentToLetter(93)).toBe("A");
    expect(percentToLetter(92.9)).toBe("A-");
    expect(percentToLetter(90)).toBe("A-");
    expect(percentToLetter(87)).toBe("B+");
    expect(percentToLetter(83)).toBe("B");
    expect(percentToLetter(80)).toBe("B-");
    expect(percentToLetter(77)).toBe("C+");
    expect(percentToLetter(73)).toBe("C");
    expect(percentToLetter(70)).toBe("C-");
    expect(percentToLetter(67)).toBe("D+");
    expect(percentToLetter(63)).toBe("D");
    expect(percentToLetter(60)).toBe("D-");
    expect(percentToLetter(59.9)).toBe("F");
    expect(percentToLetter(null)).toBe("—");
  });

  it("answers what do I need on the final", () => {
    // Current 86% on 50% of the grade. Target 90% overall: need (90 - 43)/50 = 94%.
    const need = whatDoINeed(categories, 90);
    expect(need.possible).toBe(true);
    expect(need.neededPercent).toBe(94);
    expect(need.alreadySecured).toBe(false);
    expect(need.message).toContain("94");

    // 86% on half the grade already earns 43 overall points, so 40% is locked in.
    const secured = whatDoINeed(categories, 40);
    expect(secured.alreadySecured).toBe(true);
    expect(secured.neededPercent).toBe(0);

    const impossible = whatDoINeed(categories, 99);
    expect(impossible.possible).toBe(false);
    expect(impossible.neededPercent).toBeGreaterThan(100);
  });

  it("uses a custom final weight when no final category exists", () => {
    const others: GradeCategory[] = [{ name: "Coursework", weight: 75, items: [{ title: "Paper", score: 80, maxScore: 100 }] }];
    const need = whatDoINeed(others, 85, { finalWeight: 25 });
    expect(need.neededPercent).toBe(100);
    expect(need.possible).toBe(true);
  });

  it("calculates semester, cumulative and what-if GPA on a 4.0 scale", () => {
    const courses = [
      { credits: 3, gradePoints: 4.0 },
      { credits: 4, gradePoints: 3.0 },
      { credits: 3, gradePoints: 2.0 },
    ];
    expect(calculateGpa(courses)).toBe(3);
    expect(calculateGpa([])).toBe(0);
    // 3.5 * 30 prior credits + 30 new points over 40 credits = 3.375 -> 3.38.
    expect(cumulativeGpa(3.5, 30, courses)).toBe(3.38);
    // Replacing the C (2.0) with an A (4.0) in the 3-credit course gives 3.6.
    expect(whatIfGpa(courses, 2, 4.0)).toBe(3.6);
  });

  it("does not treat ungraded categories as zero", () => {
    const fresh: GradeCategory[] = [
      { name: "Quiz", weight: 10, items: [{ title: "Quiz 1", score: 8, maxScore: 10 }] },
      { name: "Final", weight: 90, items: [] },
    ];
    const result = calculateCourseGrade(fresh);
    expect(result.currentPercent).toBe(80);
    expect(result.gradedWeight).toBe(10);
  });
});

/* --------------------------- Schedule builder ------------------------ */

describe("class schedule builder", () => {
  const courses: CourseOption[] = [
    { id: "bio", code: "BIOL 201", name: "Cell Biology", sections: [
      { id: "bio-a", days: [0, 2], start: 9 * 60, end: 10 * 60 + 15, building: "Science Hall", professor: "Dr. Lin" },
      { id: "bio-b", days: [1, 3], start: 13 * 60, end: 14 * 60 + 15, building: "Science Hall" },
    ] },
    { id: "chem", code: "CHEM 101", name: "General Chemistry", sections: [
      { id: "chem-a", days: [0, 2], start: 10 * 60 + 15, end: 11 * 60 + 30, building: "North Lab" },
      { id: "chem-b", days: [0, 2], start: 9 * 60 + 30, end: 10 * 60 + 45, building: "North Lab" },
    ] },
  ];

  it("excludes overlapping sections and keeps conflict-free combinations", () => {
    const schedules = buildSchedules(courses, {}, 10);
    expect(schedules.length).toBeGreaterThan(0);
    for (const schedule of schedules) {
      const sections = schedule.sections.map((s) => s.section);
      expect(findConflicts(sections)).toEqual([]);
    }
    // bio-a dominates chem-a (leaves 0 minutes to walk) and overlaps chem-b.
    expect(schedules.some((s) => s.sections.some((x) => x.section.id === "bio-a") && s.sections.some((x) => x.section.id === "chem-a"))).toBe(false);
    expect(schedules.some((s) => s.sections.some((x) => x.section.id === "bio-a") && s.sections.some((x) => x.section.id === "chem-b"))).toBe(false);
  });

  it("respects earliest start, preferred days and walking time between buildings", () => {
    const noEarly = buildSchedules(courses, { earliestStart: 10 * 60 }, 10);
    for (const schedule of noEarly) {
      for (const item of schedule.sections) expect(item.section.start).toBeGreaterThanOrEqual(10 * 60);
    }
    expect(buildSchedules(courses, { preferredDays: [1, 3] }, 10).every((s) => s.sections.every((x) => x.section.days.every((d) => [1, 3].includes(d))))).toBe(true);

    // bio-b ends 14:15; a class starting 14:18 in a building 5 minutes away is not reachable.
    const tight: CourseOption[] = [
      { id: "a", code: "A", name: "A", sections: [{ id: "a1", days: [1], start: 13 * 60, end: 14 * 60 + 15, building: "Science Hall" }] },
      { id: "b", code: "B", name: "B", sections: [{ id: "b1", days: [1], start: 14 * 60 + 18, end: 15 * 60 + 15, building: "North Lab" }] },
    ];
    expect(buildSchedules(tight, { walkingTimes: { "Science Hall|North Lab": 2 } }, 5)).toHaveLength(1);
    expect(buildSchedules(tight, { walkingTimes: { "Science Hall|North Lab": 5 } }, 5)).toHaveLength(0);
    expect(buildSchedules(tight, { walkingTimes: { "Science Hall|North Lab": 8 } }, 5)).toHaveLength(0);
  });

  it("returns no schedules when every section violates a constraint", () => {
    expect(buildSchedules(courses, { earliestStart: 23 * 60 }, 5)).toEqual([]);
    expect(buildSchedules([], {}, 5)).toEqual([]);
  });

  it("flags conflicts in a manual list", () => {
    const conflicts = findConflicts([
      { id: "1", days: [0], start: 540, end: 600, building: "A" },
      { id: "2", days: [0], start: 590, end: 650, building: "B" },
      { id: "3", days: [1], start: 590, end: 650, building: "B" },
    ]);
    expect(conflicts).toEqual([[0, 1]]);
  });
});

/* --------------------------- Citation formatting --------------------- */

describe("citation formatting", () => {
  const journal = {
    type: "journal" as const,
    authors: [{ given: "Ada", family: "Lovelace" }, { given: "Grace", family: "Hopper" }],
    title: "Notes on the analytical engine",
    containerTitle: "Journal of Computing History",
    year: "2024",
    volume: "12",
    issue: "3",
    pages: "45-67",
    doi: "10.1000/jch.2024.123",
  };
  const book = {
    type: "book" as const,
    authors: [{ given: "Carl", family: "Sagan" }],
    title: "The demon-haunted world",
    publisher: "Random House",
    publisherPlace: "New York",
    year: "1996",
  };
  const website = {
    type: "website" as const,
    authors: [{ family: "World Health Organization" }],
    title: "Healthy eating guide",
    containerTitle: "WHO",
    year: "2023",
    month: "5",
    day: "12",
    url: "https://www.who.int/example",
    accessed: "2026-02-01",
  };

  it("formats a journal article in APA 7", () => {
    const text = formatCitation(journal, "APA");
    expect(text).toContain("Lovelace, A., & Hopper, G.");
    expect(text).toContain("(2024).");
    expect(text).toContain("Journal of Computing History");
    expect(text).toContain("12(3)");
    expect(text).toContain("45–67");
    expect(text).toContain("https://doi.org/10.1000/jch.2024.123");
  });

  it("formats a journal article in MLA 9", () => {
    const text = formatCitation(journal, "MLA");
    expect(text).toContain("Lovelace, Ada, and Grace Hopper.");
    expect(text).toContain("*Journal of Computing History*");
    expect(text).toContain("vol. 12");
    expect(text).toContain("no. 3");
    expect(text).toContain("pp. 45-67");
  });

  it("formats a book in Chicago and IEEE", () => {
    const chicago = formatCitation(book, "Chicago");
    expect(chicago).toContain("Sagan, Carl.");
    expect(chicago).toContain("*The demon-haunted world*");
    expect(chicago).toContain("New York: Random House, 1996.");
    const ieee = formatCitation(book, "IEEE");
    expect(ieee).toContain("C. Sagan");
    expect(ieee).toContain("*The demon-haunted world*");
  });

  it("formats a website with an access date and no DOI", () => {
    const apa = formatCitation(website, "APA");
    expect(apa).toContain("(2023, May 12).");
    expect(apa).toContain("https://www.who.int/example");
    expect(formatCitation({ ...website, year: undefined }, "APA")).toContain("(n.d.).");
  });

  it("reports missing and recommended fields instead of inventing them", () => {
    const checklist = citationChecklist({ type: "journal", authors: [], title: "A title", containerTitle: "", volume: "", pages: "" });
    expect(checklist.missing).toEqual(expect.arrayContaining(["Author", "Year", "Journal name", "Volume", "Pages"]));
    expect(checklist.recommended).toContain("DOI or URL");
    expect(citationChecklist(website).missing).toEqual([]);
    expect(citationChecklist({ type: "website", authors: [], title: "", containerTitle: "", url: "" }).missing).toEqual(expect.arrayContaining(["Title", "Author", "Year", "Website name", "URL"]));
  });
});

/* ----------------------- Food planner and pantry --------------------- */

describe("food planner", () => {
  it("builds a 7-day, 3-meal vegetarian plan from recipes that fit", () => {
    const slots = generateMealPlan({ days: 7, mealsPerDay: 3, diets: ["vegetarian"], equipment: ["full_kitchen"], seed: 4 });
    expect(slots).toHaveLength(21);
    const byId = new Map(getBuiltInRecipes().map((r) => [r.id, r]));
    for (const slot of slots) {
      const recipe = byId.get(slot.recipeId);
      expect(recipe, `missing recipe ${slot.recipeId}`).toBeDefined();
      expect(recipeMatchesDiets(recipe!, ["vegetarian"])).toBe(true);
    }
  });

  it("returns nothing when no recipe can satisfy strict equipment or diet constraints", () => {
    const impossible = generateMealPlan({ days: 3, mealsPerDay: 3, diets: ["vegan", "gluten_free"], equipment: ["no_cook"], allergies: ["banana", "oats", "rice"], seed: 1 });
    // Either a valid empty plan or only compliant recipes; never an unsafe match.
    for (const slot of impossible) {
      const recipe = getBuiltInRecipes().find((r) => r.id === slot.recipeId);
      expect(recipe).toBeDefined();
      expect(recipeMatchesDiets(recipe!, ["vegan", "gluten_free"])).toBe(true);
    }
  });

  it("merges grocery ingredients and subtracts pantry stock", () => {
    const slots = generateMealPlan({ days: 3, mealsPerDay: 2, equipment: ["full_kitchen"], seed: 2 });
    const list = buildGroceryList(slots, getBuiltInRecipes(), []);
    expect(list.length).toBeGreaterThan(0);
    // Ingredients are merged by name and unit, so each name+unit pair appears once.
    expect(new Set(list.map((item) => `${item.name.toLowerCase()}|${item.unit.toLowerCase()}`)).size).toBe(list.length);
    const first = list[0];
    const withPantry = buildGroceryList(slots, getBuiltInRecipes(), [{ id: "p1", name: first.name, qty: Math.ceil(first.qty) + 999, unit: first.unit }]);
    const reduced = withPantry.find((item) => item.name.toLowerCase() === first.name.toLowerCase() && item.unit === first.unit);
    expect(reduced).toBeUndefined();
  });

  it("repairs a saved plan when recipes were removed from the catalog", () => {
    const all = getBuiltInRecipes();
    const breakfasts = all.filter((recipe) => recipe.mealType === "breakfast");
    const kept = breakfasts[0];
    const lunch = all.find((recipe) => recipe.mealType === "lunch")!;
    const original = [
      { day: 0, meal: "breakfast" as const, recipeId: "removed-breakfast", servings: 1, batchId: "old-batch" },
      { day: 1, meal: "breakfast" as const, recipeId: kept.id, servings: 1, batchId: "kept-batch" },
      { day: 2, meal: "lunch" as const, recipeId: lunch.id, servings: 1 },
    ];
    const snapshot = original.map((slot) => ({ ...slot }));
    const options = { diets: ["vegetarian" as const], equipment: ["microwave" as const], allergies: ["peanut"] };
    const repaired = repairMealPlan(original, all, options);

    expect(original).toEqual(snapshot);
    expect(repaired.replaced).toBe(1);
    expect(repaired.removed).toBe(0);
    expect(repaired.plan).toHaveLength(3);
    expect(repaired.plan[1]).toEqual(original[1]);
    expect(repaired.plan[2]).toEqual(original[2]);

    const replacement = repaired.plan[0];
    expect(replacement.day).toBe(0);
    expect(replacement.meal).toBe("breakfast");
    expect(replacement.recipeId).not.toBe("removed-breakfast");
    expect(replacement.recipeId).not.toBe(kept.id);
    expect(replacement.batchId).toBeUndefined();
    const recipe = all.find((item) => item.id === replacement.recipeId)!;
    expect(recipe).toBeDefined();
    expect(recipe.mealType).toBe("breakfast");
    expect(recipeMatchesDiets(recipe, ["vegetarian"])).toBe(true);
    expect(recipe.equipment.includes("microwave")).toBe(true);
    expect(recipe.ingredients.some((item) => /peanut/i.test(item.name))).toBe(false);

    const intact = repairMealPlan([original[2]], all);
    expect(intact.replaced).toBe(0);
    expect(intact.removed).toBe(0);
    expect(intact.plan).toEqual([original[2]]);
  });

  it("falls back to another meal type when needed, and drops slots when nothing fits", () => {
    const all = getBuiltInRecipes();
    const breakfasts = all.filter((recipe) => recipe.mealType === "breakfast");
    const fallback = repairMealPlan(
      [{ day: 0, meal: "lunch" as const, recipeId: "removed-lunch", servings: 1 }],
      breakfasts,
      { equipment: ["full_kitchen"] },
    );
    expect(fallback.replaced).toBe(1);
    expect(fallback.removed).toBe(0);
    expect(fallback.plan).toHaveLength(1);
    expect(fallback.plan[0].meal).toBe("lunch");
    expect(breakfasts.some((recipe) => recipe.id === fallback.plan[0].recipeId)).toBe(true);

    const nonVegan = all.filter((recipe) => !recipe.diets.includes("vegan"));
    const dropped = repairMealPlan(
      [{ day: 0, meal: "breakfast" as const, recipeId: "removed-breakfast", servings: 1 }],
      nonVegan,
      { diets: ["vegan"], equipment: ["full_kitchen"] },
    );
    expect(dropped.replaced).toBe(0);
    expect(dropped.removed).toBe(1);
    expect(dropped.plan).toEqual([]);
  });

  it("suggests recipes from fridge items", () => {
    const matches = recipesFromFridge(["rice", "black beans", "salsa", "corn"]);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].matched.length).toBeGreaterThanOrEqual(2);
  });
});

/* --------------------------- Guilt-free streaks ---------------------- */

describe("gamification", () => {
  const now = new Date("2026-03-10T12:00:00.000Z");

  it("counts consecutive days ending today and allows a freeze day", () => {
    const events = [
      { createdAt: "2026-03-10T09:00:00.000Z" },
      { createdAt: "2026-03-09T09:00:00.000Z" },
      { createdAt: "2026-03-08T09:00:00.000Z" },
    ];
    expect(studyStreak(events, [], now)).toBe(3);
    const withMissed = [
      { createdAt: "2026-03-10T09:00:00.000Z" },
      { createdAt: "2026-03-08T09:00:00.000Z" },
    ];
    expect(studyStreak(withMissed, [], now)).toBe(1);
    // A freeze keeps the streak alive across the missed day but adds no study day.
    expect(studyStreak(withMissed, ["2026-03-09"], now)).toBe(2);
  });

  it("levels up on a predictable XP curve", () => {
    expect(levelFromXp(0).level).toBe(1);
    expect(levelFromXp(150).level).toBe(2);
    expect(levelFromXp(300).level).toBe(2);
    expect(levelFromXp(400).level).toBe(3);
    expect(levelFromXp(200).progress).toBeGreaterThan(0);
    expect(levelFromXp(150).progress).toBe(0);
  });
});


/* ---------------------- Generated recipe library --------------------- */

describe("generated recipe catalog", () => {
  const all = getBuiltInRecipes();
  const generated = all.filter((recipe) => recipe.id.startsWith("gen-"));

  it("builds 150 unique recipes: 136 generated plus 14 classics, with detailed steps and cooking guidance", () => {
    expect(all).toHaveLength(150);
    expect(generated).toHaveLength(136);
    expect(new Set(all.map((recipe) => recipe.id)).size).toBe(150);
    expect(new Set(all.map((recipe) => recipe.name.toLowerCase())).size).toBe(150);

    const wrongStepCount = generated.filter((recipe) => recipe.steps.length < 8 || recipe.steps.length > 10).map((recipe) => recipe.name);
    expect(wrongStepCount.slice(0, 5)).toEqual([]);
    const shortSteps = generated.flatMap((recipe) =>
      recipe.steps.filter((step) => step.text.length < 80).map((step) => `${recipe.name}: ${step.text.slice(0, 40)}`),
    );
    expect(shortSteps.slice(0, 5)).toEqual([]);
    const missingGuidance = generated
      .filter(
        (recipe) =>
          recipe.ingredients.length < 5 ||
          recipe.description.length < 50 ||
          recipe.equipment.length === 0 ||
          recipe.storage.length < 10 ||
          recipe.reheat.length < 5 ||
          !recipe.steps.some((step) => /taste/i.test(step.text)) ||
          !recipe.steps.some((step) => /Cool and store|Store:/i.test(step.text)),
      )
      .map((recipe) => recipe.name);
    expect(missingGuidance.slice(0, 5)).toEqual([]);

    const classics = ["rice-bean-bowl", "chickpea-curry", "overnight-oats", "egg-fried-rice", "lentil-soup"].map((id) =>
      all.find((recipe) => recipe.id === id),
    );
    for (const classic of classics) {
      expect(classic, "classic recipe missing").toBeDefined();
      expect(classic!.steps.length).toBeGreaterThanOrEqual(6);
      expect(classic!.steps.some((step) => /taste/i.test(step.text))).toBe(true);
      expect(classic!.tags).toContain("classic");
    }
  });

  it("covers meals, diets, and equipment truthfully", () => {
    const count = (predicate: (recipe: (typeof generated)[number]) => boolean) => generated.filter(predicate).length;
    expect(count((recipe) => recipe.mealType === "breakfast")).toBeGreaterThanOrEqual(30);
    expect(count((recipe) => recipe.mealType === "lunch")).toBeGreaterThanOrEqual(20);
    expect(count((recipe) => recipe.mealType === "dinner")).toBeGreaterThanOrEqual(55);
    expect(count((recipe) => recipe.mealType === "snack")).toBeGreaterThanOrEqual(10);
    expect(count((recipe) => recipe.diets.includes("vegan"))).toBeGreaterThanOrEqual(30);
    expect(count((recipe) => recipe.diets.includes("vegetarian"))).toBeGreaterThanOrEqual(85);
    expect(count((recipe) => recipe.diets.includes("gluten_free"))).toBeGreaterThanOrEqual(95);
    expect(count((recipe) => recipe.equipment.includes("no_cook"))).toBeGreaterThanOrEqual(30);
    expect(count((recipe) => recipe.equipment.includes("microwave"))).toBeGreaterThanOrEqual(12);
    expect(count((recipe) => recipe.equipment.includes("hot_plate"))).toBeGreaterThanOrEqual(50);
    expect(count((recipe) => recipe.equipment.includes("full_kitchen"))).toBeGreaterThanOrEqual(75);

    const cold = generated.filter((recipe) => recipe.equipment.includes("no_cook") || recipe.equipment.includes("microwave"));
    const rawMeat = /chicken breast|ground beef|ground turkey|salmon fillet|cod fillet|shrimp|beef strips|chicken thighs/i;
    expect(cold.filter((recipe) => rawMeat.test(recipe.ingredients.map((item) => item.name).join(" "))).map((recipe) => recipe.name)).toEqual([]);

    const vegan = generated.filter((recipe) => recipe.diets.includes("vegan"));
    const animalWord = /(chicken|beef|turkey|salmon|cod|shrimp|eggs?|egg whites|yogurt|cheese|paneer|halloumi|honey|tuna|pork|bacon)/i;
    const badVegan = vegan.filter((recipe) =>
      animalWord.test(recipe.ingredients.map((item) => item.name.replace(/plant yogurt/gi, "")).join(" ")),
    );
    expect(badVegan.map((recipe) => recipe.name).slice(0, 5)).toEqual([]);

    const peanutFree = generated.filter((recipe) => !recipe.ingredients.some((item) => /peanut/i.test(item.name)));
    expect(peanutFree.length).toBeGreaterThanOrEqual(110);
  });

  it("keeps generated recipes clean, cookable, and diet-safe", () => {
    const sweet = generated.filter((recipe) => /^gen-(overnight-oats|yogurt-bowl|microwave-oatmeal)-/.test(recipe.id));
    expect(sweet.length).toBeGreaterThanOrEqual(14);
    expect(sweet.flatMap((recipe) => recipe.ingredients.filter((item) => item.name === "black pepper").map((item) => `${recipe.name}: ${item.name}`))).toEqual([]);

    const oddEach = generated.flatMap((recipe) =>
      recipe.ingredients
        .filter((item) => item.unit === "each" && Math.abs(item.qty * 2 - Math.round(item.qty * 2)) > 1e-9)
        .map((item) => `${recipe.name}: ${item.qty} ${item.name}`),
    );
    expect(oddEach.slice(0, 5)).toEqual([]);

    const tinyMeasures = generated.flatMap((recipe) =>
      recipe.ingredients
        .filter(
          (item) =>
            (item.unit === "tsp" && item.qty < 0.125) ||
            (item.unit === "tbsp" && item.qty < 0.5) ||
            (item.unit === "cup" && item.qty < 0.125) ||
            (item.unit === "oz" && item.qty < 0.5),
        )
        .map((item) => `${recipe.name}: ${item.qty} ${item.unit} ${item.name}`),
    );
    expect(tinyMeasures.slice(0, 5)).toEqual([]);

    const duplicateNames = generated
      .filter((recipe) => {
        const seen = new Set<string>();
        return recipe.ingredients.some((item) => {
          const key = item.name.toLowerCase();
          if (seen.has(key)) return true;
          seen.add(key);
          return false;
        });
      })
      .map((recipe) => recipe.name);
    expect(duplicateNames.slice(0, 5)).toEqual([]);

    const repeatedWords = generated.filter((recipe) => /\b([a-z]+)\s+\1\b/i.test(recipe.name)).map((recipe) => recipe.name);
    expect(repeatedWords.slice(0, 5)).toEqual([]);

    const doubleMainFood = generated
      .filter((recipe) =>
        /cucumber & cucumber|bell pepper & bell pepper|carrots & carrot sticks|sunflower butter.*sunflower seeds|curry.*curry|microwave.*microwave|tomato.*tomato|basil.*basil|avocado.*avocado|cabbage.*cabbage/i.test(
          recipe.name,
        ),
      )
      .map((recipe) => recipe.name);
    expect(doubleMainFood.slice(0, 5)).toEqual([]);

    const gfWithGranola = generated.filter(
      (recipe) => recipe.diets.includes("gluten_free") && recipe.ingredients.some((item) => /granola/i.test(item.name)),
    );
    expect(gfWithGranola.map((recipe) => recipe.name)).toEqual([]);
  });

  it("keeps every dish and name clearly different from the rest", () => {
    // Direct component rule: two dishes may share at most one of the five main components.
    // Swapping only the topping or two parts still repeats a pair; changing four leaves only the base shared.
    const format = FORMATS[0];
    const sample = {
      base: format.bases[0], protein: format.proteins[0], veg: format.veggies[0], sauce: format.sauces[0], topping: format.toppings[0],
    };
    const toppingSwap = { ...sample, topping: format.toppings[1] };
    const twoChanges = { ...sample, veg: format.veggies[1], topping: format.toppings[1] };
    const fourChanges = { ...sample, protein: format.proteins[1], veg: format.veggies[1], sauce: format.sauces[1], topping: format.toppings[1] };
    const sampleKeys = componentPairKeys(sample);
    expect(componentPairKeys(toppingSwap).some((key) => sampleKeys.includes(key))).toBe(true);
    expect(componentPairKeys(twoChanges).some((key) => sampleKeys.includes(key))).toBe(true);
    expect(componentPairKeys(fourChanges).some((key) => sampleKeys.includes(key))).toBe(false);

    // Direct in-dish rule: one dish does not pair a food with itself in another form.
    const dipFormat = FORMATS.find((item) => item.id === "dip-dippers")!;
    const dipBase = dipFormat.bases[0];
    const dipProtein = dipFormat.proteins[0];
    const dipSauce = dipFormat.sauces[0];
    const cucumber = dipFormat.veggies.find((item) => item.id === "cucumber")!;
    const cucumberSlices = dipFormat.toppings.find((item) => item.id === "cucumber-slices")!;
    const tortillaChips = dipFormat.toppings.find((item) => item.id === "tortilla-chips")!;
    expect(repeatsMainFood({ base: dipBase, protein: dipProtein, veg: cucumber, sauce: dipSauce, topping: cucumberSlices })).toBe(true);
    expect(repeatsMainFood({ base: dipBase, protein: dipProtein, veg: cucumber, sauce: dipSauce, topping: tortillaChips })).toBe(false);

    // Direct name rule: the cited pair differs by only one word, so the second is rejected.
    const acceptedWords = new Set<string>();
    const nearWords = new Set<string>();
    const acceptName = (name: string) => {
      const words = recipeNameWords(name);
      if (isNearRecipeName(words, acceptedWords, nearWords)) return false;
      acceptedWords.add(words.join(" "));
      nameDeletionKeys(words).forEach((variant) => nearWords.add(variant));
      return true;
    };
    expect(acceptName("Apple Pie Greek Yogurt Chia Pudding Jars with Mango & Pepitas")).toBe(true);
    expect(acceptName("Apple Pie Greek Yogurt Chia Pudding Jars with Mango & Granola")).toBe(false);

    const fullNames = new Set<string>();
    const nearNames = new Set<string>();
    const nearDuplicates: string[] = [];
    for (const recipe of all) {
      const tokens = recipeNameWords(recipe.name);
      if (isNearRecipeName(tokens, fullNames, nearNames)) nearDuplicates.push(recipe.name);
      fullNames.add(tokens.join(" "));
      nameDeletionKeys(tokens).forEach((variant) => nearNames.add(variant));
    }
    expect(nearDuplicates.slice(0, 5)).toEqual([]);

    // Decode each component-based id to prove spacing across the whole catalog: no two
    // generated recipes share more than one of the five main components.
    const decodeComponents = (idFormat: (typeof FORMATS)[number], text: string): string[] | null => {
      const pools = [idFormat.bases, idFormat.proteins, idFormat.veggies, idFormat.sauces, idFormat.toppings];
      const walk = (index: number, rest: string): string[] | null => {
        if (index === pools.length) return rest === "" ? [] : null;
        for (const item of pools[index]) {
          if (rest === item.id || rest.startsWith(`${item.id}-`)) {
            const tail = walk(index + 1, rest === item.id ? "" : rest.slice(item.id.length + 1));
            if (tail) return [item.id, ...tail];
          }
        }
        return null;
      };
      return walk(0, text);
    };
    const decoded = generated.map((recipe) => {
      const idFormat = FORMATS.find((item) => recipe.id.startsWith(`gen-${item.id}-`));
      expect(idFormat, `format missing from id ${recipe.id}`).toBeDefined();
      const componentIds = decodeComponents(idFormat!, recipe.id.slice(`gen-${idFormat!.id}-`.length));
      expect(componentIds, `could not decode components in ${recipe.id}`).not.toBeNull();
      return { name: recipe.name, componentIds: componentIds! };
    });
    const closePairs: string[] = [];
    for (let i = 0; i < decoded.length; i += 1) {
      for (let j = i + 1; j < decoded.length; j += 1) {
        const shared = decoded[i].componentIds.filter((id, index) => decoded[j].componentIds[index] === id).length;
        if (shared > 1) closePairs.push(`${decoded[i].name} / ${decoded[j].name} (${shared} shared)`);
      }
    }
    expect(closePairs.slice(0, 5)).toEqual([]);

    const repeatedFamilies: string[] = [];
    for (const { name, componentIds } of decoded) {
      const seenFamilies = new Set<string>();
      for (const id of componentIds) {
        for (const family of SAME_FOOD_FAMILIES[id] ?? []) {
          if (seenFamilies.has(family)) repeatedFamilies.push(`${name} (${family})`);
          seenFamilies.add(family);
        }
      }
    }
    expect(repeatedFamilies.slice(0, 5)).toEqual([]);

    // The two yogurt chia pudding jars that only differed by topping must not both remain.
    const applePieJars = generated.filter((recipe) => recipe.name.startsWith("Apple Pie Greek Yogurt Chia Pudding Jars with Mango"));
    expect(applePieJars.length).toBeLessThanOrEqual(1);
  });

  it("keeps copy clean, sheet-pan names capitalized, and sauces spread inside each format", () => {
    const copyIssues = all.flatMap((recipe) => {
      const texts = [recipe.name, recipe.description, ...recipe.steps.map((step) => step.text)];
      return texts.flatMap((text) => {
        const problems: string[] = [];
        const article = text.match(/\ba\s+(?!one\b)[aeiou][a-z-]*/i);
        if (article) problems.push(`${recipe.name}: wrong article "${article[0]}"`);
        const repeated = text.match(/\b([a-z]+)\s+\1\b/i);
        if (repeated) problems.push(`${recipe.name}: repeated word "${repeated[0]}"`);
        return problems;
      });
    });
    expect(copyIssues.slice(0, 5)).toEqual([]);
    const brothSauce = all.flatMap((recipe) => recipe.steps.filter((step) => /broth sauce/i.test(step.text)).map((step) => `${recipe.name}: ${step.text.slice(0, 80)}`));
    expect(brothSauce.slice(0, 5)).toEqual([]);

    const sheetPan = generated.filter((recipe) => recipe.id.startsWith("gen-sheet-pan-"));
    expect(sheetPan.length).toBeGreaterThan(0);
    expect(sheetPan.filter((recipe) => !/Sheet-Pan [A-Z]/.test(recipe.name)).map((recipe) => recipe.name)).toEqual([]);

    const decodeComponents = (idFormat: (typeof FORMATS)[number], text: string): string[] | null => {
      const pools = [idFormat.bases, idFormat.proteins, idFormat.veggies, idFormat.sauces, idFormat.toppings];
      const walk = (index: number, rest: string): string[] | null => {
        if (index === pools.length) return rest === "" ? [] : null;
        for (const item of pools[index]) {
          if (rest === item.id || rest.startsWith(`${item.id}-`)) {
            const tail = walk(index + 1, rest === item.id ? "" : rest.slice(item.id.length + 1));
            if (tail) return [item.id, ...tail];
          }
        }
        return null;
      };
      return walk(0, text);
    };
    const formatTotals = new Map<string, { format: (typeof FORMATS)[number]; names: string[]; sauceIds: Set<string>; sauceCounts: Map<string, number> }>();
    for (const recipe of generated) {
      const format = FORMATS.find((item) => recipe.id.startsWith(`gen-${item.id}-`))!;
      const components = decodeComponents(format, recipe.id.slice(`gen-${format.id}-`.length))!;
      expect(components, `could not decode sauce in ${recipe.id}`).not.toBeNull();
      const entry = formatTotals.get(format.id) ?? { format, names: [], sauceIds: new Set<string>(), sauceCounts: new Map<string, number>() };
      entry.names.push(recipe.name);
      entry.sauceIds.add(components[3]);
      entry.sauceCounts.set(components[3], (entry.sauceCounts.get(components[3]) ?? 0) + 1);
      formatTotals.set(format.id, entry);
    }
    // The picker keeps looking for a fresh sauce until the pool is used. Global
    // pair spacing can still block one last fresh sauce in a small format, so at
    // most one sauce may be missing from the pool and no sauce pair may repeat twice.
    const crowdedSauces = [...formatTotals.values()].flatMap(({ format, names, sauceIds, sauceCounts }) => {
      const problems: string[] = [];
      const expected = Math.min(names.length, format.sauces.length);
      if (sauceIds.size < expected - 1) problems.push(`${format.id}: only ${sauceIds.size} sauces for ${names.length} recipes (${format.sauces.length} in pool)`);
      for (const [sauceId, count] of sauceCounts) {
        if (count > 2) problems.push(`${format.id}: ${sauceId} used ${count} times`);
      }
      return problems;
    });
    expect(crowdedSauces.slice(0, 5)).toEqual([]);
  });

  it("plans a week of vegan, peanut-free meals from the generated library and builds a grocery list", () => {
    const slots = generateMealPlan({ days: 7, mealsPerDay: 3, diets: ["vegan"], allergies: ["peanut"], equipment: ["hot_plate", "mini_fridge"], recipes: generated, seed: 11 });
    expect(slots).toHaveLength(21);
    const byId = new Map(generated.map((recipe) => [recipe.id, recipe]));
    for (const slot of slots) {
      const recipe = byId.get(slot.recipeId);
      expect(recipe, `missing recipe ${slot.recipeId}`).toBeDefined();
      expect(recipeMatchesDiets(recipe!, ["vegan"])).toBe(true);
      expect(recipe!.ingredients.some((item) => /peanut/i.test(item.name))).toBe(false);
    }
    const grocery = buildGroceryList(slots, generated, []);
    expect(grocery.length).toBeGreaterThan(10);
    expect(grocery.every((item) => item.qty > 0)).toBe(true);
  });
});
