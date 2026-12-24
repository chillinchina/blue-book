import { describe, expect, it } from "vitest";
import { ADULTING_GUIDES, CATEGORY_LABELS } from "../../apps/web/src/data/adultingGuides";
import { US_SCHOOLS, US_SCHOOL_COUNT, US_STATE_NAMES, findSchool, searchSchools } from "../../apps/web/src/lib/schools";

describe("adulting guide library", () => {
  it("adds 200 unique, long guides across ten categories", () => {
    expect(ADULTING_GUIDES).toHaveLength(200);
    expect(new Set(ADULTING_GUIDES.map((guide) => guide.id)).size).toBe(200);
    expect(new Set(ADULTING_GUIDES.map((guide) => guide.title)).size).toBe(200);
    const coreIds = new Set(["laundry", "cooking", "car", "moving"]);
    expect(ADULTING_GUIDES.some((guide) => coreIds.has(guide.id))).toBe(false);

    for (const category of Object.keys(CATEGORY_LABELS)) {
      expect(ADULTING_GUIDES.filter((guide) => guide.category === category)).toHaveLength(20);
    }

    const wrongStepCount = ADULTING_GUIDES.filter((guide) => guide.steps.length !== 6).map((guide) => guide.title);
    expect(wrongStepCount).toEqual([]);

    const shortSteps = ADULTING_GUIDES.flatMap((guide) =>
      guide.steps
        .filter((step) => step.body.trim().split(/\s+/).length < 40 || step.body.length < 170)
        .map((step) => `${guide.title}: ${step.title}`),
    );
    expect(shortSteps.slice(0, 5)).toEqual([]);

    const shortGuides = ADULTING_GUIDES.filter(
      (guide) => guide.steps.reduce((sum, step) => sum + step.body.trim().split(/\s+/).length, 0) < 280,
    ).map((guide) => guide.title);
    expect(shortGuides).toEqual([]);

    expect(ADULTING_GUIDES.every((guide) => guide.readMinutes >= 4)).toBe(true);
    expect(ADULTING_GUIDES.every((guide) => Boolean(guide.subtitle) && Boolean(guide.icon) && Boolean(guide.accent))).toBe(true);
  });

  it("handles crisis, legal, medical, and money topics with the right cautions", () => {
    const text = (id: string) => {
      const guide = ADULTING_GUIDES.find((item) => item.id === id);
      expect(guide, id).toBeDefined();
      return `${guide!.subtitle} ${guide!.steps.map((step) => `${step.title} ${step.body}`).join(" ")}`;
    };
    expect(text("support-friend-crisis")).toMatch(/988/);
    expect(text("support-friend-crisis")).toMatch(/911/);
    expect(text("taxes-first")).toMatch(/not tax advice/i);
    expect(text("credit-basics")).toMatch(/not financial advice|not tax advice|general education/i);
    expect(text("tenant-rights")).toMatch(/legal aid|state|local|official/i);
    expect(text("mental-health-support")).toMatch(/counsel|therapist|emergency|988|campus/i);
    expect(text("negotiate-salary")).toMatch(/not financial or legal advice/i);
    expect(text("sextortion-help")).toMatch(/ic3\.gov|Take It Down|988/i);
    expect(text("unhealthy-relationship")).toMatch(/1-800-799-7233|911/i);
    expect(text("eviction-notice")).toMatch(/legal aid|court/i);
    expect(text("work-injury")).toMatch(/workers' compensation/i);
  });
});

describe("U.S. school directory", () => {
  it("lists 5,914 active IPEDS institutions and covers all states and DC", () => {
    expect(US_SCHOOLS).toHaveLength(US_SCHOOL_COUNT);
    expect(US_SCHOOL_COUNT).toBeGreaterThan(5900);

    const states = new Set(US_SCHOOLS.map((school) => school.state));
    for (const code of Object.keys(US_STATE_NAMES)) expect(states.has(code), code).toBe(true);
    expect(states.size).toBe(Object.keys(US_STATE_NAMES).length);

    const keys = US_SCHOOLS.map((school) => `${school.name}|${school.city}|${school.state}`);
    expect(new Set(keys).size).toBe(US_SCHOOLS.length);
    expect(new Set(US_SCHOOLS.map((school) => school.value)).size).toBe(US_SCHOOLS.length);
    for (const school of US_SCHOOLS) {
      expect(school.name.trim().length, school.name).toBeGreaterThan(0);
      expect(school.name.length).toBeLessThanOrEqual(120);
      expect(school.value.length, school.value).toBeLessThanOrEqual(120);
      expect(school.city.trim().length).toBeGreaterThan(0);
      expect(US_STATE_NAMES[school.state], school.state).toBeTruthy();
    }

    const names = new Set(US_SCHOOLS.map((school) => school.name));
    for (const expected of [
      "Harvard University",
      "Massachusetts Institute of Technology",
      "University of California-Los Angeles",
      "Tulsa Welding School-Jacksonville",
    ]) {
      expect(names.has(expected), expected).toBe(true);
    }
    expect(US_SCHOOLS.some((school) => school.name.includes("Community College"))).toBe(true);
  });

  it("searches by name, nickname, abbreviation, city, and state", () => {
    expect(searchSchools("ucla", 5).schools[0]?.name).toBe("University of California-Los Angeles");
    expect(searchSchools("MIT", 5).schools[0]?.name).toBe("Massachusetts Institute of Technology");
    expect(searchSchools("tamu", 5).schools[0]?.name).toBe("Texas A&M University-College Station");
    expect(searchSchools("bama", 5).schools[0]?.name).toBe("The University of Alabama");
    expect(searchSchools("cal", 5).schools[0]?.name).toBe("University of California-Berkeley");
    expect(searchSchools("uga", 5).schools[0]?.name).toBe("University of Georgia");
    expect(searchSchools("mt holyoke", 5).schools[0]?.name).toBe("Mount Holyoke College");
    expect(searchSchools("harvard", 5).schools[0]?.name).toBe("Harvard University");
    expect(searchSchools("miami dade", 5).schools[0]?.name).toBe("Miami Dade College");

    const glendale = searchSchools("glendale community college arizona", 5).schools;
    expect(glendale[0]).toMatchObject({ name: "Glendale Community College", state: "AZ" });
    const glendaleAll = searchSchools("glendale community college", 10).schools;
    expect(glendaleAll.some((school) => school.name === "Glendale Community College" && school.state === "CA")).toBe(true);

    expect(searchSchools("zzzzzz", 5)).toEqual({ schools: [], total: 0 });
    const all = searchSchools("", 10);
    expect(all.total).toBe(US_SCHOOL_COUNT);
    expect(all.schools).toHaveLength(10);
  });

  it("tells same-named campuses apart and resolves saved values", () => {
    const glendaleAz = US_SCHOOLS.find((school) => school.name === "Glendale Community College" && school.state === "AZ");
    const glendaleCa = US_SCHOOLS.find((school) => school.name === "Glendale Community College" && school.state === "CA");
    expect(glendaleAz?.value).toBe("Glendale Community College — Glendale, AZ");
    expect(glendaleCa?.value).toBe("Glendale Community College — Glendale, CA");
    expect(findSchool("Glendale Community College")).toBeUndefined();
    expect(findSchool(glendaleCa!.value)).toMatchObject({ name: "Glendale Community College", city: "Glendale", state: "CA" });
    expect(findSchool(glendaleAz!.value)).toMatchObject({ state: "AZ" });

    expect(findSchool("University of California-Los Angeles")).toMatchObject({ city: "Los Angeles", state: "CA" });
    expect(findSchool("ucla")?.name).toBe("University of California-Los Angeles");
    expect(findSchool("  harvard   university ")).toMatchObject({ name: "Harvard University", city: "Cambridge", state: "MA" });
    expect(findSchool("State University")).toBeUndefined();
    expect(findSchool("")).toBeUndefined();
  });
});
