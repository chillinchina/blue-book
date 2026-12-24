import { describe, expect, it } from "vitest";
import {
  ALUMNI_QUESTIONS, DEFAULT_OFFER_WEIGHTS, GRAD_MATERIALS, INTERVIEW_QUESTIONS, analyzeResume, buildAlumniEmail,
  buildCareerFairFollowUp, buildRecommendationReminderEmail, buildRecommendationRequestEmail, compareOffers, countWords,
  coursesFromApi, extractKeywords, findScheduleConflicts, findTightGaps, formatInternshipLog, formatPortfolioText, gradProgress,
  internLogTotalHours, nextInterviewQuestion, normalizeResumeFeedback, parseClockMinutes, pitchStats, planProgress,
  scoreInterviewAnswer,
  type ClassSlot, type GradProgram, type InternLogEntry, type JobOffer, type PortfolioProject, type SkillAction, type WorkShift,
} from "../../apps/web/src/lib/careerPlus";

const jobPost =
  "We are looking for a research assistant with data analysis, Python, and strong written communication. " +
  "You will support customer service projects, manage social media, and help with event planning. " +
  "Attention to detail and Excel are required. Python is used every day for data cleaning.";

function offer(overrides: Partial<JobOffer> = {}): JobOffer {
  return {
    id: "o1", company: "North Labs", role: "Analyst", baseSalary: 60000, signingBonus: 0, relocation: 0, annualBonus: 0,
    costIndex: 100, remoteDays: 0, benefitsNotes: "", growth: 3, ...overrides,
  };
}

describe("keyword extraction and resume matching", () => {
  it("finds skill phrases and frequent words, and skips filler words", () => {
    const keywords = extractKeywords(jobPost);
    expect(keywords).toContain("data analysis");
    expect(keywords).toContain("written communication");
    expect(keywords).toContain("python");
    expect(keywords).toContain("excel");
    expect(keywords).not.toContain("with");
    expect(keywords).not.toContain("looking");
    // "python" appears twice, so it comes before words that appear once.
    expect(keywords.indexOf("python")).toBeLessThan(keywords.indexOf("excel"));
  });

  it("handles empty text and respects the limit", () => {
    expect(extractKeywords("")).toEqual([]);
    expect(extractKeywords("alpha beta gamma delta epsilon zeta eta theta", 3)).toHaveLength(3);
  });

  it("reports matched and missing keywords with percent and honest suggestions", () => {
    const resume = "Research assistant. I used Python for data analysis and ran social media for a club. I wrote 12 reports and helped 40 students.";
    const analysis = analyzeResume(resume, jobPost);
    expect(analysis.keywords.length).toBeGreaterThan(3);
    expect(analysis.matched).toContain("python");
    expect(analysis.matched).toContain("data analysis");
    expect(analysis.matched).toContain("social media");
    expect(analysis.missing).toContain("customer service");
    expect(analysis.matchPercent).toBe(Math.round((analysis.matched.length / analysis.keywords.length) * 100));
    expect(analysis.suggestions.some((line) => line.includes("customer service") && line.includes("only if you have real experience"))).toBe(true);
    expect(analysis.suggestions.some((line) => line.includes("numbers"))).toBe(false);
  });

  it("suggests adding numbers and detail for a thin resume", () => {
    const analysis = analyzeResume("I helped in a lab.", jobPost);
    expect(analysis.matchPercent).toBe(0);
    expect(analysis.suggestions.some((line) => line.includes("real numbers"))).toBe(true);
    expect(analysis.suggestions.some((line) => line.includes("more real detail"))).toBe(true);
  });

  it("handles an empty job post without crashing", () => {
    const analysis = analyzeResume("Some resume text", "");
    expect(analysis.keywords).toEqual([]);
    expect(analysis.matchPercent).toBe(0);
    expect(analysis.suggestions.some((line) => line.includes("Paste a longer job post"))).toBe(true);
  });

  it("counts words in text", () => {
    expect(countWords("I built a two-page app, didn't I?")).toBe(7);
    expect(countWords("")).toBe(0);
  });
});

describe("offer comparison", () => {
  it("adds first-year pay and adjusts for local cost", () => {
    const [result] = compareOffers([offer({ signingBonus: 5000, relocation: 2000, annualBonus: 3000, costIndex: 125 })]);
    expect(result.totalComp).toBe(70000);
    expect(result.adjustedComp).toBe(56000);
    expect(result.rank).toBe(1);
    expect(result.isBest).toBe(true);
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });

  it("ranks the better paying offer first when pay has all the weight", () => {
    const low = offer({ id: "low", company: "Small Co", baseSalary: 45000 });
    const high = offer({ id: "high", company: "Big Co", baseSalary: 75000 });
    const results = compareOffers([low, high], { pay: 100, cost: 0, growth: 0, flexibility: 0 });
    expect(results.map((item) => item.id)).toEqual(["high", "low"]);
    expect(results[0].isBest).toBe(true);
    expect(results[0].score).toBe(100);
    expect(results[1].rank).toBe(2);
  });

  it("lets local cost change the winner when cost weight is high", () => {
    const priced = offer({ id: "priced", company: "Bay City", baseSalary: 90000, costIndex: 200 });
    const cheap = offer({ id: "cheap", company: "Midwest", baseSalary: 65000, costIndex: 90 });
    const costHeavy = compareOffers([priced, cheap], { pay: 0, cost: 100, growth: 0, flexibility: 0 });
    expect(costHeavy[0].id).toBe("cheap");
    const payHeavy = compareOffers([priced, cheap], { pay: 100, cost: 0, growth: 0, flexibility: 0 });
    expect(payHeavy[0].id).toBe("priced");
  });

  it("uses remote days and growth with their weights", () => {
    const office = offer({ id: "office", remoteDays: 0, growth: 5 });
    const remote = offer({ id: "remote", remoteDays: 5, growth: 1 });
    const flexWins = compareOffers([office, remote], { pay: 0, cost: 0, growth: 0, flexibility: 100 });
    expect(flexWins[0].id).toBe("remote");
    const growthWins = compareOffers([office, remote], { pay: 0, cost: 0, growth: 100, flexibility: 0 });
    expect(growthWins[0].id).toBe("office");
  });

  it("falls back to default weights when all weights are zero, and handles no offers", () => {
    const zero = { pay: 0, cost: 0, growth: 0, flexibility: 0 };
    const results = compareOffers([offer()], zero);
    expect(results).toHaveLength(1);
    expect(results[0].score).toBeGreaterThan(0);
    expect(compareOffers([])).toEqual([]);
    expect(DEFAULT_OFFER_WEIGHTS.pay).toBeGreaterThan(0);
  });
});

describe("schedule conflict checks", () => {
  const classes: ClassSlot[] = [
    { id: "c1", name: "Biology", days: [0, 2], startTime: "09:00", endTime: "10:15" },
    { id: "c2", name: "Writing", days: [1], startTime: "13:00", endTime: "14:30" },
    { id: "c3", name: "No time", days: [0], startTime: null, endTime: null },
  ];
  const shifts: WorkShift[] = [
    { id: "s1", title: "Cafe", day: 0, start: "10:00", end: "14:00" },
    { id: "s2", title: "Library", day: 2, start: "09:45", end: "11:00" },
    { id: "s3", title: "Evening", day: 1, start: "10:00", end: "12:00" },
  ];

  it("parses 24-hour clock times and rejects bad values", () => {
    expect(parseClockMinutes("09:30")).toBe(570);
    expect(parseClockMinutes("23:59")).toBe(1439);
    expect(parseClockMinutes("24:00")).toBeNull();
    expect(parseClockMinutes("9am")).toBeNull();
    expect(parseClockMinutes("")).toBeNull();
  });

  it("finds overlapping shifts with the exact overlap window", () => {
    const conflicts = findScheduleConflicts(classes, shifts);
    expect(conflicts).toHaveLength(2);
    const bio = conflicts.find((item) => item.shiftId === "s1");
    expect(bio).toMatchObject({ classId: "c1", className: "Biology", day: 0, startMin: 600, endMin: 615, minutes: 15 });
    const lib = conflicts.find((item) => item.shiftId === "s2");
    expect(lib).toMatchObject({ classId: "c1", day: 2, startMin: 585, endMin: 615, minutes: 30 });
    expect(conflicts.some((item) => item.shiftId === "s3")).toBe(false);
  });

  it("finds tight gaps on both sides of a class and ignores gaps of 30 minutes or more", () => {
    const gaps = findTightGaps(classes, [{ id: "s2", title: "Library", day: 2, start: "10:40", end: "12:00" }], 30);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ shiftId: "s2", classId: "c1", day: 2, gapMinutes: 25, before: "class-first" });
    // A gap of exactly 30 minutes is not shorter than 30, so it is left out until the limit is 31.
    const exact = findTightGaps(classes, [{ id: "s2", title: "Library", day: 2, start: "10:45", end: "12:00" }], 30);
    expect(exact).toEqual([]);
    const wider = findTightGaps(classes, [{ id: "s2", title: "Library", day: 2, start: "10:45", end: "12:00" }], 31);
    expect(wider).toHaveLength(1);
    const beforeClass = findTightGaps(classes, [{ id: "s4", title: "Desk", day: 1, start: "12:00", end: "12:45" }], 30);
    expect(beforeClass).toHaveLength(1);
    expect(beforeClass[0]).toMatchObject({ gapMinutes: 15, before: "shift-first", className: "Writing" });
  });

  it("ignores bad times and overnight shifts", () => {
    const bad: WorkShift[] = [
      { id: "x", title: "Bad", day: 0, start: "25:00", end: "26:00" },
      { id: "y", title: "Overnight", day: 0, start: "22:00", end: "06:00" },
    ];
    expect(findScheduleConflicts(classes, bad)).toEqual([]);
    expect(findTightGaps(classes, bad)).toEqual([]);
  });

  it("maps /api/courses meetingDays rows into slots without crashing", () => {
    const apiCourses = [
      { id: "c1", name: "Biology", code: "BIO 101", meetingDays: [0, 2], startTime: "09:00", endTime: "10:15", location: "Hall 2" },
      { id: "c2", name: "Bad days", meetingDays: "Monday", startTime: "09:00", endTime: "10:00" },
    ];
    const slots = coursesFromApi(apiCourses);
    expect(slots).toHaveLength(2);
    expect(slots[0]).toMatchObject({ id: "c1", name: "Biology", days: [0, 2], startTime: "09:00", endTime: "10:15" });
    expect(slots[1].days).toEqual([]);
    const shift: WorkShift[] = [{ id: "s1", title: "Dining hall", day: 0, start: "09:00", end: "14:00" }];
    const conflicts = findScheduleConflicts(slots, shift);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ classId: "c1", className: "Biology", minutes: 75 });
    expect(findTightGaps(slots, shift)).toEqual([]);
    // A saved slot with no days array must not crash the helpers.
    expect(findScheduleConflicts([{ id: "x", name: "Broken", startTime: "09:00", endTime: "10:00" } as ClassSlot], shift)).toEqual([]);
    expect(findTightGaps([{ id: "x", name: "Broken", startTime: "09:00", endTime: "10:00" } as ClassSlot], shift)).toEqual([]);
    expect(coursesFromApi(null)).toEqual([]);
    expect(coursesFromApi([{ name: "No id" }, null])).toEqual([]);
  });
});

describe("interview helpers", () => {
  it("cycles questions per track", () => {
    const bank = INTERVIEW_QUESTIONS.behavioral;
    expect(nextInterviewQuestion("behavioral", 0)).toBe(bank[0]);
    expect(nextInterviewQuestion("behavioral", bank.length)).toBe(bank[0]);
    expect(nextInterviewQuestion("internship", -3)).toBe(INTERVIEW_QUESTIONS.internship[0]);
    expect(INTERVIEW_QUESTIONS.general.length).toBeGreaterThan(2);
  });

  it("scores a specific STAR answer higher than a vague one", () => {
    const strong = scoreInterviewAnswer(
      "When our group project fell behind, I led a plan to split the work. First I organized a shared sheet, then I built the data analysis in Python. As a result we finished 2 days early and improved our grade by 10 points.",
    );
    const weak = scoreInterviewAnswer("I am a hard worker and I like to help people.");
    expect(strong.score).toBeGreaterThan(weak.score);
    expect(strong.score).toBeGreaterThanOrEqual(75);
    expect(strong.strengths.some((line) => line.includes("number"))).toBe(true);
    expect(strong.strengths.some((line) => line.includes("outcome") || line.includes("action"))).toBe(true);
    expect(weak.improvements.some((line) => line.includes("number"))).toBe(true);
    expect(weak.improvements.some((line) => line.includes("STAR") || line.includes("action verb"))).toBe(true);
    expect(strong.score).toBeLessThanOrEqual(100);
  });

  it("returns zero for an empty answer and notes filler words", () => {
    expect(scoreInterviewAnswer("   ")).toMatchObject({ score: 0, wordCount: 0 });
    const filler = scoreInterviewAnswer("Um, I basically helped with a project, actually, literally, um, and it was good.");
    expect(filler.improvements.some((line) => line.includes("filler"))).toBe(true);
  });

  it("penalizes very long answers", () => {
    const long = scoreInterviewAnswer("I worked on a team project with data and numbers 42. ".repeat(40));
    expect(long.wordCount).toBeGreaterThan(260);
    expect(long.improvements.some((line) => line.includes("Shorten"))).toBe(true);
    expect(long.score).toBeLessThan(100);
  });

  it("normalizes AI resume feedback safely", () => {
    expect(normalizeResumeFeedback(null)).toBeNull();
    expect(normalizeResumeFeedback({})).toBeNull();
    const parsed = normalizeResumeFeedback({
      score: 140, summary: "Good start", strengths: ["Clear"], missingKeywords: "not-an-array",
      issues: ["Add dates"], questions: [1, "  "], tailoringSuggestions: ["Move skills up"],
    });
    expect(parsed).toMatchObject({
      score: 100, summary: "Good start", strengths: ["Clear"], missingKeywords: [], issues: ["Add dates"], questions: [],
      tailoringSuggestions: ["Move skills up"],
    });
  });
});

describe("career fair, grad school, and letters", () => {
  it("measures pitch length against 30 seconds", () => {
    const short = pitchStats("Hi, I am Maya. I study biology and I am looking for a summer research role.");
    expect(short.words).toBeGreaterThan(10);
    expect(short.seconds).toBe(Math.round((short.words / 130) * 60));
    expect(short.tooLong).toBe(false);
    expect(pitchStats(Array.from({ length: 90 }, () => "word").join(" ")).tooLong).toBe(true);
    expect(pitchStats("").words).toBe(0);
  });

  it("builds a follow-up email with real inputs", () => {
    const mail = buildCareerFairFollowUp({ company: "North Labs", role: "Analyst", studentName: "Maya Chen", recruiterName: "Sam" });
    expect(mail.subject).toContain("Maya Chen");
    expect(mail.body).toContain("Dear Sam,");
    expect(mail.body).toContain("Analyst role at North Labs");
    expect(buildCareerFairFollowUp({ company: "", studentName: "" }).body).toContain("[Company]");
  });

  it("tracks grad school materials, progress, next item, and days left", () => {
    const program: GradProgram = {
      id: "g1", school: "State", program: "MPH", deadline: "2027-01-15", notes: "",
      materials: { application: true, fee: true, transcript: true, statement: false, testScores: false, recommendations: false, interview: false },
    };
    const progress = gradProgress(program.materials, program.deadline, "2026-12-20");
    expect(progress.done).toBe(3);
    expect(progress.total).toBe(GRAD_MATERIALS.length);
    expect(progress.percent).toBe(Math.round((3 / GRAD_MATERIALS.length) * 100));
    expect(progress.next).toBe("Statement of purpose");
    expect(progress.daysLeft).toBe(26);
    expect(gradProgress({}, "").daysLeft).toBeNull();
    expect(gradProgress({}, "").next).toBe("Application form");
  });

  it("builds recommendation request and reminder emails with highlights", () => {
    const input = {
      recommender: "Dr. Rivera", studentName: "Maya Chen", courseOrRole: "BIO 201 lab", deadline: "January 15, 2027",
      highlights: ["Earned an A on the final lab report", "  "], program: "the MPH program",
    };
    const request = buildRecommendationRequestEmail(input);
    expect(request.subject).toContain("Maya Chen");
    expect(request.body).toContain("Dear Dr. Rivera,");
    expect(request.body).toContain("BIO 201 lab");
    expect(request.body).toContain("the MPH program");
    expect(request.body).toContain("- Earned an A on the final lab report");
    expect(request.body).toContain("January 15, 2027");
    const reminder = buildRecommendationReminderEmail({ ...input, highlights: [] });
    expect(reminder.subject).toContain("Quick check-in");
    expect(reminder.body).toContain("the MPH program");
    expect(reminder.body).toContain("January 15, 2027");
    expect(buildRecommendationRequestEmail({ ...input, recommender: "", studentName: "", courseOrRole: "", deadline: "", highlights: [] }).body).toContain("[Your name]");
  });

  it("builds an alumni email with selected questions", () => {
    const mail = buildAlumniEmail({
      name: "Jordan Lee", company: "City Health", role: "Coordinator", program: "Public health", studentName: "Maya",
      questions: ALUMNI_QUESTIONS.slice(0, 2).map((question) => question.text),
    });
    expect(mail.subject).toContain("Public health");
    expect(mail.body).toContain("Dear Jordan Lee,");
    expect(mail.body).toContain("Coordinator at City Health");
    expect(mail.body).toContain(ALUMNI_QUESTIONS[0].text);
    expect(mail.body).not.toContain(ALUMNI_QUESTIONS[4].text);
    const bare = buildAlumniEmail({ name: "", studentName: "", questions: [] });
    expect(bare.body).toContain("Dear there,");
    expect(bare.body).toContain("What advice do you have");
  });
});

describe("portfolio, skill plan, and internship log", () => {
  it("formats a portfolio summary", () => {
    const projects: PortfolioProject[] = [
      { id: "p1", title: "Campus water study", course: "ENVS 210", kind: "research", dates: "Spring 2026", description: "Tested 12 fountains.", skills: ["Excel", "interviews"], link: "https://example.com/water" },
      { id: "p2", title: "Policy brief", course: "", kind: "paper", dates: "", description: "", skills: [], link: "" },
    ];
    const text = formatPortfolioText("Maya class project portfolio", projects);
    expect(text).toContain("Maya class project portfolio");
    expect(text).toContain("Campus water study (Research)");
    expect(text).toContain("ENVS 210 · Spring 2026");
    expect(text).toContain("Skills: Excel, interviews");
    expect(text).toContain("https://example.com/water");
    expect(text).toContain("Policy brief (Paper)");
    expect(formatPortfolioText("", [])).toContain("No projects added yet.");
  });

  it("tracks skill-plan progress", () => {
    const actions: SkillAction[] = [
      { id: "a1", skill: "Excel", type: "course", task: "Module 2", due: "", done: true },
      { id: "a2", skill: "SQL", type: "practice", task: "", due: "", done: false },
    ];
    expect(planProgress(actions)).toEqual({ done: 1, total: 2, percent: 50 });
    expect(planProgress([])).toEqual({ done: 0, total: 0, percent: 0 });
  });

  it("totals and formats the internship weekly log", () => {
    const entries: InternLogEntry[] = [
      { id: "l2", week: "10", dates: "Mar 9–13", hours: 12, tasks: "Observed intake", supervisor: "A. Patel", reflection: "Learned to listen first", goal: "Intake skills", signedOff: true },
      { id: "l1", week: "2", dates: "Feb 2–6", hours: 7.5, tasks: "Shadowed team", supervisor: "A. Patel", reflection: "", goal: "", signedOff: false },
    ];
    expect(internLogTotalHours(entries)).toBe(19.5);
    const text = formatInternshipLog(entries, "Internship", "Maya Chen");
    expect(text).toContain("Internship weekly log for Maya Chen");
    expect(text).toContain("Total hours: 19.5");
    // Weeks sort by number, so week 2 comes before week 10 even though it was added later.
    expect(text.indexOf("Week 2")).toBeLessThan(text.indexOf("Week 10"));
    expect(text).toContain("supervisor signed off");
    expect(text).toContain("Tasks: Observed intake");
    expect(formatInternshipLog([], "Internship", "")).toContain("No entries yet.");
  });
});
