import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/dates";
import { matchWorked, parseWorked, siteForJob, workedForRange, workedJobLabel } from "@/lib/crew-worked";

const data = {
  from: "2026-06-01",
  to: "2026-06-07",
  jobs: { "1188": "Kugluktuk Runway", "1430-5000": "Yard/Garage/Maintenance/Misc.", "1670-1000": "As & When" },
  people: {
    "Trevor Anstey": { trade: "Labourer (Southern)", days: "2026-06-02|1188=11.5;2026-06-03|1188=10,1430-5000=3;2026-06-04|1430-5000=8" },
    "Kirk Clifford": { trade: "Operator", days: "2026-06-02|1670-1000=10" },
    "Local Person": { trade: "Labourer", days: "2026-06-02|1188=10" },
  },
};

describe("B2W worked days", () => {
  it("maps job numbers to sites", () => {
    expect(siteForJob("1430-2510")).toBe("IQA");
    expect(siteForJob("1670-Quarry")).toBe("POND");
    expect(siteForJob("1184")).toBe("ALRT");
    expect(siteForJob("1188")).toBe("KUG");
    expect(workedJobLabel("1670-1000", "As & When")).toBe("As & When (Pond Inlet)");
  });

  it("links names, including known spelling differences", () => {
    const worked = parseWorked(data);
    const { byPersonId, unmatched } = matchWorked(
      [
        { id: "t", name: "Trevor  Anstey" },
        { id: "k", name: "Clifford Kirk Anstey" },
        { id: "l", name: "Local" },
      ],
      worked,
    );
    expect(byPersonId.get("t")?.name).toBe("Trevor Anstey");
    expect(byPersonId.get("k")?.name).toBe("Kirk Clifford");
    expect(byPersonId.get("l")?.name).toBe("Local Person");
    expect(unmatched).toEqual([]);
  });

  it("picks the main job for a week and keeps other jobs on a day", () => {
    const trevor = parseWorked(data).find((row) => row.name === "Trevor Anstey")!;
    const week = workedForRange(trevor, "2026-06-01", "2026-06-07", addDays)!;
    expect(week.day.job).toBe("1188");
    expect(week.daysWorked).toBe(3);
    expect(trevor.days.get("2026-06-03")?.otherJobs).toEqual(["1430-5000"]);
    expect(workedForRange(trevor, "2026-06-05", "2026-06-07", addDays)).toBeNull();
  });
});

import { phasesFromDays, projectsFromWorked } from "@/lib/crew-worked-projects";

describe("2026 jobs from B2W", () => {
  it("turns daily headcount into weekly phases", () => {
    const daily = new Map([
      ["2026-06-02", 2],
      ["2026-06-03", 3],
      ["2026-06-09", 3],
      ["2026-06-23", 1],
    ]);
    expect(phasesFromDays(daily)).toEqual([
      { from: "2026-06-01", to: "2026-06-14", crew: 3 },
      { from: "2026-06-22", to: "2026-06-28", crew: 1 },
    ]);
  });

  it("builds one contracted project per job with its crew", () => {
    const projects = projectsFromWorked(2026, parseWorked(data), [
      { id: "t", name: "Trevor Anstey", role: "Labourer" },
    ]);
    const runway = projects.find((row) => row.name === "Kugluktuk Runway")!;
    expect(runway.site).toBe("Kugluktuk");
    expect(runway.status).toBe("Contracted");
    expect(runway.crew.map((row) => row.personId)).toEqual(["t", "b2w-local-person"]);
    expect(runway.phases).toEqual([{ from: "2026-06-01", to: "2026-06-07", crew: 2 }]);
    expect(projects.map((row) => row.name)).toContain("Yard/Garage/Maintenance/Misc.");
  });
});
