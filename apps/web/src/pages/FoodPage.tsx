import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Archive, ArrowLeft, ArrowLeftRight, ArrowRight, CalendarDays, Check, ChefHat, ChevronDown,
  ChevronUp, Clock, CookingPot, Flame, Lightbulb, Package, Pencil, Play, Plus, Refrigerator,
  RotateCcw, ShoppingCart, Sparkles, Timer, Trash2, TriangleAlert, Utensils, X, Pause, CheckCircle2,
  Info, Snowflake,
} from "lucide-react";
import {
  getBuiltInRecipes, buildGroceryList, filterRecipes, generateMealPlan, recipesFromFridge, repairMealPlan, useFirst,
  type Diet, type Equipment, type GroceryItem, type Ingredient, type MealSlot, type PantryItem, type Recipe,
} from "@bluebook/shared";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle, useNow } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import {
  Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input,
  LoadingState, Modal, PageHeader, Pill, ProgressBar, SectionTitle, Select, Switch, Tabs,
} from "../components/ui";
import { cn, formatDate, pluralize, timeAgo, uid } from "../lib/utils";

/* ------------------------------ Types ------------------------------- */

interface PlanConfig {
  days: number;
  mealsPerDay: number;
  diets: Diet[];
  allergies: string[];
  equipment: Equipment[];
  batchCook: boolean;
  seed: number;
}

interface ExtraGrocery {
  id: string;
  name: string;
  qty: number;
  unit: string;
  aisle: string;
}

interface FoodState {
  plan: MealSlot[];
  planConfig: PlanConfig;
  pantry: PantryItem[];
  customRecipes: Recipe[];
  checkedGroceries: Record<string, boolean>;
  extraGroceries: ExtraGrocery[];
}

type FoodTab = "plan" | "grocery" | "pantry" | "recipes" | "tips";

const DIET_OPTIONS: { value: Diet | "none"; label: string }[] = [
  { value: "none", label: "No diet filter" },
  { value: "vegetarian", label: "Vegetarian" },
  { value: "vegan", label: "Vegan" },
  { value: "halal", label: "Halal" },
  { value: "kosher", label: "Kosher" },
  { value: "gluten_free", label: "Gluten-free" },
];

const EQUIPMENT_OPTIONS: { value: Equipment; label: string; hint: string }[] = [
  { value: "microwave", label: "Microwave", hint: "In the dorm kitchen or common room" },
  { value: "mini_fridge", label: "Mini-fridge", hint: "For cold storage and no-cook meals" },
  { value: "hot_plate", label: "Hot plate / electric skillet", hint: "One burner or a pan you plug in" },
  { value: "full_kitchen", label: "Full kitchen", hint: "Stove, oven, and fridge access" },
  { value: "no_cook", label: "No-cook only", hint: "No heat at all" },
];

const UNIT_SUGGESTIONS = ["cup", "tbsp", "tsp", "each", "can", "oz", "g", "lb", "ml", "l", "block", "pinch", "clove", "slice"];

const MEAL_LABEL: Record<string, string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" };
const MEAL_ICON: Record<string, string> = { breakfast: "☀️", lunch: "🥗", dinner: "🍲", snack: "🍎" };

function defaultConfig(): PlanConfig {
  return { days: 7, mealsPerDay: 3, diets: [], allergies: [], equipment: ["microwave", "mini_fridge", "hot_plate"], batchCook: true, seed: 7 };
}

function emptyState(): FoodState {
  return { plan: [], planConfig: defaultConfig(), pantry: [], customRecipes: [], checkedGroceries: {}, extraGroceries: [] };
}

function normalizeConfig(raw: Partial<PlanConfig> | undefined): PlanConfig {
  const base = defaultConfig();
  if (!raw) return base;
  const validDiets: Diet[] = ["vegetarian", "vegan", "halal", "kosher", "gluten_free"];
  const validEquipment: Equipment[] = ["microwave", "mini_fridge", "hot_plate", "full_kitchen", "no_cook"];
  return {
    days: Math.min(7, Math.max(1, Number(raw.days) || base.days)),
    mealsPerDay: Math.min(3, Math.max(1, Number(raw.mealsPerDay) || base.mealsPerDay)),
    diets: (raw.diets ?? []).filter((item): item is Diet => validDiets.includes(item as Diet)),
    allergies: Array.isArray(raw.allergies) ? raw.allergies.map(String).filter(Boolean) : [],
    equipment: (raw.equipment ?? base.equipment).filter((item): item is Equipment => validEquipment.includes(item as Equipment)),
    batchCook: raw.batchCook !== false,
    seed: Number(raw.seed) || 7,
  };
}

function normalizeFoodState(raw: Partial<FoodState> | null | undefined): FoodState {
  if (!raw) return emptyState();
  const cfg = normalizeConfig(raw.planConfig);
  return {
    plan: Array.isArray(raw.plan) ? raw.plan : [],
    planConfig: cfg,
    pantry: Array.isArray(raw.pantry) ? raw.pantry.map((item) => ({ ...item, id: item.id || uid("pan"), qty: Number(item.qty) || 0, unit: item.unit || "each", expiresAt: item.expiresAt ?? null })) : [],
    customRecipes: Array.isArray(raw.customRecipes) ? raw.customRecipes : [],
    checkedGroceries: raw.checkedGroceries && typeof raw.checkedGroceries === "object" ? raw.checkedGroceries : {},
    extraGroceries: Array.isArray(raw.extraGroceries) ? raw.extraGroceries : [],
  };
}

function buildAvailableRecipes(builtIns: Recipe[], builtInIdSet: Set<string>, customRecipes: Recipe[]): Recipe[] {
  const overrides = new Map(customRecipes.map((recipe) => [recipe.id, recipe]));
  const builtIn = builtIns.map((recipe) => ({ ...(overrides.get(recipe.id) ?? recipe), builtIn: true }));
  const customOnly = customRecipes.filter((recipe) => !builtInIdSet.has(recipe.id)).map((recipe) => ({ ...recipe, builtIn: false }));
  return [...builtIn, ...customOnly];
}

function repairSavedPlan(plan: MealSlot[], builtIns: Recipe[], builtInIdSet: Set<string>, customRecipes: Recipe[], config: PlanConfig) {
  const available = buildAvailableRecipes(builtIns, builtInIdSet, customRecipes);
  return repairMealPlan(plan, available, { diets: config.diets, allergies: config.allergies, equipment: config.equipment });
}

function planRepairMessage(replaced: number, removed: number, context: "saved" | "deleted" = "saved"): string {
  const lead = context === "deleted" ? "The recipe you deleted was used in your plan." : "Your saved plan had recipes that are no longer in the catalog.";
  const changes = [
    ...(replaced > 0 ? [`${pluralize(replaced, "meal")} replaced with ${replaced === 1 ? "a recipe that fits" : "recipes that fit"} your plan`] : []),
    ...(removed > 0 ? [`${pluralize(removed, "meal")} removed because no recipe fits`] : []),
  ];
  return `${lead} ${changes.join("; ")}.`;
}

function groceryKey(item: { name: string; unit: string }): string {
  return `${item.name.toLowerCase().trim()}|${item.unit.toLowerCase().trim()}`;
}

function todayIso(offsetDays = 0): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function planDayLabel(dayIndex: number): string {
  return formatDate(new Date(`${todayIso(dayIndex)}T12:00:00`), { weekday: "short", month: "short", day: "numeric" });
}

function ingredientName(name: string, qty: number): string {
  if (name === "eggs" && qty <= 1) return "egg";
  return name;
}

function formatQty(qty: number): string {
  if (!Number.isFinite(qty)) return "1";
  const rounded = Math.round(qty * 100) / 100;
  if (Math.abs(rounded - Math.round(rounded)) < 0.01) return String(Math.round(rounded));
  const whole = Math.floor(rounded);
  const frac = rounded - whole;
  const fractions: [number, string][] = [[0.125, "⅛"], [0.25, "¼"], [0.375, "⅜"], [0.5, "½"], [0.625, "⅝"], [0.75, "¾"], [0.875, "⅞"]];
  const match = fractions.find(([value]) => Math.abs(frac - value) < 0.01);
  if (match) return `${whole > 0 ? whole : ""}${match[1]}`;
  return String(rounded);
}

function formatUnitQty(qty: number, unit: string): string {
  const u = unit.toLowerCase();
  if (u === "each" || u === "clove") return `${formatQty(qty)} ${qty === 1 ? (u === "clove" ? "clove" : "") : u === "each" ? "" : u + "s"}`.trim();
  return `${formatQty(qty)} ${unit}`;
}

/** Friendly short beep for timers, with a safe fallback when audio is blocked. */
function playDing(): void {
  try {
    const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    const context = new AudioCtor();
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.7);
    osc.connect(gain).connect(context.destination);
    osc.start();
    osc.stop(context.currentTime + 0.75);
    window.setTimeout(() => void context.close().catch(() => {}), 1000);
  } catch {
    // Audio is a nice-to-have; the visual timer and toast still work.
  }
}

function clockLabel(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function guessAisle(name: string): string {
  const n = name.toLowerCase();
  if (/frozen/.test(n)) return "Frozen";
  if (/canned|beans|lentils|tomato|broth|coconut/.test(n)) return "Canned goods";
  if (/rice|oats|oatmeal|noodle|pasta|granola|bread|tortilla/.test(n)) return "Grains";
  if (/egg|milk|yogurt|cheese|tofu|butter/.test(n)) return "Dairy";
  if (/banana|lime|lemon|onion|carrot|potato|cucumber|spinach|berr|garlic|pepper|lettuce|avocado/.test(n)) return "Produce";
  if (/peanut|honey|syrup|jam/.test(n)) return "Spreads";
  if (/oil/.test(n)) return "Oils";
  if (/cumin|curry|cinnamon|salt|spice|oregano|paprika/.test(n)) return "Spices";
  if (/salsa|soy|tamari|mayo|ketchup|mustard|vinegar/.test(n)) return "Condiments";
  if (/tuna|salmon/.test(n)) return "Canned goods";
  return "Other";
}

function parseIngredientLines(text: string): Ingredient[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(\d+(?:\.\d+)?|\d+\/\d+)\s+(\S+)\s+(.+)$/);
      if (!match) return { name: line, qty: 1, unit: "each", aisle: guessAisle(line) };
      let qty = Number(match[1]);
      if (match[1].includes("/")) {
        const [num, den] = match[1].split("/").map(Number);
        qty = den ? num / den : 1;
      }
      if (!Number.isFinite(qty) || qty <= 0) qty = 1;
      const name = match[3].trim();
      return { name, qty, unit: match[2].toLowerCase(), aisle: guessAisle(name) };
    })
    .filter((item) => item.name);
}

function ingredientLines(recipe: Recipe): string {
  return recipe.ingredients.map((item) => `${formatQty(item.qty)} ${item.unit} ${item.name}`).join("\n");
}

/* ================================ PAGE =============================== */

export default function FoodPage() {
  useDocumentTitle("Food");
  const { toast } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") as FoodTab | null;
  const tab: FoodTab = rawTab && ["plan", "grocery", "pantry", "recipes", "tips"].includes(rawTab) ? rawTab : "plan";

  const { data, loading, error, reload } = useApi<{ data: Partial<FoodState> | null; updatedAt: string | null }>("/api/state/food");
  const [state, setState] = useState<FoodState | null>(null);
  const stateRef = useRef<FoodState | null>(null);
  const initialized = useRef(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const [form, setForm] = useState<{ days: number; mealsPerDay: number; diet: Diet | "none"; allergies: string; equipment: Equipment[]; batchCook: boolean }>({
    days: 7, mealsPerDay: 3, diet: "none", allergies: "", equipment: ["microwave", "mini_fridge", "hot_plate"], batchCook: true,
  });
  const [formError, setFormError] = useState("");
  const [generating, setGenerating] = useState(false);

  // Pantry + fridge
  const [pantryModal, setPantryModal] = useState<{ open: boolean; editing: PantryItem | null }>({ open: false, editing: null });
  const now = useNow(60_000);
  const [fridgeInput, setFridgeInput] = useState("");
  const [fridgeItems, setFridgeItems] = useState<string[]>([]);
  const [fridgeError, setFridgeError] = useState("");
  const [fridgeSearched, setFridgeSearched] = useState(false);

  // Grocery custom add
  const [extraName, setExtraName] = useState("");
  const [extraQty, setExtraQty] = useState("1");
  const [extraUnit, setExtraUnit] = useState("each");
  const [extraError, setExtraError] = useState("");

  // Swap + recipes + cook mode
  const [swapIndex, setSwapIndex] = useState<number | null>(null);
  const [recipeModal, setRecipeModal] = useState<{ open: boolean; editing: Recipe | null }>({ open: false, editing: null });
  const [resetOpen, setResetOpen] = useState(false);
  const [planNotice, setPlanNotice] = useState<string | null>(null);
  const [cookRecipe, setCookRecipe] = useState<Recipe | null>(null);
  const [recipeQuery, setRecipeQuery] = useState("");
  const [recipeMeal, setRecipeMeal] = useState<"all" | Recipe["mealType"]>("all");
  const [recipeSort, setRecipeSort] = useState<"name" | "steps" | "quickest" | "cheapest">("name");
  const [recipeLimit, setRecipeLimit] = useState(24);

  const applyState = useCallback((next: FoodState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const persist = useCallback(async (next: FoodState, successMessage?: string) => {
    applyState(next);
    setSaveState("saving");
    try {
      const result = await api<{ queued?: boolean; offline?: boolean; xpAwarded?: number }>("/api/state/food", { method: "PUT", body: { data: next } });
      setSaveState("saved");
      if (result?.queued) {
        toast("Saved on this device. It will sync when you reconnect.", "info");
      } else {
        if (successMessage) toast(successMessage, "success");
        if (result?.xpAwarded) toast(`+${result.xpAwarded} XP for planning meals this week.`, "success");
      }
    } catch (err) {
      setSaveState("error");
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    }
  }, [applyState, toast]);

  const mutate = useCallback((updater: (current: FoodState) => FoodState, successMessage?: string) => {
    const current = stateRef.current;
    if (!current) return;
    const next = updater(current);
    void persist(next, successMessage);
  }, [persist]);

  // Load once from the server. A saved plan may point to recipes that were
  // removed from the catalog; repair those slots before the plan is shown.
  useEffect(() => {
    if (initialized.current || !data) return;
    initialized.current = true;
    const loaded = normalizeFoodState(data.data);
    const builtIns = getBuiltInRecipes();
    const builtInIdSet = new Set(builtIns.map((recipe) => recipe.id));
    const repaired = repairSavedPlan(loaded.plan, builtIns, builtInIdSet, loaded.customRecipes, loaded.planConfig);
    const hasRepairs = repaired.replaced + repaired.removed > 0;
    const next: FoodState = hasRepairs ? { ...loaded, plan: repaired.plan } : loaded;
    applyState(next);
    setSaveState("saved");
    setForm({
      days: loaded.planConfig.days,
      mealsPerDay: loaded.planConfig.mealsPerDay,
      diet: loaded.planConfig.diets[0] ?? "none",
      allergies: loaded.planConfig.allergies.join(", "),
      equipment: loaded.planConfig.equipment.length > 0 ? loaded.planConfig.equipment : ["full_kitchen"],
      batchCook: loaded.planConfig.batchCook,
    });
    if (hasRepairs) {
      const message = planRepairMessage(repaired.replaced, repaired.removed);
      setPlanNotice(message);
      void persist(next, message);
    }
  }, [data, applyState, persist]);

  const setTab = (next: FoodTab) => {
    setSearchParams(next === "plan" ? {} : { tab: next }, { replace: true });
  };

  const builtInRecipes = useMemo(() => getBuiltInRecipes(), []);
  const builtInIds = useMemo(() => new Set(builtInRecipes.map((recipe) => recipe.id)), [builtInRecipes]);

  const allRecipes = useMemo(
    () => buildAvailableRecipes(builtInRecipes, builtInIds, state?.customRecipes ?? []),
    [builtInRecipes, builtInIds, state?.customRecipes],
  );

  const recipeMap = useMemo(() => new Map(allRecipes.map((recipe) => [recipe.id, recipe])), [allRecipes]);

  const filteredRecipes = useMemo(() => {
    const query = recipeQuery.trim().toLowerCase();
    let list = allRecipes;
    if (recipeMeal !== "all") list = list.filter((recipe) => recipe.mealType === recipeMeal);
    if (query) {
      list = list.filter(
        (recipe) =>
          recipe.name.toLowerCase().includes(query) ||
          recipe.description.toLowerCase().includes(query) ||
          recipe.tags.some((tag) => tag.toLowerCase().includes(query)) ||
          recipe.ingredients.some((item) => item.name.toLowerCase().includes(query)),
      );
    }
    const sorted = [...list];
    if (recipeSort === "steps") sorted.sort((a, b) => b.steps.length - a.steps.length || a.name.localeCompare(b.name));
    else if (recipeSort === "quickest") sorted.sort((a, b) => a.prepMinutes + a.cookMinutes - (b.prepMinutes + b.cookMinutes) || a.name.localeCompare(b.name));
    else if (recipeSort === "cheapest") sorted.sort((a, b) => a.costPerServing - b.costPerServing || a.name.localeCompare(b.name));
    else sorted.sort((a, b) => a.name.localeCompare(b.name));
    return sorted;
  }, [allRecipes, recipeQuery, recipeMeal, recipeSort]);

  const visibleRecipes = filteredRecipes.slice(0, recipeLimit);
  const openRandomRecipe = () => {
    const pool = filteredRecipes.length > 0 ? filteredRecipes : allRecipes;
    if (pool.length === 0) return;
    setCookRecipe(pool[Math.floor(Math.random() * pool.length)]);
  };

  const plan = state?.plan ?? [];
  const config = state?.planConfig ?? defaultConfig();
  const pantry = state?.pantry ?? [];

  const validPlan = useMemo(() => plan.filter((slot) => recipeMap.has(slot.recipeId)), [plan, recipeMap]);

  const planStats = useMemo(() => {
    let cost = 0;
    const seenBatches = new Set<string>();
    let batchCount = 0;
    for (const slot of validPlan) {
      const recipe = recipeMap.get(slot.recipeId)!;
      if (slot.batchId) {
        if (seenBatches.has(slot.batchId)) continue;
        seenBatches.add(slot.batchId);
        batchCount += 1;
        cost += recipe.costPerServing * recipe.yieldServings;
      } else {
        cost += recipe.costPerServing;
      }
    }
    const cookSessions = batchCount + validPlan.filter((slot) => !slot.batchId).length;
    return { meals: validPlan.length, cost, batchCount, cookSessions };
  }, [validPlan, recipeMap]);

  const batchGroups = useMemo(() => {
    const groups = new Map<string, { batchId: string; recipeId: string; slots: MealSlot[] }>();
    for (const slot of plan) {
      if (!slot.batchId) continue;
      const existing = groups.get(slot.batchId);
      if (existing) existing.slots.push(slot);
      else groups.set(slot.batchId, { batchId: slot.batchId, recipeId: slot.recipeId, slots: [slot] });
    }
    return [...groups.values()].filter((group) => group.slots.length >= 2 || group.slots.some((slot) => (recipeMap.get(slot.recipeId)?.yieldServings ?? 0) >= 3));
  }, [plan, recipeMap]);

  const soonPantry = useMemo(() => useFirst(pantry, now, 5), [pantry, now]);

  const groceryItems = useMemo(() => {
    const base = buildGroceryList(plan, allRecipes, pantry);
    const merged = new Map<string, GroceryItem>();
    for (const item of base) merged.set(groceryKey(item), { ...item });
    for (const extra of state?.extraGroceries ?? []) {
      const key = groceryKey(extra);
      const existing = merged.get(key);
      if (existing) existing.qty = Math.round((existing.qty + extra.qty) * 100) / 100;
      else merged.set(key, { name: extra.name, qty: extra.qty, unit: extra.unit, aisle: extra.aisle || "Other", checked: false, fromRecipes: [] });
    }
    return [...merged.values()];
  }, [plan, allRecipes, pantry, state?.extraGroceries]);

  const checkedMap = state?.checkedGroceries ?? {};
  const groceryRemaining = groceryItems.filter((item) => !checkedMap[groceryKey(item)]).length;

  /* --------------------------- Meal plan --------------------------- */

  const generatePlan = async () => {
    setFormError("");
    const days = Math.min(7, Math.max(1, Math.round(form.days)));
    const mealsPerDay = Math.min(3, Math.max(1, Math.round(form.mealsPerDay)));
    const equipment = form.equipment;
    const diets: Diet[] = form.diet === "none" ? [] : [form.diet];
    const allergies = form.allergies.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean).slice(0, 12);
    if (equipment.length === 0) {
      setFormError("Pick at least one way you can cook or store food, like a microwave or a mini-fridge.");
      return;
    }
    const batchCook = form.batchCook;
    const pool = batchCook ? allRecipes : allRecipes.filter((recipe) => recipe.yieldServings < 3);
    setGenerating(true);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 180));
      const seed = (Date.now() % 100000) + 1;
      let slots = generateMealPlan({ days, mealsPerDay, diets, allergies, equipment, recipes: pool, seed });
      if (slots.length === 0 && pool.length !== allRecipes.length) {
        // Single-serving pool was too small for these filters; fall back to full pool.
        slots = generateMealPlan({ days, mealsPerDay, diets, allergies, equipment, recipes: allRecipes, seed });
      }
      if (slots.length === 0) {
        setFormError("No recipes fit those filters yet. Remove an allergy, pick more equipment, or add your own recipe.");
        toast("No recipes matched those filters.", "info");
        return;
      }
      const nextConfig: PlanConfig = { days, mealsPerDay, diets, allergies, equipment, batchCook, seed };
      const cleanChecked: Record<string, boolean> = {};
      setPlanNotice(null);
      mutate((current) => ({ ...current, plan: slots, planConfig: nextConfig, checkedGroceries: {} }), `Plan ready: ${slots.length} meals. Grocery list updated.`);
    } catch (err) {
      const message = errorMessage(err);
      setFormError(message || "Could not build a plan. Try again.");
    } finally {
      setGenerating(false);
    }
  };

  const toggleEquipment = (value: Equipment) => {
    setFormError("");
    setForm((current) => ({ ...current, equipment: current.equipment.includes(value) ? current.equipment.filter((item) => item !== value) : [...current.equipment, value] }));
  };

  const applySwap = (recipe: Recipe) => {
    if (swapIndex === null) return;
    const index = swapIndex;
    setSwapIndex(null);
    mutate((current) => ({
      ...current,
      plan: current.plan.map((slot, i) => (i === index ? { ...slot, recipeId: recipe.id, servings: 1, batchId: undefined } : slot)),
    }), `Swapped to ${recipe.name}.`);
  };

  const removeSlot = (index: number) => {
    mutate((current) => ({ ...current, plan: current.plan.filter((_, i) => i !== index) }));
  };

  const toggleGrocery = (key: string) => {
    mutate((current) => ({ ...current, checkedGroceries: { ...current.checkedGroceries, [key]: !current.checkedGroceries[key] } }));
  };

  const clearChecks = () => {
    mutate((current) => ({ ...current, checkedGroceries: {} }), "Grocery checkmarks cleared.");
  };

  const addExtraGrocery = (event: React.FormEvent) => {
    event.preventDefault();
    const name = extraName.trim();
    const qty = Number(extraQty);
    if (!name) { setExtraError("Give the item a name, like “paper towels”."); return; }
    if (!Number.isFinite(qty) || qty <= 0 || qty > 999) { setExtraError("Enter a quantity between 0 and 999."); return; }
    setExtraError("");
    const unit = extraUnit.trim() || "each";
    const item: ExtraGrocery = { id: uid("gro"), name, qty, unit, aisle: guessAisle(name) };
    setExtraName("");
    setExtraQty("1");
    setExtraUnit("each");
    mutate((current) => ({ ...current, extraGroceries: [...current.extraGroceries, item] }), `Added ${name} to the list.`);
  };

  const removeExtraGrocery = (id: string) => {
    mutate((current) => ({ ...current, extraGroceries: current.extraGroceries.filter((item) => item.id !== id) }));
  };

  /* ----------------------------- Pantry ---------------------------- */

  const savePantryItem = (draft: { name: string; qty: number; unit: string; expiresAt: string | null }, editingId: string | null) => {
    if (editingId) {
      mutate((current) => ({ ...current, pantry: current.pantry.map((item) => (item.id === editingId ? { ...item, ...draft } : item)) }), "Pantry item updated.");
    } else {
      mutate((current) => ({ ...current, pantry: [...current.pantry, { id: uid("pan"), ...draft }] }), `${draft.name} added to your pantry.`);
    }
    setPantryModal({ open: false, editing: null });
  };

  const deletePantryItem = (id: string) => {
    mutate((current) => ({ ...current, pantry: current.pantry.filter((item) => item.id !== id) }), "Pantry item removed.");
  };

  const runFridgeSearch = (event?: React.FormEvent, override?: string) => {
    event?.preventDefault();
    const raw = override ?? fridgeInput;
    const items = raw.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean).slice(0, 20);
    if (items.length === 0) {
      setFridgeError("Type at least one ingredient, like “eggs, rice, black beans”.");
      setFridgeItems([]);
      setFridgeSearched(false);
      return;
    }
    setFridgeError("");
    if (override !== undefined) setFridgeInput(override);
    setFridgeItems(items);
    setFridgeSearched(true);
  };

  const fridgeResults = useMemo(() => (fridgeItems.length > 0 ? recipesFromFridge(fridgeItems, allRecipes).slice(0, 6) : []), [fridgeItems, allRecipes]);

  /* ---------------------------- Recipes ---------------------------- */

  const saveRecipe = (recipe: Recipe) => {
    const isBuiltIn = builtInIds.has(recipe.id);
    mutate((current) => {
      const existing = current.customRecipes.filter((item) => item.id !== recipe.id);
      return { ...current, customRecipes: [...existing, recipe] };
    }, isBuiltIn ? "Your edited version of this recipe is saved." : "Recipe saved to your library.");
    setRecipeModal({ open: false, editing: null });
  };

  const deleteRecipe = (recipe: Recipe) => {
    if (builtInIds.has(recipe.id)) {
      mutate((current) => ({ ...current, customRecipes: current.customRecipes.filter((item) => item.id !== recipe.id) }), "Recipe restored to the original built-in version.");
      return;
    }
    const current = stateRef.current;
    if (!current) return;
    const customRecipes = current.customRecipes.filter((item) => item.id !== recipe.id);
    const repaired = repairSavedPlan(current.plan, builtInRecipes, builtInIds, customRecipes, current.planConfig);
    const changed = repaired.replaced + repaired.removed > 0;
    const notice = changed ? planRepairMessage(repaired.replaced, repaired.removed, "deleted") : null;
    const next: FoodState = { ...current, customRecipes, plan: changed ? repaired.plan : current.plan };
    if (notice) setPlanNotice(notice);
    void persist(next, notice ?? "Recipe deleted from your library.");
  };

  const resetBuiltIns = () => {
    setResetOpen(false);
    mutate((current) => ({ ...current, customRecipes: current.customRecipes.filter((recipe) => !builtInIds.has(recipe.id)) }), "Built-in recipes restored to the originals.");
  };

  const hasOverrides = (state?.customRecipes ?? []).some((recipe) => builtInIds.has(recipe.id));

  /* ----------------------------- Render ---------------------------- */

  if (loading && !state) {
    return (
      <div>
        <div className="mb-6">
          <div className="skeleton h-4 w-28" />
          <div className="skeleton mt-3 h-12 w-80 max-w-full" />
        </div>
        <LoadingState rows={3} label="Loading your kitchen" />
      </div>
    );
  }
  if (error && !state) {
    return (
      <div>
        <PageHeader eyebrow="Life skills" title="Eat well for less." />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!state) return null;

  const tabItems = [
    { id: "plan" as const, label: "Meal plan", icon: <CalendarDays className="h-3.5 w-3.5" />, count: planStats.meals || undefined },
    { id: "grocery" as const, label: "Grocery list", icon: <ShoppingCart className="h-3.5 w-3.5" />, count: groceryRemaining || undefined },
    { id: "pantry" as const, label: "Pantry & fridge", icon: <Archive className="h-3.5 w-3.5" />, count: pantry.length || undefined },
    { id: "recipes" as const, label: "Recipes", icon: <Utensils className="h-3.5 w-3.5" /> },
    { id: "tips" as const, label: "Dorm tips", icon: <Lightbulb className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="animate-fade-up">
      <PageHeader
        eyebrow="Life skills"
        title="Eat well for less."
        description="Cheap, filling meals built from staples like rice, beans, oats, eggs, and frozen vegetables. Plan your week, make one grocery list, track what you already have, and cook from step-by-step cards."
        actions={
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted" role="status" aria-live="polite">
            {saveState === "saving" ? <><span className="h-2 w-2 animate-pulse rounded-full bg-warning" /> Saving…</> : saveState === "error" ? <><span className="h-2 w-2 rounded-full bg-danger" /> Not saved — we’ll retry on your next change</> : <><Check className="h-3.5 w-3.5 text-success" /> Saved to your account</>}
          </span>
        }
      />

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={tabItems} value={tab} onChange={setTab} ariaLabel="Food sections" />
      </div>

      {tab === "plan" && (
        <div>
          {planNotice && (
            <InlineNotice tone="info" className="mb-4" action={<button type="button" onClick={() => setPlanNotice(null)} className="text-xs font-semibold text-primary underline underline-offset-2">Dismiss</button>}>
              {planNotice}
            </InlineNotice>
          )}
          <div className="grid gap-5 xl:grid-cols-12">
          {/* ------------------------- Plan builder ------------------------ */}
          <Card className="p-5 sm:p-6 xl:col-span-4">
            <p className="section-label">Plan builder</p>
            <h2 className="mt-1 font-display text-[2rem] leading-none text-ink">What’s your week look like?</h2>
            <p className="mt-2 text-xs leading-relaxed text-muted">Tell Blue Book what you can cook with and what you can eat. Recipes are picked from cheap staples, and big-batch recipes are favored so you cook less often.</p>

            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Days to plan" htmlFor="plan-days">
                  <Select id="plan-days" value={form.days} onChange={(event) => setForm((current) => ({ ...current, days: Number(event.target.value) }))}>
                    {[1, 2, 3, 4, 5, 6, 7].map((value) => <option key={value} value={value}>{value} {value === 1 ? "day" : "days"}</option>)}
                  </Select>
                </Field>
                <Field label="Meals per day" htmlFor="plan-meals">
                  <Select id="plan-meals" value={form.mealsPerDay} onChange={(event) => setForm((current) => ({ ...current, mealsPerDay: Number(event.target.value) }))}>
                    <option value={1}>1 · breakfast</option>
                    <option value={2}>2 · breakfast + lunch</option>
                    <option value={3}>3 · all meals</option>
                  </Select>
                </Field>
              </div>
              <p className="rounded-xl bg-paper/70 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
                That’s <strong className="font-semibold text-ink">{pluralize(form.days * form.mealsPerDay, "meal")}</strong> across {pluralize(form.days, "day")}. A 7-day, 3-meal plan makes 21 meals and usually costs less than a few takeout orders.
              </p>

              <Field label="Diet" htmlFor="plan-diet" hint="Recipes must fit this diet. Choose “No diet filter” to see everything.">
                <Select id="plan-diet" value={form.diet} onChange={(event) => setForm((current) => ({ ...current, diet: event.target.value as Diet | "none" }))}>
                  {DIET_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </Select>
              </Field>

              <Field label="Allergies or ingredients to avoid" htmlFor="plan-allergies" hint="Separate with commas, like “peanut, milk, gluten”. Recipes that list a matching ingredient are skipped." optional>
                <Input id="plan-allergies" value={form.allergies} onChange={(event) => setForm((current) => ({ ...current, allergies: event.target.value }))} placeholder="peanut, milk" />
              </Field>

              <fieldset>
                <legend className="label">What can you cook with?</legend>
                <div className="grid gap-2">
                  {EQUIPMENT_OPTIONS.map((option) => {
                    const active = form.equipment.includes(option.value);
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleEquipment(option.value)}
                        className={cn("flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition", active ? "border-primary/50 bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/30")}
                      >
                        <span className={cn("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border", active ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface")}>
                          {active && <Check className="h-3 w-3" aria-hidden="true" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[13px] font-semibold text-ink">{option.label}</span>
                          <span className="block text-[11px] leading-snug text-muted">{option.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <Switch checked={form.batchCook} onChange={(next) => setForm((current) => ({ ...current, batchCook: next }))} label="Batch-cook friendly" description="Prefer recipes that make 3+ servings so one cooking session covers several meals. Turn off to favor single-serving recipes." />

              {formError && <InlineNotice tone="danger">{formError}</InlineNotice>}

              <Button className="w-full" size="lg" loading={generating} icon={!generating ? <Sparkles className="h-4 w-4" /> : undefined} onClick={generatePlan}>
                {validPlan.length > 0 ? "Generate a fresh plan" : "Build my meal plan"}
              </Button>
              {validPlan.length > 0 && <p className="text-center text-[11px] leading-relaxed text-muted">This replaces the current plan. Your pantry and own recipes stay.</p>}
            </div>
          </Card>

          {/* --------------------------- Plan view -------------------------- */}
          <div className="min-w-0 space-y-5 xl:col-span-8">
            {validPlan.length === 0 ? (
              <EmptyState
                icon={<ChefHat className="h-6 w-6" />}
                title="Your week is a blank plate"
                description="Pick your days, meals, diet, and equipment, then build a plan. You’ll get a grocery list and batch-cook guide right away."
                action={<Button icon={<Sparkles className="h-4 w-4" />} loading={generating} onClick={generatePlan}>Build my meal plan</Button>}
              />
            ) : (
              <>
                {/* Summary strip */}
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="card-lemon p-4">
                    <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#12151f]/60">Meals planned</p>
                    <p className="mt-1 font-display text-4xl leading-none text-[#12151f]">{planStats.meals}</p>
                    <p className="mt-1 text-[11px] font-medium text-[#12151f]/65">{pluralize(config.days, "day")} · {config.diets.length ? config.diets[0].replace("_", " ") : "no diet filter"}</p>
                  </div>
                  <Card className="p-4">
                    <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted">Estimated groceries</p>
                    <p className="mt-1 font-display text-4xl leading-none text-ink">≈ ${planStats.cost.toFixed(2)}</p>
                    <p className="mt-1 text-[11px] leading-snug text-muted">Rough US estimate, before pantry items you already have.</p>
                  </Card>
                  <Card className="p-4">
                    <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-muted">Cook sessions</p>
                    <p className="mt-1 font-display text-4xl leading-none text-ink">{planStats.cookSessions}</p>
                    <p className="mt-1 text-[11px] leading-snug text-muted">{planStats.batchCount > 0 ? `${planStats.batchCount} big-batch ${planStats.batchCount === 1 ? "recipe" : "recipes"} cover leftovers.` : "Mostly single-serving recipes."}</p>
                  </Card>
                </div>

                {/* Filters summary + warnings */}
                {(config.allergies.length > 0 || config.equipment.some((item) => item === "microwave" && !config.equipment.includes("full_kitchen"))) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="font-semibold text-ink">Plan rules:</span>
                    {config.diets.map((diet) => <Pill key={diet} tone="primary">{diet.replace("_", " ")}</Pill>)}
                    {config.allergies.map((allergy) => <Pill key={allergy} tone="danger">No {allergy}</Pill>)}
                    {config.equipment.map((item) => <Pill key={item} tone="muted">{EQUIPMENT_OPTIONS.find((option) => option.value === item)?.label ?? item}</Pill>)}
                    {!config.batchCook && <Pill tone="muted">Single servings</Pill>}
                  </div>
                )}

                {/* Batch cook cards */}
                {batchGroups.length > 0 && (
                  <section aria-labelledby="batch-title">
                    <SectionTitle title={<span id="batch-title">Cook once, eat for days</span>} description="Each card is one cooking session. Portion into containers and follow the reheat note." />
                    <div className="grid gap-3 sm:grid-cols-2">
                      {batchGroups.map((group) => {
                        const recipe = recipeMap.get(group.recipeId);
                        if (!recipe) return null;
                        const days = Array.from(new Set(group.slots.map((slot) => slot.day)));
                        return (
                          <div key={group.batchId} className="rounded-2xl border border-line bg-paper/60 p-4">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-primary">One batch · {group.slots.length} meals</p>
                                <h3 className="mt-0.5 text-sm font-bold leading-snug text-ink">{recipe.name}</h3>
                              </div>
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lemon text-[#12151f]"><Snowflake className="h-4 w-4" aria-hidden="true" /></span>
                            </div>
                            <p className="mt-2 text-xs leading-relaxed text-muted">{MEAL_LABEL[group.slots[0].meal] ?? "Meal"} on {days.map((day) => planDayLabel(day)).join(", ")}.</p>
                            <p className="mt-2 text-xs leading-relaxed text-ink/80"><strong className="font-semibold">Store:</strong> {recipe.storage}</p>
                            <p className="mt-1 text-xs leading-relaxed text-ink/80"><strong className="font-semibold">Reheat:</strong> {recipe.reheat}</p>
                            <div className="mt-3 flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-muted">{formatUnitQty(recipe.yieldServings, "each")} servings · {recipe.prepMinutes + recipe.cookMinutes} min</span>
                              <button type="button" onClick={() => setCookRecipe(recipe)} className="btn-secondary btn-sm"><Play className="h-3 w-3" aria-hidden="true" /> Cook mode</button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Day-by-day plan */}
                <section aria-labelledby="plan-title">
                  <SectionTitle title={<span id="plan-title">Your plan, day by day</span>} description="Swap or remove any meal. Changes update your grocery list automatically." />
                  <div className="space-y-3">
                    {Array.from({ length: Math.max(config.days, ...plan.map((slot) => slot.day + 1)) }).map((_, dayIndex) => {
                      const daySlots = plan.map((slot, index) => ({ slot, index })).filter(({ slot }) => slot.day === dayIndex);
                      return (
                        <Card key={dayIndex} className="overflow-hidden">
                          <div className="flex items-center justify-between gap-3 border-b border-line bg-paper/50 px-4 py-2.5 sm:px-5">
                            <div className="flex items-center gap-2.5">
                              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-line bg-surface text-xs font-bold text-ink">{dayIndex + 1}</span>
                              <div>
                                <p className="text-sm font-bold leading-tight text-ink">{dayIndex === 0 ? "Today" : dayIndex === 1 ? "Tomorrow" : formatDate(new Date(`${todayIso(dayIndex)}T12:00:00`), { weekday: "long" })}</p>
                                <p className="text-[11px] text-muted">{planDayLabel(dayIndex)}</p>
                              </div>
                            </div>
                            <span className="text-[11px] font-semibold text-muted">{pluralize(daySlots.length, "meal")}</span>
                          </div>
                          {daySlots.length === 0 ? (
                            <p className="px-4 py-4 text-sm text-muted sm:px-5">Nothing planned for this day. Swap in a meal or generate a fresh plan.</p>
                          ) : (
                            <ul className="divide-y divide-line/70">
                              {daySlots.map(({ slot, index }) => {
                                const recipe = recipeMap.get(slot.recipeId);
                                if (!recipe) {
                                  return (
                                    <li key={index} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                                      <p className="text-sm text-muted">This recipe is no longer in your library.</p>
                                      <button type="button" onClick={() => removeSlot(index)} className="btn-secondary btn-sm">Remove</button>
                                    </li>
                                  );
                                }
                                return (
                                  <li key={index} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-paper text-base" aria-hidden="true">{MEAL_ICON[slot.meal] ?? "🍽️"}</span>
                                    <div className="min-w-0 flex-1">
                                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">{MEAL_LABEL[slot.meal] ?? "Meal"}</p>
                                      <button type="button" onClick={() => setCookRecipe(recipe)} className="mt-0.5 text-left text-sm font-bold leading-snug text-ink underline-offset-2 hover:text-primary hover:underline">
                                        {recipe.name}
                                      </button>
                                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                                        <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" /> {recipe.prepMinutes + recipe.cookMinutes} min</span>
                                        <span>≈ ${recipe.costPerServing.toFixed(2)}/serving</span>
                                        {slot.batchId && <Pill tone="lemon" className="!py-0 !text-[10px]">Batch leftovers</Pill>}
                                        {recipe.equipment.includes("no_cook") && <Pill tone="muted" className="!py-0 !text-[10px]">No-cook</Pill>}
                                      </p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-0.5">
                                      <button type="button" onClick={() => setCookRecipe(recipe)} className="btn-icon h-8 w-8" aria-label={`Open cook mode for ${recipe.name}`} title="Cook mode"><Play className="h-3.5 w-3.5" /></button>
                                      <button type="button" onClick={() => setSwapIndex(index)} className="btn-icon h-8 w-8" aria-label={`Swap ${recipe.name}`} title="Swap meal"><ArrowLeftRight className="h-3.5 w-3.5" /></button>
                                      <button type="button" onClick={() => removeSlot(index)} className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Remove ${recipe.name} from ${MEAL_LABEL[slot.meal] ?? "meal"}`} title="Remove meal"><Trash2 className="h-3.5 w-3.5" /></button>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </Card>
                      );
                    })}
                  </div>
                </section>

                <InlineNotice tone="mock">
                  <strong className="font-semibold">About the prices:</strong> costs are rough US grocery estimates per serving, not live store prices. Pantry subtraction only matches the same ingredient and unit, and it never guesses cup-to-gram conversions.
                </InlineNotice>
              </>
            )}
          </div>
          </div>
        </div>
      )}

      {tab === "grocery" && (
        <div className="grid gap-5 xl:grid-cols-12">
          <div className="space-y-5 xl:col-span-8">
            {groceryItems.length === 0 ? (
              <EmptyState
                icon={<ShoppingCart className="h-6 w-6" />}
                title="Nothing on the list yet"
                description="Build a meal plan first. Blue Book merges duplicate ingredients across recipes and subtracts what’s already in your pantry."
                action={<Button icon={<Sparkles className="h-4 w-4" />} onClick={() => setTab("plan")}>Go to meal plan</Button>}
              />
            ) : (
              <>
                <Card className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="section-label">Grocery list</p>
                      <h2 className="mt-0.5 font-display text-3xl leading-none text-ink">{groceryRemaining === 0 ? "All checked off" : `${pluralize(groceryRemaining, "item")} left`}</h2>
                      <p className="mt-1 text-xs text-muted">{groceryItems.length} total · built from your {pluralize(planStats.meals, "planned meal")}, minus pantry items.</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={clearChecks} disabled={Object.values(checkedMap).every((value) => !value)}>Clear checks</Button>
                      <Button variant="secondary" size="sm" icon={<ShoppingCart className="h-3.5 w-3.5" />} onClick={() => setTab("pantry")}>Pantry</Button>
                    </div>
                  </div>
                  <div className="mt-4">
                    <ProgressBar value={groceryItems.length === 0 ? 0 : ((groceryItems.length - groceryRemaining) / groceryItems.length) * 100} label="Grocery list progress" tone="success" />
                  </div>
                </Card>

                {["Produce", "Dairy", "Grains", "Canned goods", "Frozen", "Refrigerated", "Bakery", "Spreads", "Oils", "Spices", "Condiments", "Other"]
                  .map((aisle) => ({ aisle, items: groceryItems.filter((item) => (item.aisle || "Other") === aisle) }))
                  .filter((group) => group.items.length > 0)
                  .map((group) => (
                    <Card key={group.aisle} className="overflow-hidden">
                      <div className="flex items-center justify-between border-b border-line bg-paper/50 px-4 py-2.5 sm:px-5">
                        <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">{group.aisle}</h3>
                        <span className="text-[11px] font-semibold text-muted">{group.items.length}</span>
                      </div>
                      <ul className="divide-y divide-line/70">
                        {group.items.map((item) => {
                          const key = groceryKey(item);
                          const checked = Boolean(checkedMap[key]);
                          return (
                            <li key={key} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                aria-label={`${checked ? "Uncheck" : "Check off"} ${item.name}`}
                                onClick={() => toggleGrocery(key)}
                                className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition", checked ? "border-success bg-success text-white" : "border-line bg-surface hover:border-primary")}
                              >
                                {checked && <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />}
                              </button>
                              <div className="min-w-0 flex-1">
                                <p className={cn("text-sm leading-snug", checked ? "text-muted line-through" : "font-semibold text-ink")}>
                                  <span className="mr-1.5 font-bold tabular-nums text-primary">{formatUnitQty(item.qty, item.unit)}</span>
                                  {item.name}
                                </p>
                                {item.fromRecipes && item.fromRecipes.length > 0 && (
                                  <p className="mt-0.5 text-[11px] leading-snug text-muted">For {item.fromRecipes.slice(0, 3).join(", ")}{item.fromRecipes.length > 3 ? ` +${item.fromRecipes.length - 3} more` : ""}</p>
                                )}
                              </div>
                              {(state.extraGroceries ?? []).some((extra) => groceryKey(extra) === key) && (
                                <button
                                  type="button"
                                  className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger"
                                  aria-label={`Remove added item ${item.name}`}
                                  title="Remove added item"
                                  onClick={() => {
                                    const extra = state.extraGroceries.find((entry) => groceryKey(entry) === key);
                                    if (extra) removeExtraGrocery(extra.id);
                                  }}
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </Card>
                  ))}
              </>
            )}
          </div>

          <aside className="space-y-5 xl:col-span-4">
            <Card className="p-5">
              <h2 className="text-[15px] font-bold text-ink">Add your own item</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">For things a recipe won’t list, like paper towels or dish soap. It stays on the list until you delete it.</p>
              <form onSubmit={addExtraGrocery} className="mt-3 space-y-3" noValidate>
                <Field label="Item" htmlFor="extra-name" error={extraError}>
                  <Input id="extra-name" value={extraName} onChange={(event) => { setExtraName(event.target.value); setExtraError(""); }} placeholder="Paper towels" maxLength={80} invalid={Boolean(extraError)} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Qty" htmlFor="extra-qty">
                    <Input id="extra-qty" type="number" inputMode="decimal" min="0.1" step="any" value={extraQty} onChange={(event) => setExtraQty(event.target.value)} />
                  </Field>
                  <Field label="Unit" htmlFor="extra-unit">
                    <Input id="extra-unit" list="food-units" value={extraUnit} onChange={(event) => setExtraUnit(event.target.value)} placeholder="each" />
                  </Field>
                </div>
                <datalist id="food-units">{UNIT_SUGGESTIONS.map((unit) => <option key={unit} value={unit} />)}</datalist>
                <Button type="submit" variant="secondary" className="w-full" icon={<Plus className="h-4 w-4" />}>Add to grocery list</Button>
              </form>
            </Card>

            <Card className="p-5">
              <p className="section-label">How this list is made</p>
              <ul className="mt-2 space-y-2 text-xs leading-relaxed text-muted">
                <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Same ingredient + unit across recipes are merged into one line.</li>
                <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Pantry quantities with the same unit are subtracted automatically.</li>
                <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Checkmarks save as you tap, so the list is the same on your phone later.</li>
                <li className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" /> Change a meal in the plan and the list updates itself.</li>
              </ul>
            </Card>
          </aside>
        </div>
      )}

      {tab === "pantry" && (
        <div className="space-y-6">
          <div className="grid gap-5 xl:grid-cols-12">
            <div className="space-y-5 xl:col-span-7">
              {/* Use these first */}
              <Card className="p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="section-label">Use these first</p>
                    <h2 className="mt-1 font-display text-[2rem] leading-none text-ink">Before it goes bad.</h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted">Pantry items expiring in the next 5 days or already past their date, soonest first. “Best by” dates are a quality guide; use your senses too.</p>
                  </div>
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-lemon text-[#12151f]"><Timer className="h-5 w-5" aria-hidden="true" /></span>
                </div>
                {soonPantry.length === 0 ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-4 text-sm leading-relaxed text-muted">
                    {pantry.length === 0 ? "No pantry items yet. Add what’s in your fridge or shelf, with dates, and Blue Book will remind you what to eat first." : "Nothing is close to expiring in the next 5 days. You’re in good shape."}
                  </div>
                ) : (
                  <ul className="mt-4 space-y-2">
                    {soonPantry.map((item) => {
                      const expiry = parseExpiry(item.expiresAt);
                      const days = expiry !== null ? Math.ceil((expiry.getTime() - startOfToday(now).getTime()) / 86_400_000) : null;
                      const expired = days !== null && days < 0;
                      return (
                        <li key={item.id} className={cn("flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-3", expired ? "border-danger/30 bg-danger/[0.05]" : "border-warning/35 bg-warning/[0.08]")}>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-ink">{item.name} <span className="font-medium text-muted">· {formatUnitQty(item.qty, item.unit)}</span></p>
                            <p className="mt-0.5 text-xs text-muted">
                              {days === null ? "No date" : expired ? `Expired ${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"} ago — check it, then toss if unsure` : days === 0 ? "Expires today" : days === 1 ? "Expires tomorrow" : `Expires in ${days} days`}
                              {item.expiresAt ? ` · ${formatDate(new Date(`${item.expiresAt.slice(0, 10)}T12:00:00`))}` : ""}
                            </p>
                          </div>
                          <span className={cn("rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider", expired ? "bg-danger/15 text-danger" : "bg-[#12151f] text-[#ffe45c]")}>{expired ? "Past date" : "Use soon"}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>

              {/* Pantry inventory */}
              <Card className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-[15px] font-bold text-ink">My pantry</h2>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{pantry.length === 0 ? "Track what you have so grocery lists don’t double-buy it." : `${pluralize(pantry.length, "item")} tracked. Quantities in the same unit are subtracted from your grocery list.`}</p>
                  </div>
                  <Button icon={<Plus className="h-4 w-4" />} onClick={() => setPantryModal({ open: true, editing: null })}>Add item</Button>
                </div>

                {pantry.length === 0 ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-6 text-center">
                    <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-lemon text-[#12151f]"><Archive className="h-5 w-5" aria-hidden="true" /></span>
                    <p className="text-sm font-bold text-ink">Your shelves are empty</p>
                    <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Add a few staples like rice, oats, eggs, or canned beans. Include an expiry date to see them in “Use these first”.</p>
                    <Button variant="secondary" size="sm" className="mt-3" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setPantryModal({ open: true, editing: null })}>Add your first item</Button>
                  </div>
                ) : (
                  <ul className="mt-4 divide-y divide-line/70">
                    {[...pantry].sort((a, b) => (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999") || a.name.localeCompare(b.name)).map((item) => {
                      const expiry = parseExpiry(item.expiresAt);
                      const days = expiry !== null ? Math.ceil((expiry.getTime() - startOfToday(now).getTime()) / 86_400_000) : null;
                      return (
                        <li key={item.id} className="flex items-center gap-3 py-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-paper text-muted"><Package className="h-4 w-4" aria-hidden="true" /></span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-ink">{item.name}</p>
                            <p className="text-xs text-muted">
                              {formatUnitQty(item.qty, item.unit)}
                              {item.expiresAt ? ` · ${days !== null && days < 0 ? `past date (${Math.abs(days)}d)` : days === 0 ? "expires today" : days !== null ? `expires in ${days}d` : "has date"}` : " · no date"}
                            </p>
                          </div>
                          <button type="button" className="btn-icon h-8 w-8" aria-label={`Edit ${item.name}`} title="Edit pantry item" onClick={() => setPantryModal({ open: true, editing: item })}><Pencil className="h-3.5 w-3.5" /></button>
                          <button type="button" className="btn-icon h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete ${item.name}`} title="Delete pantry item" onClick={() => deletePantryItem(item.id)}><Trash2 className="h-3.5 w-3.5" /></button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
            </div>

            {/* Fridge finder */}
            <aside className="space-y-5 xl:col-span-5">
              <Card className="card-ink p-5 sm:p-6">
                <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]"><Refrigerator className="h-3.5 w-3.5" aria-hidden="true" /> What’s in my fridge?</p>
                <h2 className="mt-1.5 font-display text-4xl leading-[1.02]">Tell us what you’ve got. We’ll find dinner.</h2>
                <p className="mt-2 text-sm leading-relaxed text-white/70">List a few ingredients you already own. Recipes that use the most of them float to the top, with what’s missing spelled out.</p>
                <form onSubmit={(event) => runFridgeSearch(event)} className="relative z-10 mt-4">
                  <label htmlFor="fridge-input" className="sr-only">Ingredients you have</label>
                  <textarea
                    id="fridge-input"
                    value={fridgeInput}
                    onChange={(event) => { setFridgeInput(event.target.value); setFridgeError(""); }}
                    placeholder="eggs, rice, canned black beans, frozen spinach"
                    className={cn("min-h-[84px] w-full rounded-xl border border-white/15 bg-white/10 px-3.5 py-3 text-sm text-white placeholder:text-white/40 focus:border-[#ffe45c] focus:outline-none focus:ring-2 focus:ring-[#ffe45c]/30", fridgeError && "border-[#ffb4a2]")}
                    aria-invalid={Boolean(fridgeError)}
                    aria-describedby="fridge-hint"
                  />
                  {fridgeError && <p className="mt-1.5 text-xs font-medium text-[#ffb4a2]" role="alert">{fridgeError}</p>}
                  <p id="fridge-hint" className="mt-1.5 text-[11px] text-white/45">Separate ingredients with commas. Pantry staples like salt, oil, and spices are assumed.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {["eggs, rice, black beans", "canned chickpeas, cucumber, lemon", "rolled oats, banana, milk", "frozen mixed vegetables, rice"].map((example) => (
                      <button key={example} type="button" onClick={() => runFridgeSearch(undefined, example)} className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[11px] font-medium text-white/75 transition hover:border-[#ffe45c]/50 hover:text-white">
                        {example}
                      </button>
                    ))}
                  </div>
                  <Button type="submit" variant="lemon" className="mt-3 w-full">Find recipes with these</Button>
                </form>
              </Card>

              {fridgeSearched && (
                <Card className="animate-fade-up p-5">
                  <h2 className="text-[15px] font-bold text-ink">{fridgeResults.length === 0 ? "No close matches yet" : `You can make ${pluralize(fridgeResults.length, "recipe")}`}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    {fridgeResults.length === 0 ? "Try adding a staple like rice, eggs, canned beans, oats, or tortillas." : "Ranked by how many of your ingredients each recipe uses. Check the missing list before you start."}
                  </p>
                  <ul className="mt-3 space-y-3">
                    {fridgeResults.map((result) => (
                      <li key={result.recipe.id} className="rounded-2xl border border-line bg-paper/50 p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-bold leading-snug text-ink">{result.recipe.name}</p>
                            <p className="mt-0.5 text-[11px] text-muted">{result.recipe.prepMinutes + result.recipe.cookMinutes} min · ≈ ${result.recipe.costPerServing.toFixed(2)}/serving · {result.recipe.yieldServings} servings</p>
                          </div>
                          <Pill tone="success" className="shrink-0">{result.matched.length}/{result.recipe.ingredients.length} on hand</Pill>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-muted"><strong className="font-semibold text-ink">You have:</strong> {result.matched.join(", ")}</p>
                        {result.missing.length > 0 && <p className="mt-1 text-xs leading-relaxed text-muted"><strong className="font-semibold text-ink">Still need:</strong> {result.missing.join(", ")}</p>}
                        <button type="button" onClick={() => setCookRecipe(result.recipe)} className="btn-primary btn-sm mt-3"><ChefHat className="h-3.5 w-3.5" aria-hidden="true" /> Cook this</button>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </aside>
          </div>
        </div>
      )}

      {tab === "recipes" && (
        <div>
          {hasOverrides && (
            <InlineNotice tone="info" className="mb-4" action={<Button variant="secondary" size="sm" onClick={() => setResetOpen(true)}>Reset built-ins</Button>}>
              You’ve edited some built-in recipes. Your versions are saved for this account; reset restores the originals.
            </InlineNotice>
          )}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted"><strong className="font-semibold text-ink">{allRecipes.length.toLocaleString()} recipes</strong> — {builtInRecipes.length.toLocaleString()} built in, {(state.customRecipes ?? []).filter((recipe) => !builtInIds.has(recipe.id)).length} of your own. Every one is editable.</p>
            <Button icon={<Plus className="h-4 w-4" />} onClick={() => setRecipeModal({ open: true, editing: null })}>Add a recipe</Button>
          </div>
          <div className="mb-4 rounded-2xl border border-line bg-surface p-3 sm:p-4">
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_160px_180px_auto]">
              <div>
                <label htmlFor="recipe-search" className="sr-only">Search recipes</label>
                <Input
                  id="recipe-search"
                  type="search"
                  value={recipeQuery}
                  onChange={(event) => { setRecipeQuery(event.target.value); setRecipeLimit(24); }}
                  placeholder={`Search ${allRecipes.length.toLocaleString()} recipes, ingredients, or cuisines`}
                />
              </div>
              <Select aria-label="Filter by meal" value={recipeMeal} onChange={(event) => { setRecipeMeal(event.target.value as "all" | Recipe["mealType"]); setRecipeLimit(24); }}>
                <option value="all">All meals</option>
                <option value="breakfast">Breakfast</option>
                <option value="lunch">Lunch</option>
                <option value="dinner">Dinner</option>
                <option value="snack">Snack</option>
              </Select>
              <Select aria-label="Sort recipes" value={recipeSort} onChange={(event) => { setRecipeSort(event.target.value as "name" | "steps" | "quickest" | "cheapest"); setRecipeLimit(24); }}>
                <option value="name">Sort: Name A–Z</option>
                <option value="steps">Sort: Most steps</option>
                <option value="quickest">Sort: Quickest</option>
                <option value="cheapest">Sort: Cheapest</option>
              </Select>
              <Button variant="secondary" icon={<Sparkles className="h-4 w-4" />} onClick={openRandomRecipe} disabled={filteredRecipes.length === 0}>Surprise me</Button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">Showing <strong className="font-semibold text-ink">{visibleRecipes.length.toLocaleString()}</strong> of <strong className="font-semibold text-ink">{filteredRecipes.length.toLocaleString()}</strong> matching recipes. Each added recipe has 8–10 detailed steps with timings, doneness cues, and storage notes. Added recipes share at most one main ingredient with each other, and obvious repeats inside one dish are skipped.</p>
          </div>
          {visibleRecipes.length === 0 ? (
            <EmptyState
              icon={<Utensils className="h-6 w-6" />}
              title="No recipes match that search"
              description="Try a shorter search, a different meal, or clear the filters to see the full library."
              action={<Button variant="secondary" onClick={() => { setRecipeQuery(""); setRecipeMeal("all"); setRecipeLimit(24); }}>Clear filters</Button>}
            />
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {visibleRecipes.map((recipe) => {
              const edited = (state.customRecipes ?? []).some((item) => item.id === recipe.id);
              return (
                <article key={recipe.id} className="card flex flex-col p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      <Pill tone="lemon">{MEAL_ICON[recipe.mealType]} {MEAL_LABEL[recipe.mealType]}</Pill>
                      {recipe.builtIn && <Pill tone="muted">Built-in</Pill>}
                      {edited && <Pill tone="primary">Edited by you</Pill>}
                      {!recipe.builtIn && !edited && <Pill tone="success">Your recipe</Pill>}
                    </div>
                    <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary">${recipe.costPerServing.toFixed(2)}/serving</span>
                  </div>
                  <h3 className="mt-3 text-[17px] font-bold leading-snug tracking-[-0.01em] text-ink">{recipe.name}</h3>
                  <p className="mt-1.5 line-clamp-3 flex-1 text-sm leading-relaxed text-muted">{recipe.description}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-muted">
                    <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" /> {recipe.prepMinutes + recipe.cookMinutes} min</span>
                    <span>{pluralize(recipe.yieldServings, "serving")}</span>
                    <span>{recipe.ingredients.length} ingredients</span>
                    <span>{recipe.steps.length} steps</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {recipe.diets.slice(0, 4).map((diet) => <span key={diet} className="rounded-full bg-paper px-2 py-0.5 text-[10px] font-semibold capitalize text-muted">{diet.replace("_", "-")}</span>)}
                    <span className="rounded-full bg-paper px-2 py-0.5 text-[10px] font-semibold text-muted">{equipmentLabel(recipe.equipment)}</span>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
                    <Button size="sm" icon={<Play className="h-3.5 w-3.5" />} onClick={() => setCookRecipe(recipe)}>Cook</Button>
                    <Button variant="secondary" size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setRecipeModal({ open: true, editing: recipe })}>Edit</Button>
                    {!recipe.builtIn && (
                      <button type="button" className="btn-icon ml-auto h-8 w-8 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete ${recipe.name}`} title="Delete recipe" onClick={() => deleteRecipe(recipe)}><Trash2 className="h-3.5 w-3.5" /></button>
                    )}
                    {recipe.builtIn && edited && (
                      <button type="button" onClick={() => deleteRecipe(recipe)} className="ml-auto text-[11px] font-semibold text-primary underline underline-offset-2">Restore original</button>
                    )}
                  </div>
                </article>
              );
            })}
              </div>
              {recipeLimit < filteredRecipes.length && (
                <div className="mt-5 flex flex-col items-center gap-1">
                  <Button variant="secondary" icon={<ChevronDown className="h-4 w-4" />} onClick={() => setRecipeLimit((value) => value + 24)}>Show 24 more recipes</Button>
                  <p className="text-xs text-muted">{(filteredRecipes.length - visibleRecipes.length).toLocaleString()} more matching recipes</p>
                </div>
              )}
            </>
          )}
          <p className="mt-5 text-center text-xs text-muted">Recipes are stored in your account (encrypted at rest) and available offline. Community recipe sharing is not part of Blue Book v1.</p>
        </div>
      )}

      {tab === "tips" && <DormTips onOpenRecipe={(recipe) => setCookRecipe(recipe)} recipes={allRecipes} />}

      {/* ----------------------------- Modals ---------------------------- */}
      <PantryModal
        open={pantryModal.open}
        editing={pantryModal.editing}
        onClose={() => setPantryModal({ open: false, editing: null })}
        onSave={savePantryItem}
      />

      <RecipeEditorModal
        open={recipeModal.open}
        editing={recipeModal.editing}
        onClose={() => setRecipeModal({ open: false, editing: null })}
        onSave={saveRecipe}
      />

      <ConfirmDialog open={resetOpen} onClose={() => setResetOpen(false)} onConfirm={resetBuiltIns} title="Restore built-in recipes?" confirmLabel="Restore originals" tone="primary">
        <p>Your edited versions of built-in recipes will be replaced with the original library versions. Recipes you added yourself are not touched.</p>
      </ConfirmDialog>

      {cookRecipe && <CookModal recipe={recipeMap.get(cookRecipe.id) ?? cookRecipe} onClose={() => setCookRecipe(null)} />}

      {swapIndex !== null && (
        <SwapModal
          open
          currentSlot={state.plan[swapIndex] ?? null}
          recipes={allRecipes}
          config={config}
          onClose={() => setSwapIndex(null)}
          onPick={applySwap}
        />
      )}
    </div>
  );
}

/* ----------------------------- Helpers ------------------------------ */

function equipmentLabel(equipment: Equipment[]): string {
  if (equipment.includes("full_kitchen")) return "Full kitchen";
  if (equipment.includes("no_cook")) return "No-cook";
  if (equipment.includes("microwave") && !equipment.includes("hot_plate")) return "Microwave";
  if (equipment.includes("hot_plate")) return "Stovetop";
  return "Easy prep";
}

function startOfToday(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function parseExpiry(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(`${value.slice(0, 10)}T23:59:59`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/* --------------------------- Pantry modal --------------------------- */

function PantryModal({
  open, editing, onClose, onSave,
}: {
  open: boolean;
  editing: PantryItem | null;
  onClose: () => void;
  onSave: (draft: { name: string; qty: number; unit: string; expiresAt: string | null }, editingId: string | null) => void;
}) {
  const [name, setName] = useState("");
  const [qty, setQty] = useState("1");
  const [unit, setUnit] = useState("each");
  const [expiresAt, setExpiresAt] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? "");
    setQty(editing ? String(editing.qty) : "1");
    setUnit(editing?.unit ?? "each");
    setExpiresAt(editing?.expiresAt ? editing.expiresAt.slice(0, 10) : "");
    setErrors({});
  }, [open, editing]);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Give this item a name, like “brown rice”.";
    if (name.trim().length > 80) next.name = "Keep the name under 80 characters.";
    const amount = Number(qty);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 9999) next.qty = "Enter a quantity above 0.";
    if (unit.trim().length > 24) next.unit = "Keep the unit short, like cup or can.";
    if (expiresAt && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) next.expiresAt = "Pick a valid date, or leave it blank.";
    if (Object.keys(next).length > 0) { setErrors(next); return; }
    onSave({ name: name.trim(), qty: Math.round(amount * 100) / 100, unit: unit.trim() || "each", expiresAt: expiresAt || null }, editing?.id ?? null);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit pantry item" : "Add to pantry"}
      description="Pantry items are subtracted from your grocery list when the ingredient and unit match."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="pantry-form">{editing ? "Save item" : "Add item"}</Button>
        </>
      }
    >
      <form id="pantry-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Item name" htmlFor="pantry-name" error={errors.name}>
          <Input id="pantry-name" value={name} onChange={(event) => { setName(event.target.value); setErrors((current) => ({ ...current, name: "" })); }} placeholder="brown rice" invalid={Boolean(errors.name)} maxLength={80} autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quantity" htmlFor="pantry-qty" error={errors.qty}>
            <Input id="pantry-qty" type="number" inputMode="decimal" min="0" step="any" value={qty} onChange={(event) => { setQty(event.target.value); setErrors((current) => ({ ...current, qty: "" })); }} invalid={Boolean(errors.qty)} />
          </Field>
          <Field label="Unit" htmlFor="pantry-unit" error={errors.unit}>
            <Input id="pantry-unit" list="pantry-units" value={unit} onChange={(event) => { setUnit(event.target.value); setErrors((current) => ({ ...current, unit: "" })); }} invalid={Boolean(errors.unit)} />
          </Field>
        </div>
        <datalist id="pantry-units">{UNIT_SUGGESTIONS.map((item) => <option key={item} value={item} />)}</datalist>
        <Field label="Use by date" htmlFor="pantry-expiry" error={errors.expiresAt} hint="Optional. Add it to see this item in “Use these first” as the date gets close.">
          <Input id="pantry-expiry" type="date" value={expiresAt} onChange={(event) => { setExpiresAt(event.target.value); setErrors((current) => ({ ...current, expiresAt: "" })); }} invalid={Boolean(errors.expiresAt)} />
        </Field>
      </form>
    </Modal>
  );
}

/* ------------------------- Recipe editor modal ---------------------- */

function RecipeEditorModal({
  open, editing, onClose, onSave,
}: {
  open: boolean;
  editing: Recipe | null;
  onClose: () => void;
  onSave: (recipe: Recipe) => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [mealType, setMealType] = useState<Recipe["mealType"]>("dinner");
  const [yieldServings, setYieldServings] = useState("2");
  const [cost, setCost] = useState("1.50");
  const [prep, setPrep] = useState("10");
  const [cook, setCook] = useState("15");
  const [storage, setStorage] = useState("");
  const [reheat, setReheat] = useState("");
  const [equipment, setEquipment] = useState<Equipment[]>(["microwave", "mini_fridge"]);
  const [diets, setDiets] = useState<Diet[]>([]);
  const [ingredientsText, setIngredientsText] = useState("");
  const [stepsText, setStepsText] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const isBuiltIn = Boolean(editing?.builtIn);

  useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? "");
    setDescription(editing?.description ?? "");
    setMealType(editing?.mealType ?? "dinner");
    setYieldServings(String(editing?.yieldServings ?? 2));
    setCost(editing ? String(editing.costPerServing) : "1.50");
    setPrep(String(editing?.prepMinutes ?? 10));
    setCook(String(editing?.cookMinutes ?? 15));
    setStorage(editing?.storage ?? "");
    setReheat(editing?.reheat ?? "");
    setEquipment(editing?.equipment?.length ? editing.equipment : ["microwave", "mini_fridge"]);
    setDiets(editing?.diets ?? []);
    setIngredientsText(editing ? ingredientLines(editing) : "");
    setStepsText(editing ? editing.steps.map((step) => step.text).join("\n") : "");
    setErrors({});
  }, [open, editing]);

  const toggle = <T,>(list: T[], value: T, setter: (next: T[]) => void) => {
    setter(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Give your recipe a name.";
    if (name.trim().length > 100) next.name = "Keep the name under 100 characters.";
    const servings = Number(yieldServings);
    if (!Number.isFinite(servings) || servings < 1 || servings > 12) next.yieldServings = "Servings must be between 1 and 12.";
    const costValue = Number(cost);
    if (!Number.isFinite(costValue) || costValue < 0 || costValue > 200) next.cost = "Enter a cost per serving between $0 and $200.";
    const prepValue = Number(prep);
    const cookValue = Number(cook);
    if (!Number.isFinite(prepValue) || prepValue < 0 || prepValue > 600) next.prep = "Prep time must be between 0 and 600 minutes.";
    if (!Number.isFinite(cookValue) || cookValue < 0 || cookValue > 600) next.cook = "Cook time must be between 0 and 600 minutes.";
    if (equipment.length === 0) next.equipment = "Pick at least one equipment option that can make this recipe.";
    const parsedIngredients = parseIngredientLines(ingredientsText);
    if (parsedIngredients.length === 0) next.ingredients = "Add at least one ingredient, one per line, like “2 cup rice”.";
    const steps = stepsText.split("\n").map((line) => line.trim()).filter(Boolean);
    if (steps.length === 0) next.steps = "Add at least one step, one per line.";
    if (Object.keys(next).length > 0) { setErrors(next); return; }

    const recipe: Recipe = {
      id: editing?.id ?? uid("rec"),
      name: name.trim(),
      description: description.trim() || "A recipe from my own kitchen.",
      mealType,
      diets,
      equipment,
      yieldServings: Math.round(servings),
      costPerServing: Math.round(costValue * 100) / 100,
      prepMinutes: Math.round(prepValue),
      cookMinutes: Math.round(cookValue),
      ingredients: parsedIngredients,
      steps: steps.map((text) => ({ text })),
      storage: storage.trim() || "Store leftovers in a sealed container in the fridge and eat within 3–4 days.",
      reheat: reheat.trim() || "Reheat until steaming hot all the way through.",
      tags: servings >= 3 ? ["batch", "my recipe"] : ["my recipe"],
      builtIn: isBuiltIn,
    };
    onSave(recipe);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? (isBuiltIn ? `Edit built-in recipe` : "Edit recipe") : "Add your own recipe"}
      description={isBuiltIn ? "Your edited version replaces the built-in one for your account. You can restore the original later." : "Keep it cheap and simple. Blue Book saves it to your library and uses it in plans when it fits the filters."}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="recipe-form">{editing ? "Save recipe" : "Add recipe"}</Button>
        </>
      }
    >
      <form id="recipe-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Recipe name" htmlFor="recipe-name" error={errors.name}>
          <Input id="recipe-name" value={name} onChange={(event) => { setName(event.target.value); setErrors((current) => ({ ...current, name: "" })); }} placeholder="Late-night rice and egg bowl" invalid={Boolean(errors.name)} maxLength={100} autoFocus />
        </Field>
        <Field label="Short description" htmlFor="recipe-description" optional>
          <textarea id="recipe-description" value={description} onChange={(event) => setDescription(event.target.value)} className="input min-h-[64px]" placeholder="Why you like it and when it’s handy." maxLength={400} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Meal type" htmlFor="recipe-meal">
            <Select id="recipe-meal" value={mealType} onChange={(event) => setMealType(event.target.value as Recipe["mealType"])}>
              {(["breakfast", "lunch", "dinner", "snack"] as const).map((item) => <option key={item} value={item}>{MEAL_LABEL[item]}</option>)}
            </Select>
          </Field>
          <Field label="Servings this makes" htmlFor="recipe-servings" error={errors.yieldServings} hint="3 or more counts as batch-cook friendly.">
            <Input id="recipe-servings" type="number" inputMode="numeric" min="1" max="12" step="1" value={yieldServings} onChange={(event) => { setYieldServings(event.target.value); setErrors((current) => ({ ...current, yieldServings: "" })); }} invalid={Boolean(errors.yieldServings)} />
          </Field>
          <Field label="Cost per serving (USD)" htmlFor="recipe-cost" error={errors.cost} hint="A rough guess is fine.">
            <Input id="recipe-cost" type="number" inputMode="decimal" min="0" step="0.05" value={cost} onChange={(event) => { setCost(event.target.value); setErrors((current) => ({ ...current, cost: "" })); }} invalid={Boolean(errors.cost)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Prep (min)" htmlFor="recipe-prep" error={errors.prep}>
              <Input id="recipe-prep" type="number" inputMode="numeric" min="0" max="600" value={prep} onChange={(event) => { setPrep(event.target.value); setErrors((current) => ({ ...current, prep: "" })); }} invalid={Boolean(errors.prep)} />
            </Field>
            <Field label="Cook (min)" htmlFor="recipe-cook" error={errors.cook}>
              <Input id="recipe-cook" type="number" inputMode="numeric" min="0" max="600" value={cook} onChange={(event) => { setCook(event.target.value); setErrors((current) => ({ ...current, cook: "" })); }} invalid={Boolean(errors.cook)} />
            </Field>
          </div>
        </div>

        <div>
          <p className="label">Equipment it can be made with</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {EQUIPMENT_OPTIONS.map((option) => (
              <Checkbox key={option.value} label={option.label} checked={equipment.includes(option.value)} onChange={() => { toggle(equipment, option.value, setEquipment); setErrors((current) => ({ ...current, equipment: "" })); }} />
            ))}
          </div>
          {errors.equipment && <p className="error-text" role="alert">{errors.equipment}</p>}
        </div>

        <div>
          <p className="label">Diet tags that honestly fit</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {DIET_OPTIONS.filter((option) => option.value !== "none").map((option) => (
              <Checkbox key={option.value} label={option.label} checked={diets.includes(option.value as Diet)} onChange={() => toggle(diets, option.value as Diet, setDiets)} />
            ))}
          </div>
          <p className="hint">Only tag a diet if every ingredient fits it (for example, vegan needs no eggs, dairy, honey, or meat).</p>
        </div>

        <Field label="Ingredients, one per line" htmlFor="recipe-ingredients" error={errors.ingredients} hint="Start each line with quantity, unit, then ingredient: “2 cup rice”, “1 can black beans”. No quantity? Write just the ingredient.">
          <textarea id="recipe-ingredients" value={ingredientsText} onChange={(event) => { setIngredientsText(event.target.value); setErrors((current) => ({ ...current, ingredients: "" })); }} className={cn("input min-h-[120px] font-mono text-[13px]", errors.ingredients && "input-error")} placeholder={"2 cup rice\n1 can black beans\n1 tsp cumin"} />
        </Field>

        <Field label="Steps, one per line" htmlFor="recipe-steps" error={errors.steps}>
          <textarea id="recipe-steps" value={stepsText} onChange={(event) => { setStepsText(event.target.value); setErrors((current) => ({ ...current, steps: "" })); }} className={cn("input min-h-[110px]", errors.steps && "input-error")} placeholder={"Cook the rice.\nWarm the beans with cumin.\nCombine and portion into containers."} />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Storage note" htmlFor="recipe-storage" optional>
            <Input id="recipe-storage" value={storage} onChange={(event) => setStorage(event.target.value)} placeholder="Fridge up to 4 days" maxLength={200} />
          </Field>
          <Field label="Reheat note" htmlFor="recipe-reheat" optional>
            <Input id="recipe-reheat" value={reheat} onChange={(event) => setReheat(event.target.value)} placeholder="Microwave 2 minutes, stir halfway" maxLength={200} />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

/* ----------------------------- Swap modal --------------------------- */

function SwapModal({
  open, currentSlot, recipes, config, onClose, onPick,
}: {
  open: boolean;
  currentSlot: MealSlot | null;
  recipes: Recipe[];
  config: PlanConfig;
  onClose: () => void;
  onPick: (recipe: Recipe) => void;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(12);

  useEffect(() => {
    setQuery("");
    setLimit(12);
  }, [currentSlot]);

  const options = useMemo(() => {
    if (!currentSlot) return [];
    const compatible = filterRecipes(recipes, { diets: config.diets, allergies: config.allergies, equipment: config.equipment });
    const sameMeal = compatible.filter((recipe) => recipe.mealType === currentSlot.meal);
    const others = compatible.filter((recipe) => recipe.mealType !== currentSlot.meal);
    return [...sameMeal, ...others];
  }, [currentSlot, recipes, config]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((recipe) => recipe.name.toLowerCase().includes(q) || recipe.ingredients.some((item) => item.name.toLowerCase().includes(q)));
  }, [options, query]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Swap ${currentSlot ? MEAL_LABEL[currentSlot.meal] ?? "meal" : "meal"}`}
      description="These recipes fit your diet, allergies, and equipment. Same-meal recipes are listed first. Search to narrow the list."
      size="md"
    >
      {options.length > 0 && (
        <div className="mb-3">
          <label htmlFor="swap-search" className="sr-only">Search swap options</label>
          <Input id="swap-search" type="search" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(12); }} placeholder={`Search ${options.length.toLocaleString()} compatible recipes`} />
        </div>
      )}
      {options.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-paper/40 p-5 text-sm leading-relaxed text-muted">
          No other recipes fit your current filters. Go back and loosen a filter, or add your own recipe in the Recipes tab.
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-paper/40 p-5 text-sm leading-relaxed text-muted">
          No compatible recipes match “{query.trim()}”. Try a shorter search or clear it to see all {options.length.toLocaleString()} options.
        </div>
      ) : (
        <>
        <ul className="space-y-2">
          {filtered.slice(0, limit).map((recipe) => {
            const isCurrent = currentSlot?.recipeId === recipe.id;
            return (
              <li key={recipe.id}>
                <button
                  type="button"
                  disabled={isCurrent}
                  onClick={() => onPick(recipe)}
                  className={cn("flex w-full items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition", isCurrent ? "cursor-default border-primary/30 bg-primary/[0.05]" : "border-line bg-paper/40 hover:border-primary/45 hover:bg-paper")}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-ink">{recipe.name}</span>
                    <span className="mt-0.5 block text-[11px] text-muted">{MEAL_LABEL[recipe.mealType]} · {recipe.prepMinutes + recipe.cookMinutes} min · ≈ ${recipe.costPerServing.toFixed(2)}/serving · {recipe.yieldServings} servings</span>
                    <span className="mt-0.5 block text-[11px] text-muted">{equipmentLabel(recipe.equipment)}{recipe.yieldServings >= 3 ? " · batch friendly" : ""}</span>
                  </span>
                  {isCurrent ? <Pill tone="primary" className="shrink-0">Current</Pill> : <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
        {filtered.length > limit && (
          <div className="mt-3 flex flex-col items-center gap-1">
            <Button variant="secondary" size="sm" icon={<ChevronDown className="h-3.5 w-3.5" />} onClick={() => setLimit((value) => value + 12)}>Show 12 more</Button>
            <p className="text-[11px] text-muted">{(filtered.length - limit).toLocaleString()} more options</p>
          </div>
        )}
        </>
      )}
    </Modal>
  );
}

/* ------------------------------ Cook mode --------------------------- */

function CookModal({ recipe, onClose }: { recipe: Recipe; onClose: () => void }) {
  const { toast } = useApp();
  const [stepIndex, setStepIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [running, setRunning] = useState(false);
  const step = recipe.steps[stepIndex];
  const totalSteps = recipe.steps.length;
  const stepMinutes = step?.minutes ?? 0;
  const [checkedIngredients, setCheckedIngredients] = useState<Record<number, boolean>>({});

  // Reset the timer whenever the step changes.
  useEffect(() => {
    setSecondsLeft((step?.minutes ?? 0) * 60);
    setRunning(false);
  }, [stepIndex, step?.minutes, recipe.id]);

  useEffect(() => {
    if (!running) return;
    if (secondsLeft <= 0) {
      setRunning(false);
      playDing();
      toast("Timer done. Check your food.", "info");
      return;
    }
    const id = window.setInterval(() => setSecondsLeft((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(id);
  }, [running, secondsLeft, toast]);

  const close = () => {
    setRunning(false);
    onClose();
  };

  return (
    <Modal
      open
      onClose={close}
      title={recipe.name}
      description={`${MEAL_LABEL[recipe.mealType]} · ${recipe.prepMinutes + recipe.cookMinutes} min total · makes ${recipe.yieldServings} servings · ≈ $${recipe.costPerServing.toFixed(2)}/serving`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={close}>Close</Button>
          <div className="flex flex-1 items-center justify-end gap-2">
            <Button variant="secondary" disabled={stepIndex === 0} icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setStepIndex((value) => Math.max(0, value - 1))}>Back</Button>
            {stepIndex < totalSteps - 1 ? (
              <Button onClick={() => setStepIndex((value) => Math.min(totalSteps - 1, value + 1))}>Next step <ArrowRight className="h-4 w-4" /></Button>
            ) : (
              <Button variant="lemon" icon={<Check className="h-4 w-4" />} onClick={() => { setRunning(false); toast("Enjoy your meal!", "success"); close(); }}>Finish cooking</Button>
            )}
          </div>
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-5">
        <div className="sm:col-span-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">Step {Math.min(stepIndex + 1, totalSteps)} of {totalSteps}</p>
            <div className="flex max-w-[55%] flex-wrap justify-end gap-1" aria-hidden="true">
              {recipe.steps.map((_, index) => (
                <button key={index} type="button" tabIndex={-1} onClick={() => setStepIndex(index)} className={cn("h-1.5 rounded-full transition-all", index === stepIndex ? "w-6 bg-primary" : index < stepIndex ? "w-3 bg-success" : "w-3 bg-ink/10")} aria-label={`Go to step ${index + 1}`} />
              ))}
            </div>
          </div>
          <div className="mt-3 rounded-2xl border border-line bg-paper/60 p-4 sm:p-5" aria-live="polite">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#12151f] font-display text-xl text-[#ffe45c]" aria-hidden="true">{stepIndex + 1}</span>
            <p className="mt-3 text-[17px] font-semibold leading-relaxed text-ink">{step?.text ?? "No steps listed for this recipe."}</p>
          </div>

          {stepMinutes > 0 && (
            <div className="mt-4 rounded-2xl border-2 border-[#12151f]/10 bg-lemon/50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#12151f]/60">Step timer · suggested {stepMinutes} min</p>
                  <p className={cn("font-display text-5xl leading-none tabular-nums", secondsLeft === 0 ? "text-danger" : "text-[#12151f]")} role="timer" aria-live="off">{clockLabel(secondsLeft)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="ink" size="sm" icon={running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} onClick={() => { if (secondsLeft === 0) setSecondsLeft(stepMinutes * 60); setRunning((value) => !value); }}>
                    {running ? "Pause" : secondsLeft === 0 ? "Restart" : "Start timer"}
                  </Button>
                  <Button variant="secondary" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => { setRunning(false); setSecondsLeft(stepMinutes * 60); }}>Reset</Button>
                </div>
              </div>
              {secondsLeft === 0 && !running && <p className="mt-2 text-xs font-bold text-[#12151f]" role="status">Time’s up. Check your food.</p>}
            </div>
          )}

          <div className="mt-4">
            <p className="text-xs leading-relaxed text-ink/80"><strong className="font-semibold">Store:</strong> {recipe.storage}</p>
            <p className="mt-1 text-xs leading-relaxed text-ink/80"><strong className="font-semibold">Reheat:</strong> {recipe.reheat}</p>
          </div>
        </div>

        <aside className="sm:col-span-2">
          <div className="rounded-2xl border border-line bg-paper/40 p-4">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted">Ingredients</p>
            <ul className="mt-2 space-y-1.5">
              {recipe.ingredients.map((ingredient, index) => {
                const checked = Boolean(checkedIngredients[index]);
                return (
                  <li key={`${ingredient.name}-${index}`}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      onClick={() => setCheckedIngredients((current) => ({ ...current, [index]: !current[index] }))}
                      className="flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left text-[13px] leading-snug transition hover:bg-ink/[0.04]"
                    >
                      <span className={cn("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border", checked ? "border-success bg-success text-white" : "border-line bg-surface")}>
                        {checked && <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />}
                      </span>
                      <span className={checked ? "text-muted line-through" : "text-ink"}>
                        <strong className="font-semibold">{formatQty(ingredient.qty)} {ingredient.unit !== "each" ? ingredient.unit : ""}</strong> {ingredientName(ingredient.name, ingredient.qty)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 border-t border-line/70 pt-2 text-[11px] leading-relaxed text-muted">Tap an ingredient to tick it off. Season to taste; quantities are a starting point.</p>
          </div>
          <div className="mt-3 rounded-2xl border border-warning/30 bg-warning/[0.08] p-3.5 text-[11px] leading-relaxed text-ink/80">
            <strong className="flex items-center gap-1.5 font-bold text-ink"><Flame className="h-3.5 w-3.5 text-coral" aria-hidden="true" /> Safety first</strong>
            <span className="mt-1 block">Never leave a hot pan, hot plate, or microwave unattended. Cool leftovers within 2 hours and refrigerate them. Reheat until steaming hot (165°F / 74°C).</span>
          </div>
        </aside>
      </div>
    </Modal>
  );
}

/* ------------------------------ Dorm tips --------------------------- */

function DormTips({ onOpenRecipe, recipes }: { onOpenRecipe: (recipe: Recipe) => void; recipes: Recipe[] }) {
  const quickRecipes = useMemo(() => recipes.filter((recipe) => recipe.equipment.includes("no_cook") || recipe.equipment.includes("microwave")).slice(0, 3), [recipes]);
  const tips = [
    {
      icon: <CookingPot className="h-5 w-5" aria-hidden="true" />,
      title: "Cooking with just a microwave",
      points: [
        "Use only microwave-safe bowls, mugs, and plates. Skip metal, and be careful with cracked or plastic containers that are not marked microwave-safe.",
        "Cover food with a microwave-safe lid or paper towel to stop splatters and heat more evenly. Stir halfway through.",
        "Cook eggs in a mug in 30–45 second bursts, stirring between, so they don’t erupt. Piercing a potato skin before cooking lets steam escape safely.",
        "Let food stand for a minute after the microwave stops; it keeps cooking. Stir and check it is steaming hot all the way through before eating.",
      ],
    },
    {
      icon: <Flame className="h-5 w-5" aria-hidden="true" />,
      title: "Hot plate and electric skillet basics",
      points: [
        "Check your dorm or housing rules first. Some buildings restrict where hot plates can be used or ban open coils altogether.",
        "Place the hot plate on a hard, stable, heat-safe surface away from bedding, curtains, paper, and anything that can tip. Never leave it on when you leave the room.",
        "Keep a wooden spoon, a lid, and a little oil nearby. Add oil to a preheated pan, not the other way around, and never pour water on hot oil.",
        "Unplug it after cooking and wait until it is completely cool before putting it away or cleaning it.",
      ],
    },
    {
      icon: <Refrigerator className="h-5 w-5" aria-hidden="true" />,
      title: "Getting the most from a mini-fridge",
      points: [
        "Keep the fridge at or below 40°F (4°C). A cheap fridge thermometer takes the guesswork out of it.",
        "Leave a little breathing room so cold air can move. Don’t pack it so full that the back wall freezes your produce.",
        "Cool leftovers in shallow containers, uncovered, for 20–30 minutes, then seal and refrigerate within 2 hours of cooking.",
        "Use the freezer compartment for bread, cooked grains, and batch meals. Label everything with the date so nothing becomes a mystery.",
      ],
    },
    {
      icon: <ShoppingCart className="h-5 w-5" aria-hidden="true" />,
      title: "Eating cheap without eating sad",
      points: [
        "Build meals from cheap anchors: rice, dried or canned beans, lentils, oats, eggs, potatoes, frozen vegetables, and canned tomatoes.",
        "Frozen vegetables are as nutritious as fresh and cost less. Buy only what your meal plan needs so nothing rots in the fridge.",
        "Eggs, peanut butter, canned tuna, and beans add filling protein for less than most meat. Vegetarian meals are often the cheapest.",
        "Buy store brands, split bulk bags with roommates, and keep a small “pantry tax” list of spices and sauces that make basics taste good.",
      ],
    },
  ];
  const safety = [
    { title: "The 2-hour rule", body: "Bacteria grow fast at room temperature. Refrigerate leftovers within 2 hours of cooking (1 hour if the room is above 90°F)." },
    { title: "3 to 4 days in the fridge", body: "Most cooked leftovers are safe in the fridge for 3–4 days. Freeze portions you won’t eat by then; frozen leftovers are best within 2–3 months." },
    { title: "Reheat to steaming hot", body: "Reheat leftovers until steaming hot all the way through (165°F / 74°C). Stir halfway through microwaving so there are no cold spots." },
    { title: "When to toss it", body: "Throw food out if it sat out over 2 hours, was left in a fridge that stopped working, has mold, or smells or tastes strange. When in doubt, throw it out." },
    { title: "Thaw safely", body: "Defrost food in the fridge, not on the counter. If you use a microwave, cook it right away." },
    { title: "Keep raw and ready-to-eat apart", body: "Use separate cutting boards or wash thoroughly between raw meat and vegetables. Wash your hands before cooking and after handling raw meat or eggs." },
  ];

  return (
    <div className="space-y-6">
      <section className="card-ink p-6 sm:p-7" aria-labelledby="dorm-tips-title">
        <p className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe45c]"><Lightbulb className="h-3.5 w-3.5" aria-hidden="true" /> Dorm kitchen survival</p>
        <h2 id="dorm-tips-title" className="mt-1.5 max-w-2xl font-display text-4xl leading-[1.02] sm:text-5xl">Good food, small kitchen, small budget.</h2>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-white/70">You don’t need a full kitchen to eat well. These tips are for the microwave, mini-fridge, and hot-plate setups that most dorms allow. Rules vary by building, so check your housing handbook for what is permitted.</p>
        {quickRecipes.length > 0 && (
          <div className="relative z-10 mt-5">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-white/50">No-cook or microwave recipes to try</p>
            <div className="flex flex-wrap gap-2">
              {quickRecipes.map((recipe) => (
                <button key={recipe.id} type="button" onClick={() => onOpenRecipe(recipe)} className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white transition hover:border-[#ffe45c] hover:bg-white/15">
                  <Play className="h-3 w-3 text-[#ffe45c]" aria-hidden="true" /> {recipe.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        {tips.map((tip) => (
          <Card key={tip.title} className="p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <span className="icon-tile text-primary">{tip.icon}</span>
              <h3 className="text-base font-bold leading-snug text-ink">{tip.title}</h3>
            </div>
            <ul className="mt-3 space-y-2.5">
              {tip.points.map((point, index) => (
                <li key={index} className="flex gap-2.5 text-sm leading-relaxed text-muted">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>

      <section aria-labelledby="safety-title">
        <SectionTitle title={<span id="safety-title">Food safety basics for leftovers and storage</span>} description="Short rules that prevent most stomachaches. They apply in a dorm fridge just like a full kitchen." />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {safety.map((item) => (
            <div key={item.title} className="rounded-2xl border border-line bg-surface p-4">
              <p className="flex items-center gap-2 text-sm font-bold text-ink"><CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" /> {item.title}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <InlineNotice tone="mock">
        <strong className="font-semibold">A note on dates:</strong> “Best by” and “sell by” dates are about quality, not safety. “Use by” dates are about safety. Use your eyes and nose, follow the 2-hour rule, and throw food out when you are unsure.
      </InlineNotice>
    </div>
  );
}
