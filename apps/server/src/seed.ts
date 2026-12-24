import "dotenv/config";
import { pathToFileURL } from "node:url";
import { getBuiltInRecipes, buildGroceryList, generateMealPlan, type Equipment } from "@bluebook/shared";
import { initCrypto, encryptJson } from "./crypto";
import { createId, getDb, nowIso } from "./db";
import { createUser, getProfile, saveProfile } from "./auth";
import { createEvent } from "./services/calendar";
import { createNote } from "./services/notes";
import { getSettings, saveSettings } from "./auth";

function at(daysFromNow: number, hour = 23, minute = 59): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

function nextStudyBlock(): { start: string; end: string } {
  const now = new Date();
  const start = new Date(now);
  if (now.getHours() < 16) {
    start.setHours(18, 0, 0, 0);
  } else {
    start.setDate(start.getDate() + 1);
    start.setHours(10, 0, 0, 0);
  }
  return { start: start.toISOString(), end: new Date(start.getTime() + 45 * 60_000).toISOString() };
}

function daysAgoIso(days: number, hour = 19, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

interface CourseSeed {
  key: string;
  name: string;
  code: string;
  color: string;
  credits: number;
  professor: string;
  days: number[];
  start: string;
  end: string;
  location: string;
  categories: { name: string; weight: number; dropLowest?: number; items: { title: string; score: number | null; maxScore?: number }[] }[];
}

const COURSE_SEEDS: CourseSeed[] = [
  {
    key: "bio", name: "Cell Biology", code: "BIOL 201", color: "cobalt", credits: 4, professor: "Dr. Maya Chen", days: [0, 2], start: "10:00", end: "11:15", location: "Life Sciences 120",
    categories: [
      { name: "Exams", weight: 45, items: [{ title: "Midterm Exam", score: 84 }, { title: "Final Exam", score: null }] },
      { name: "Labs", weight: 25, items: [{ title: "Lab 1: Microscopy", score: 92 }, { title: "Lab 2: Osmosis", score: 88 }, { title: "Lab 3: Enzyme Rates", score: 90 }] },
      { name: "Quizzes", weight: 15, dropLowest: 1, items: [{ title: "Quiz 1", score: 78 }, { title: "Quiz 2", score: 90 }, { title: "Quiz 3", score: 82 }] },
      { name: "Participation", weight: 15, items: [] },
    ],
  },
  {
    key: "psy", name: "Introduction to Psychology", code: "PSYC 110", color: "coral", credits: 3, professor: "Dr. Elias Romero", days: [1, 3], start: "13:00", end: "14:15", location: "Behavioral Sciences 210",
    categories: [
      { name: "Exams", weight: 40, items: [{ title: "Exam 1", score: 78 }, { title: "Exam 2", score: null }] },
      { name: "Reflection Papers", weight: 30, items: [{ title: "Reflection Paper 1", score: 88 }, { title: "Reflection Paper 2", score: null }] },
      { name: "Quizzes", weight: 20, items: [{ title: "Quiz 1", score: 85 }, { title: "Quiz 2", score: 92 }] },
      { name: "Participation", weight: 10, items: [] },
    ],
  },
  {
    key: "econ", name: "Principles of Microeconomics", code: "ECON 101", color: "lemon", credits: 3, professor: "Prof. Ana Petrov", days: [0, 2, 4], start: "09:00", end: "09:50", location: "Business Hall 105",
    categories: [
      { name: "Problem Sets", weight: 30, items: [{ title: "Problem Set 1", score: 95 }, { title: "Problem Set 2", score: 88 }, { title: "Problem Set 3", score: null }] },
      { name: "Midterm Exam", weight: 30, items: [{ title: "Midterm", score: null }] },
      { name: "Final Exam", weight: 40, items: [{ title: "Final", score: null }] },
    ],
  },
  {
    key: "cs", name: "Data Structures", code: "CS 210", color: "mint", credits: 4, professor: "Dr. Sam Okafor", days: [1, 3], start: "15:30", end: "16:45", location: "Engineering 305",
    categories: [
      { name: "Projects", weight: 40, items: [{ title: "Project 1: Linked Lists", score: 94 }, { title: "Project 2: Graph Traversal", score: null }] },
      { name: "Labs", weight: 20, items: [{ title: "Lab 1: Stacks", score: 100 }, { title: "Lab 2: Queues", score: 92 }] },
      { name: "Midterm Exam", weight: 20, items: [{ title: "Midterm", score: 86 }] },
      { name: "Final Exam", weight: 20, items: [{ title: "Final", score: null }] },
    ],
  },
];

function insertCourse(userId: string, seed: CourseSeed): string {
  const db = getDb();
  const id = createId("crs");
  const now = nowIso();
  db.prepare("INSERT INTO courses (id, user_id, name, code, color, credits, professor, meeting_days_json, start_time, end_time, location, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, userId, seed.name, seed.code, seed.color, seed.credits, seed.professor, JSON.stringify(seed.days), seed.start, seed.end, seed.location, now, now,
  );
  seed.categories.forEach((category, catIndex) => {
    const catId = createId("cat");
    db.prepare("INSERT INTO grade_categories (id, course_id, user_id, name, weight, drop_lowest, position) VALUES (?, ?, ?, ?, ?, ?, ?)").run(catId, id, userId, category.name, category.weight, category.dropLowest ?? 0, catIndex);
    category.items.forEach((item, itemIndex) => {
      db.prepare("INSERT INTO grade_items (id, category_id, user_id, title, score, max_score, due_date, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(createId("grd"), catId, userId, item.title, item.score, item.maxScore ?? 100, null, itemIndex);
    });
  });
  return id;
}

function setModuleState(userId: string, module: string, data: unknown): void {
  getDb()
    .prepare("INSERT INTO module_states (user_id, module, data_enc, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, module) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at")
    .run(userId, module, encryptJson(data), nowIso());
}

/**
 * Give a new account (or guest) an editable sample semester: courses, grades,
 * events, notes, meals, and campus life. Lectures, flashcards, quizzes, and
 * review history start empty so students build their own. Nothing here is
 * shared with other users.
 */
export async function seedUserWorkspace(userId: string): Promise<void> {
  const db = getDb();
  const now = new Date();
  const existingProfile = getProfile(userId);

  /* ------------------------------ Profile ----------------------------- */
  const courseIds: Record<string, string> = {};
  for (const seed of COURSE_SEEDS) courseIds[seed.key] = insertCourse(userId, seed);
  saveProfile(userId, {
    displayName: existingProfile.displayName || "Alex Rivera",
    major: "Computer Science",
    year: "Sophomore",
    school: "State University",
    goals: ["Finish the semester with all B+ or higher", "Build one portfolio project worth showing", "Lights out before 1 a.m. on weeknights"],
    interests: ["AI", "Design", "Accessibility"],
    classes: COURSE_SEEDS.map((seed) => ({ id: courseIds[seed.key], name: seed.name, code: seed.code, color: seed.color })),
    trustedContact: { name: "Jordan (sister)", phone: "555-0142" },
    priorGpa: 3.4,
    priorCredits: 45,
  });

  /* ------------------------------ Events ------------------------------ */
  const problemSet = createEvent(userId, { title: "Problem Set 3", description: "Elasticity and market shifts. Show your graphs.", startAt: at(1, 23, 59), endAt: at(1, 23, 59), type: "deadline", priority: 1, weight: 10, effortMinutes: 90, courseId: courseIds.econ, source: "manual" });
  createEvent(userId, { title: "Lab 4: Osmosis Report", description: "Bring the data table and two sources.", startAt: at(2, 17, 0), endAt: at(2, 17, 0), type: "deadline", weight: 5, effortMinutes: 60, courseId: courseIds.bio, source: "manual" });
  createEvent(userId, { title: "Quiz 2: Learning & Memory", description: "Covers classical and operant conditioning.", startAt: at(3, 10, 0), endAt: at(3, 10, 30), type: "exam", priority: 1, weight: 5, effortMinutes: 45, courseId: courseIds.psy, source: "manual" });
  const paper2 = createEvent(userId, { title: "Reflection Paper 2", description: "Apply one memory concept to a real study habit. 700 words.", startAt: at(5, 23, 59), endAt: at(5, 23, 59), type: "deadline", weight: 15, effortMinutes: 120, courseId: courseIds.psy, source: "manual" });
  const project2 = createEvent(userId, { title: "Project 2: Graph Traversal", description: "Implement BFS and DFS. Compare time and space. Submit code and a one-page write-up.", startAt: at(6, 23, 59), endAt: at(6, 23, 59), type: "deadline", priority: 1, weight: 20, effortMinutes: 240, courseId: courseIds.cs, source: "manual" });
  createEvent(userId, { title: "Final Exam: Cell Biology", description: "Cumulative final in Life Sciences 120. Check the official exam schedule before you finalize this date.", startAt: at(10, 10, 30), endAt: at(10, 12, 30), type: "exam", weight: 45, effortMinutes: 240, courseId: courseIds.bio, source: "manual" });
  const studyBlock = nextStudyBlock();
  createEvent(userId, { title: "Study block: Problem Set 3", description: "Start with question 1. Draw the graph before writing the explanation.", startAt: studyBlock.start, endAt: studyBlock.end, type: "study", weight: 0, effortMinutes: 45, courseId: courseIds.econ, source: "manual" });
  void problemSet;
  void paper2;

  /* ------------------------------- Notes ------------------------------ */
  const cellNote = await createNote(userId, {
    title: "Cell cycle & mitosis", template: "cornell", color: "blue",
    contentHtml: `<h2>Cell cycle &amp; mitosis</h2><p><strong>Mitosis</strong> is the process that divides one cell's copied DNA into two genetically identical daughter cells.</p><p><strong>Interphase</strong> is the growth and preparation period of the cell cycle, and it includes G1, S, and G2. DNA replication happens during S phase.</p><p>A <strong>sister chromatid</strong> is one copy of a replicated chromosome, and the two copies are joined at the centromere.</p><h3>The four stages</h3><ol><li><p><strong>Prophase:</strong> chromatin condenses into visible chromosomes, the nucleolus disappears, and the mitotic spindle begins to form.</p></li><li><p><strong>Metaphase:</strong> chromosomes line up along the metaphase plate midway between the spindle poles.</p></li><li><p><strong>Anaphase:</strong> sister chromatids separate and move to opposite poles.</p></li><li><p><strong>Telophase:</strong> two new nuclei form and the chromosomes decondense.</p></li></ol><p><strong>The spindle checkpoint</strong> is a quality-control pause during metaphase. The cell waits until every chromosome is attached to spindle fibers under tension before it pulls them apart.</p><p><strong>Cytokinesis</strong> is the division of the cytoplasm. Animal cells pinch inward with a contractile ring, while plant cells build a cell plate.</p><blockquote><p>Exam tip: mitosis divides the nucleus; cytokinesis divides the cytoplasm. Do not mix them up.</p></blockquote><p>Mitotic index: $$\\text{Mitotic index} = \\frac{\\text{cells in mitosis}}{\\text{total cells}} \\times 100$$</p><p>See also [[Exam 2 study plan]] and [[Big-O cheat sheet]].</p>`,
  });
  const psychNote = await createNote(userId, {
    title: "Learning & memory — Psych 110", template: "blank", color: "coral",
    contentHtml: `<h2>Learning &amp; memory</h2><p><strong>Classical conditioning</strong> is learning in which a neutral stimulus comes to trigger a response after being paired with a stimulus that already produces that response.</p><p>The <strong>unconditioned stimulus</strong> is something that naturally triggers a response, like food. The <strong>conditioned stimulus</strong> is a previously neutral cue that triggers the response after learning, like a tone.</p><p><strong>Extinction</strong> is the fading of a conditioned response when the conditioned stimulus is repeatedly presented without the unconditioned stimulus.</p><p><strong>Operant conditioning</strong> is learning based on consequences. <strong>Reinforcement</strong> increases a behavior; <strong>punishment</strong> decreases it.</p><p><strong>Working memory</strong> is the small, active system that holds and manipulates information for a short time. <strong>Long-term memory</strong> is the more permanent store, and retrieval depends heavily on cues.</p><p>Link: [[Exam 2 study plan]]</p>`,
  });
  const econNote = await createNote(userId, {
    title: "Supply, demand & elasticity", template: "cornell", color: "yellow",
    contentHtml: `<h2>Supply, demand &amp; elasticity</h2><p><strong>Demand</strong> is the relationship between the price of a good and the quantity consumers are willing and able to buy, holding other things constant.</p><p><strong>Supply</strong> is the relationship between price and the quantity producers are willing to sell.</p><p><strong>Market equilibrium</strong> occurs where quantity supplied equals quantity demanded. Above equilibrium there is a surplus; below it there is a shortage.</p><p><strong>Elasticity</strong> measures how responsive quantity is to a change in price. Demand is elastic when a 1% price increase causes a larger percentage drop in quantity demanded.</p><p><strong>Opportunity cost</strong> is the value of the next-best alternative you give up when you make a choice.</p><p>A price change moves you along the curve. A change in income, tastes, or input costs shifts the whole curve.</p>`,
  });
  const csNote = await createNote(userId, {
    title: "Big-O cheat sheet", template: "blank", color: "mint",
    contentHtml: `<h2>Big-O cheat sheet</h2><p><strong>Big-O notation</strong> describes how the running time or memory use of an algorithm grows as the input size grows.</p><table><tbody><tr><th><p>Structure</p></th><th><p>Access</p></th><th><p>Search</p></th><th><p>Insert</p></th></tr><tr><td><p>Array</p></td><td><p>O(1)</p></td><td><p>O(n)</p></td><td><p>O(n)</p></td></tr><tr><td><p>Hash map</p></td><td><p>—</p></td><td><p>O(1) avg</p></td><td><p>O(1) avg</p></td></tr><tr><td><p>Balanced tree</p></td><td><p>O(log n)</p></td><td><p>O(log n)</p></td><td><p>O(log n)</p></td></tr></tbody></table><p><strong>Breadth-first search</strong> is a graph traversal that explores all neighbors at the current distance before moving deeper. It uses a queue and runs in O(V + E) time.</p><p><strong>Depth-first search</strong> is a graph traversal that follows one path as far as possible before backtracking. It uses a stack or recursion and also runs in O(V + E) time.</p><pre><code>def bfs(graph, start):\n    queue = [start]\n    seen = {start}\n    while queue:\n        node = queue.pop(0)\n        for nxt in graph[node]:\n            if nxt not in seen:\n                seen.add(nxt)\n                queue.append(nxt)\n    return seen</code></pre>`,
  });
  await createNote(userId, {
    title: "Exam 2 study plan", template: "meeting", color: "lilac",
    contentHtml: `<h2>Exam 2 study plan</h2><p><strong>Goal:</strong> walk into Cell Biology and Psych exams calm, with a one-page sheet and two full practice rounds done.</p><h3>This week</h3><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked><span></span></label><div><p>Make a concept map for [[Cell cycle &amp; mitosis]]</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Make 20 cards from [[Cell cycle &amp; mitosis]], then one cram session</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Write a one-paragraph explanation of classical conditioning without notes</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Write 5 practice questions on Learning &amp; Memory, then check your answers</p></div></li></ul><h3>Questions for office hours</h3><ol><li><p>Why does the cell wait at the spindle checkpoint before anaphase?</p></li><li><p>How does negative reinforcement differ from punishment in a real example?</p></li></ol><p>Related: [[Learning &amp; memory — Psych 110]]</p>`,
  });

  /* ---------------------------- Module states ------------------------- */
  const planConfig = { days: 7, mealsPerDay: 3, diets: [] as string[], allergies: ["peanut"], equipment: ["microwave", "mini_fridge", "hot_plate"] as Equipment[] };
  const recipes = getBuiltInRecipes();
  const plan = generateMealPlan({ days: planConfig.days, mealsPerDay: planConfig.mealsPerDay, allergies: planConfig.allergies, equipment: planConfig.equipment, recipes, seed: 7 });
  const pantry = [
    { id: createId("pan"), name: "brown rice", qty: 2, unit: "cup", expiresAt: at(25, 12, 0) },
    { id: createId("pan"), name: "rolled oats", qty: 1.5, unit: "cup", expiresAt: at(40, 12, 0) },
    { id: createId("pan"), name: "canned black beans", qty: 1, unit: "can", expiresAt: at(90, 12, 0) },
    { id: createId("pan"), name: "eggs", qty: 4, unit: "each", expiresAt: at(2, 12, 0) },
    { id: createId("pan"), name: "milk", qty: 1, unit: "cup", expiresAt: at(1, 12, 0) },
    { id: createId("pan"), name: "banana", qty: 2, unit: "each", expiresAt: at(3, 12, 0) },
    { id: createId("pan"), name: "olive oil", qty: 250, unit: "ml", expiresAt: at(120, 12, 0) },
  ];
  const groceryPreview = buildGroceryList(plan, recipes, pantry);
  setModuleState(userId, "food", { plan, planConfig, pantry, customRecipes: [], checkedGroceries: Object.fromEntries(groceryPreview.slice(0, 2).map((item) => [`${item.name}|${item.unit}`, true])) });

  setModuleState(userId, "language", {
    language: "Spanish", level: "beginner", placementDone: true, placementScore: 3,
    vocab: [
      { id: createId("voc"), word: "quisiera", translation: "I would like", example: "Quisiera un café, por favor.", mastery: 2, addedAt: nowIso() },
      { id: createId("voc"), word: "la cuenta", translation: "the check / bill", example: "¿Me trae la cuenta?", mastery: 1, addedAt: nowIso() },
      { id: createId("voc"), word: "provecho", translation: "enjoyment (as in enjoy your meal)", example: "¡Buen provecho!", mastery: 1, addedAt: nowIso() },
      { id: createId("voc"), word: "beber", translation: "to drink", example: "¿Algo para beber?", mastery: 0, addedAt: nowIso() },
    ],
    progress: [
      { date: daysAgoIso(21, 9).slice(0, 10), overall: 64, target: "Quisiera un café, por favor." },
      { date: daysAgoIso(14, 9).slice(0, 10), overall: 71, target: "Quisiera un café, por favor." },
      { date: daysAgoIso(7, 9).slice(0, 10), overall: 76, target: "¿Me trae la cuenta, por favor?" },
      { date: daysAgoIso(2, 9).slice(0, 10), overall: 82, target: "¿Me trae la cuenta, por favor?" },
    ],
    roleplaysCompleted: 2, studyAbroadTarget: "Spain · Fall 2027",
  });

  setModuleState(userId, "focus", {
    settings: { pomodoro: 25, shortBreak: 5, longBreak: 15, longBreakEvery: 4, sound: "rain", notify: true, checklist: ["Phone in another room or face down", "Close extra tabs and apps", "Water bottle filled", "One clear task written down", "Tell roommates you are focusing"] },
    sessions: [
      { id: createId("foc"), label: "Cell Biology", durationMin: 25, mode: "pomodoro", completedAt: new Date(now.getTime() - 3 * 3600_000).toISOString(), completed: true },
      { id: createId("foc"), label: "ECON problem set", durationMin: 25, mode: "pomodoro", completedAt: daysAgoIso(1, 16), completed: true },
      { id: createId("foc"), label: "CS project", durationMin: 50, mode: "custom", completedAt: daysAgoIso(2, 20), completed: true },
      { id: createId("foc"), label: "Psych reading", durationMin: 25, mode: "pomodoro", completedAt: daysAgoIso(3, 11), completed: true },
    ],
    room: { code: "BIO-201", name: "Bio grind room", members: [{ name: "Maya", minutes: 25, status: "focus" }, { name: "Devon", minutes: 15, status: "break" }] },
  });

  setModuleState(userId, "projects", {
    activeId: "grp-bio",
    groups: [
      {
        id: "grp-bio", title: "BIOL 201 — Cell Cycle Presentation", course: "BIOL 201", dueAt: at(8, 23, 59), createdAt: nowIso(),
        members: [{ id: "you", name: "You" }, { id: "maya", name: "Maya Patel" }, { id: "devon", name: "Devon Brooks" }, { id: "lina", name: "Lina Haddad" }],
        tasks: [
          { id: createId("tsk"), title: "Find two reliable sources on the spindle checkpoint", assignee: "Lina Haddad", status: "done", dueAt: at(0, 18, 0), createdAt: nowIso() },
          { id: createId("tsk"), title: "Build slides for prophase → metaphase", assignee: "Maya Patel", status: "in_progress", dueAt: at(2, 18, 0), createdAt: nowIso() },
          { id: createId("tsk"), title: "Make a simple diagram of cytokinesis", assignee: "You", status: "todo", dueAt: at(3, 18, 0), createdAt: nowIso() },
          { id: createId("tsk"), title: "Rehearse the 8-minute talk together", assignee: "Everyone", status: "todo", dueAt: at(6, 18, 0), createdAt: nowIso() },
        ],
        messages: [
          { id: createId("msg"), author: "Maya Patel", body: "I dropped the source links in Files. Can we meet Thursday at 5?", createdAt: daysAgoIso(1, 14, 12) },
          { id: createId("msg"), author: "You", body: "Thursday at 5 works for me. I'll bring a draft of the cytokinesis slide.", createdAt: daysAgoIso(1, 14, 26) },
          { id: createId("msg"), author: "Devon Brooks", body: "Works for me too. Library room 204?", createdAt: daysAgoIso(1, 15, 3) },
        ],
        files: [{ id: createId("fil"), name: "spindle-checkpoint-sources.md", size: "3 KB", uploadedBy: "Lina Haddad", uploadedAt: daysAgoIso(1, 13, 0), note: "Two review articles + one textbook chapter" }],
        meetings: [{ id: createId("mtg"), title: "Slide review", startAt: at(2, 17, 0), endAt: at(2, 18, 0), location: "Library room 204", going: ["You", "Maya Patel", "Devon Brooks"] }],
        contributions: [{ id: createId("con"), member: "Lina Haddad", action: "Added 2 sources", at: daysAgoIso(1, 13, 0) }, { id: createId("con"), member: "Maya Patel", action: "Completed outline", at: daysAgoIso(1, 16, 0) }, { id: createId("con"), member: "Devon Brooks", action: "Booked meeting room", at: daysAgoIso(1, 15, 10) }],
      },
    ],
  });

  setModuleState(userId, "campus", {
    rsvps: ["evt-free-pizza"],
    lostFound: [
      { id: "lf-1", type: "lost", title: "Navy water bottle with a yellow sticker", location: "Library, 3rd floor quiet study", date: daysAgoIso(1, 14).slice(0, 10), description: "Left it near the window desks around 2 p.m. It has a dent on the lid.", image: null, contactName: "You", status: "open", claims: [] },
      { id: "lf-2", type: "found", title: "Black wired headphones", location: "Engineering 305", date: daysAgoIso(2, 16).slice(0, 10), description: "Found after the afternoon lecture. Describe the sticker on the earcup to claim them.", image: null, contactName: "Devon B.", status: "open", claims: [] },
    ],
    crowdReports: [
      { id: "cr-1", placeId: "lib-3", noise: 1, crowd: 2, note: "Silent floor is actually quiet this morning.", reportedAt: new Date(now.getTime() - 5 * 3600_000).toISOString(), status: "approved" },
      { id: "cr-2", placeId: "lib-2", noise: 3, crowd: 3, note: "Group tables are full, some seats by the windows open.", reportedAt: new Date(now.getTime() - 2 * 3600_000).toISOString(), status: "approved" },
      { id: "cr-3", placeId: "student-center", noise: 4, crowd: 4, note: "Lunch rush. Long line at the grill.", reportedAt: new Date(now.getTime() - 50 * 60_000).toISOString(), status: "pending" },
    ],
    roommate: {
      household: "Maple Hall 4B", members: ["You", "Maya", "Devon"],
      chores: [
        { id: "ch-1", name: "Dishes", rotation: ["You", "Maya", "Devon"], current: 0, done: false },
        { id: "ch-2", name: "Trash & recycling", rotation: ["Devon", "You", "Maya"], current: 0, done: true },
        { id: "ch-3", name: "Kitchen wipe-down", rotation: ["Maya", "Devon", "You"], current: 0, done: false },
        { id: "ch-4", name: "Bathroom", rotation: ["You", "Maya", "Devon"], current: 1, done: false },
      ],
      quietHours: { start: "23:00", end: "08:00" },
      sharedGroceries: [{ id: "sg-1", name: "Paper towels", qty: "2 rolls", addedBy: "Maya", done: false }, { id: "sg-2", name: "Dish soap", qty: "1", addedBy: "Devon", done: false }, { id: "sg-3", name: "Milk", qty: "1 carton", addedBy: "You", done: true }],
    },
  });

  setModuleState(userId, "life", {
    habits: [
      { id: "hab-1", name: "Lights out by 1 a.m.", emoji: "🌙", days: ["d1", "d2", "d3", "d5", "d6", "d7", "d8"], skips: ["d4"] },
      { id: "hab-2", name: "Walk 15 minutes outside", emoji: "🚶", days: ["d2", "d4", "d6", "d8"], skips: [] },
      { id: "hab-3", name: "Drink water with meals", emoji: "💧", days: ["d1", "d2", "d3", "d4", "d6"], skips: ["d5"] },
    ],
    moveIn: ["Measure the room and closet before buying storage", "Pack a small first-night bag", "Check what is already provided by housing", "Buy or borrow a mattress protector", "Test the smoke detector and note the nearest exit"],
    moveOut: ["Take photos of the empty room before cleaning", "Cancel or transfer any local services", "Return keys and get a receipt", "Forward mail and update your address", "Clean the fridge and take out trash"],
  });

  setModuleState(userId, "advisor", {
    audit: {
      source: "Sample Computer Science BS audit. Replace with your official audit.",
      totalCreditsRequired: 120,
      requirements: [
        { id: "req-1", name: "Intro to Computer Science", category: "Major", credits: 4, status: "complete", courses: ["CS 101"] },
        { id: "req-2", name: "Data Structures", category: "Major", credits: 4, status: "in_progress", courses: ["CS 210"] },
        { id: "req-3", name: "Discrete Mathematics", category: "Major", credits: 3, status: "complete", courses: ["MATH 210"] },
        { id: "req-4", name: "Computer Systems", category: "Major", credits: 4, status: "not_started", courses: [], prerequisite: "Data Structures" },
        { id: "req-5", name: "Algorithms", category: "Major", credits: 4, status: "not_started", courses: [], prerequisite: "Discrete Mathematics + Data Structures" },
        { id: "req-6", name: "Database Systems", category: "Major", credits: 3, status: "not_started", courses: [], prerequisite: "Data Structures" },
        { id: "req-7", name: "Senior Capstone I & II", category: "Major", credits: 6, status: "not_started", courses: [], prerequisite: "Algorithms" },
        { id: "req-8", name: "Natural Science with lab", category: "General education", credits: 4, status: "in_progress", courses: ["BIOL 201"] },
        { id: "req-9", name: "Social Science", category: "General education", credits: 3, status: "in_progress", courses: ["PSYC 110"] },
        { id: "req-10", name: "Writing intensive course", category: "General education", credits: 3, status: "not_started", courses: [] },
        { id: "req-11", name: "Free electives", category: "Elective", credits: 9, status: "not_started", courses: [] },
      ],
    },
    strengths: ["Logical reasoning", "Building things", "Explaining ideas simply"],
    interests: ["AI", "Design", "Accessibility"],
    concerns: "I want to graduate in four years without taking summer classes if possible.",
    advisorQuestions: [],
    timeline: [{ id: "tl-1", label: "Declare CS major", when: "Done · Spring 2026", done: true }, { id: "tl-2", label: "Complete Data Structures & Discrete Math", when: "This year", done: false }, { id: "tl-3", label: "Computer Systems + Database Systems", when: "Junior fall", done: false }, { id: "tl-4", label: "Algorithms + CS elective", when: "Junior spring", done: false }, { id: "tl-5", label: "Senior Capstone I & II", when: "Senior year", done: false }],
  });

  setModuleState(userId, "career", {
    resume: {
      name: "Alex Rivera", headline: "Computer Science student · Sophomore", email: "alex.rivera@example.edu", phone: "555-0199", location: "State University",
      summary: "Second-year computer science student who likes making tools easier to use. Experience in campus tutoring, event organizing, and small web projects.",
      education: [{ school: "State University", degree: "B.S. Computer Science", dates: "2025 – 2029", details: "GPA 3.5 · Dean's List (Spring 2026)" }],
      experience: [
        { role: "Peer Tutor, CS Help Desk", org: "State University Learning Center", dates: "Sep 2026 – Present", bullets: ["Tutor 12–15 students each week in introductory programming and data structures.", "Wrote short Python practice sets that 20+ students use during drop-in hours."] },
        { role: "Volunteer Web Assistant", org: "Campus Food Pantry", dates: "Jan 2026 – May 2026", bullets: ["Rebuilt the pickup-hours page so it loads on a phone in under 2 seconds.", "Organized 60+ volunteer shift signups in a shared spreadsheet."] },
      ],
      projects: [{ name: "Study Sprint", dates: "Spring 2026", bullets: ["Built a small Pomodoro timer with a partner using React and browser storage.", "Ran 5 usability tests and simplified the setup flow from 4 steps to 2."] }],
      skills: ["Python", "JavaScript", "React", "Git", "Figma", "Technical writing"],
    },
    applications: [
      { id: "app-1", company: "Northstar Labs", role: "Software Engineering Intern", status: "applied", appliedAt: daysAgoIso(4, 10).slice(0, 10), contact: "Riley Kim, recruiter", followUpAt: at(3, 9, 0), notes: "Applied through the campus career fair portal. Referred by Maya's cousin.", history: [{ at: daysAgoIso(4, 10), label: "Applied" }] },
      { id: "app-2", company: "State University IT", role: "Student Web Assistant", status: "interview", appliedAt: daysAgoIso(9, 10).slice(0, 10), contact: "Morgan Lee, hiring manager", followUpAt: at(1, 9, 0), notes: "Portfolio review scheduled. Bring the Study Sprint case study.", history: [{ at: daysAgoIso(9, 10), label: "Applied" }, { at: daysAgoIso(2, 14), label: "Interview scheduled" }] },
    ],
    networking: [{ id: "net-1", name: "Riley Kim", org: "Northstar Labs", role: "Campus recruiter", metAt: "Fall career fair", lastContact: daysAgoIso(4, 10).slice(0, 10), nextFollowUp: at(3, 9, 0).slice(0, 10), notes: "Talked about the summer intern program and their accessibility team." }],
    portfolio: { headline: "Alex Rivera — CS student & builder", about: "I build calm, accessible study tools and enjoy explaining hard ideas simply.", links: [{ label: "GitHub", url: "https://github.com/" }, { label: "Email", url: "mailto:alex.rivera@example.edu" }], published: false },
    gradSchool: { exam: "GRE", targetDate: at(90, 9, 0).slice(0, 10), weeklyHours: 4, tasks: [{ id: "gs-1", label: "Take a full-length practice test", done: true }, { id: "gs-2", label: "Review quantitative error log", done: false }, { id: "gs-3", label: "Shortlist 6 programs", done: false }, { id: "gs-4", label: "Draft personal statement outline", done: false }], statementDraft: "" },
  });

  /* --------------------------- Notifications -------------------------- */
  const welcomeAt = new Date(now.getTime() - 2 * 3600_000).toISOString();
  db.prepare("INSERT INTO notifications (id, user_id, title, body, kind, created_at) VALUES (?, ?, ?, ?, 'info', ?)").run(createId("ntf"), userId, "Welcome to Blue Book", "Your sample semester is ready. Edit anything, or record your first lecture when you are ready.", welcomeAt);
  db.prepare("INSERT INTO notifications (id, user_id, title, body, kind, created_at) VALUES (?, ?, ?, ?, 'calendar', ?)").run(createId("ntf"), userId, "Problem Set 3 is coming up", "It is due tomorrow at 11:59 PM and worth 10% of your ECON grade.", new Date(now.getTime() - 30 * 60_000).toISOString());

  // A small settings touch for the sample account: keep quiet hours on.
  const settings = getSettings(userId);
  saveSettings(userId, { theme: settings.theme, notifications: settings.notifications });
}

/** CLI entry: npm run seed → creates or refreshes demo@bluebook.app. */
async function main(): Promise<void> {
  await initCrypto();
  const db = getDb();
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get("demo@bluebook.app") as { id: string } | undefined;
  if (existing) {
    console.log("Demo user already exists. Email: demo@bluebook.app · Password: bluebook123");
    return;
  }
  const user = createUser({ email: "demo@bluebook.app", password: "bluebook123", isGuest: false, displayName: "Alex Rivera" });
  getDb().prepare("UPDATE users SET email_verified_at = ? WHERE id = ?").run(new Date().toISOString(), user.id);
  await seedUserWorkspace(user.id);
  console.log("Seeded demo account. Email: demo@bluebook.app · Password: bluebook123");
}

if (typeof process !== "undefined" && process.argv?.[1] && typeof import.meta.url === "string" && import.meta.url.startsWith("file:") && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(() => process.exit(0)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
