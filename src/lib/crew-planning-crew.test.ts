import { describe, expect, it } from "vitest";
import {
  crewClashWeeks,
  ensureYearSeeded,
  emptyPlanningBook,
  projectPeakCrew,
  projectsForYear,
  readPlanningBook,
} from "@/lib/crew-workforce-planning";
import { daysAtSite, firstNameOf } from "@/lib/crew-planning-history";

describe("overlook crew", () => {
  const projects = projectsForYear(ensureYearSeeded(emptyPlanningBook(), 2027).book, 2027);
  const byName = (name: string) => projects.find((row) => row.name === name)!;

  it("seeded projects start with no crew", () => {
    expect(projects.every((row) => Array.isArray(row.crew) && row.crew.length === 0)).toBe(true);
  });

  it("peak crew is the most people in any phase", () => {
    expect(projectPeakCrew(byName("WTP - Civil"))).toBe(12);
    expect(projectPeakCrew(byName("Steam - Phase B"))).toBe(0);
  });

  it("reads crew, drops bad and duplicate rows", () => {
    const book = readPlanningBook({
      projects: [
        {
          id: "x",
          name: "X",
          year: 2027,
          crew: [
            { personId: "a", name: "Ann Lee", role: "Foreman" },
            { personId: "a", name: "Ann Lee", role: "Operator" },
            { name: "no id" },
          ],
        },
      ],
    });
    expect(book.projects[0]!.crew).toEqual([{ personId: "a", name: "Ann Lee", role: "Foreman" }]);
  });

  it("flags a person on two jobs in the same week, ignoring Lost", () => {
    const member = { personId: "p1", name: "Sam", role: "Operator" };
    const wtp = { ...byName("WTP - Civil"), crew: [member] }; // from 7 Jun
    const cctv = { ...byName("CCTV - Civil"), crew: [member] }; // 7 Jun – 11 Jul
    const lost = { ...byName("QEW & Nipisa"), crew: [member] };
    const weeks = ["2027-05-31", "2027-06-07", "2027-07-05", "2027-07-12"];
    expect([...crewClashWeeks([wtp, cctv, lost], "p1", weeks)]).toEqual(["2027-06-07", "2027-07-05"]);
    expect(crewClashWeeks([wtp, lost], "p1", weeks).size).toBe(0);
  });

  it("history helpers", () => {
    expect(firstNameOf("Mike Smith")).toBe("Mike");
    const info = {
      personId: "p",
      name: "Mike",
      firstName: "Mike",
      role: "Operator",
      category: "Regular" as const,
      total: 50,
      bySite: { Iqaluit: 40, "Pond Inlet": 10 },
      usualSite: "Iqaluit",
    };
    expect(daysAtSite(info, "iqaluit")).toBe(40);
    expect(daysAtSite(info, "Alert")).toBe(0);
  });
});

describe("crew order", () => {
  it("managers first, then surveyors, operators, labourers", async () => {
    const { roleRank } = await import("@/lib/crew-planning-history");
    const roles = ["Labourer", "Operator/Truck Driver", "Surveyor", "Manager", "Mechanic"];
    expect([...roles].sort((a, b) => roleRank(a) - roleRank(b))).toEqual([
      "Manager",
      "Surveyor",
      "Mechanic",
      "Operator/Truck Driver",
      "Labourer",
    ]);
  });
});

describe("placement helpers", () => {
  it("still to name, signed beats pending, free people, mix", async () => {
    const lib = await import("@/lib/crew-workforce-planning");
    const { crewMixLabel } = await import("@/lib/crew-planning-history");
    const all = lib.projectsForYear(lib.ensureYearSeeded(lib.emptyPlanningBook(), 2027).book, 2027);
    const sam = { personId: "p1", name: "Sam", role: "Operator" };
    const ann = { personId: "p2", name: "Ann", role: "Manager" };
    const projects = all.map((row) =>
      row.name === "WTP - Civil" ? { ...row, crew: [sam, ann] } : row.name === "Daycare - Pile" ? { ...row, crew: [sam] } : row,
    );
    // Pond Inlet, week of 14 Jun: WTP Civil needs 12 (2 named) → 10 still to name on signed work.
    expect(lib.stillToNameForWeek(projects, "Pond Inlet", "2027-06-14", "Contracted")).toBe(10);
    // Daycare - Pile (pending, 5) with Sam named → 4 more if pending won.
    expect(lib.stillToNameForWeek(projects, "Pond Inlet", "2027-06-14", "Pending")).toBe(4);
    const daycare = projects.find((row) => row.name === "Daycare - Pile")!;
    expect(lib.signedJobsInTheWay(projects, "p1", daycare)).toEqual(["WTP - Civil"]);
    const wtp = projects.find((row) => row.name === "WTP - Civil")!;
    expect(lib.signedJobsInTheWay(projects, "p1", wtp)).toEqual([]);
    const placed = lib.placedPeopleForWeek(projects, "2027-06-14");
    expect(placed.has("p1") && placed.has("p2")).toBe(true);
    expect(lib.placedPeopleForWeek(projects, "2027-01-04").size).toBe(0);
    expect(crewMixLabel(["Labourer", "Manager", "Operator/Truck Driver", "Labourer"])).toBe(
      "1 Manager · 1 Operator · 2 Labourers",
    );
  });
});

describe("day and week headcount", () => {
  it("a mid-week change counts the busiest day, not both phases added", async () => {
    const lib = await import("@/lib/crew-workforce-planning");
    const project = {
      id: "t",
      year: 2027,
      name: "T",
      site: "Iqaluit",
      location: "",
      workType: "Civil" as const,
      status: "Contracted" as const,
      notes: "",
      crew: [],
      // Starts Wednesday 9 Jun with 5; from Saturday 12 Jun it is 7.
      phases: [
        { from: "2027-06-09", to: "2027-06-11", crew: 5 },
        { from: "2027-06-12", to: "2027-06-30", crew: 7 },
      ],
    };
    expect(lib.crewForDay(project, "2027-06-07")).toBe(0);
    expect(lib.crewForDay(project, "2027-06-08")).toBe(0);
    expect(lib.crewForDay(project, "2027-06-09")).toBe(5);
    expect(lib.crewForDay(project, "2027-06-12")).toBe(7);
    // Week of 7 Jun: busiest day is 7 (not 5 + 7 = 12).
    expect(lib.crewForWeek(project, "2027-06-07")).toBe(7);
  });
});
