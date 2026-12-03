import { describe, expect, it } from "vitest";
import { workedPeople } from "@/lib/crew-worked";
import { consecutiveRuns, summaryRuns, type SummaryJob } from "@/components/crew-overlook-people";

function jobsOf(person: ReturnType<typeof workedPeople>[number]): SummaryJob[] {
  const jobs = new Map<string, SummaryJob>();
  for (const day of person.days.values())
    for (const row of day.jobs) {
      if (!jobs.has(row.job)) jobs.set(row.job, { job: row.job, jobName: row.jobName, site: row.site, days: new Map() });
      jobs.get(row.job)!.days.set(day.iso, row.hours);
    }
  return [...jobs.values()];
}

function daysIn(runs: { from: string; to: string }[]) {
  const out = new Set<string>();
  for (const run of runs)
    for (let t = Date.parse(`${run.from}T00:00:00Z`); t <= Date.parse(`${run.to}T00:00:00Z`); t += 86_400_000)
      out.add(new Date(t).toISOString().slice(0, 10));
  return out;
}

describe("Overlook bars show exactly the B2W days", () => {
  it("joins only back-to-back days", () => {
    expect(consecutiveRuns(["2026-03-03", "2026-03-04", "2026-03-06"])).toEqual([
      { from: "2026-03-03", to: "2026-03-04", days: 2 },
      { from: "2026-03-06", to: "2026-03-06", days: 1 },
    ]);
  });

  it("every person: solid bar days = days worked; multi-job days marked and listing every job", () => {
    let total = 0;
    for (const person of workedPeople()) {
      const jobs = jobsOf(person);
      const { solid, thin, busy } = summaryRuns(jobs);
      const solidDays = daysIn(solid);
      const worked = new Set(person.days.keys());
      expect([...solidDays].sort()).toEqual([...worked].sort());
      // Exactly the days with 2 jobs get a thin mark, 3+ a thicker one, each listing every job.
      const two = [...person.days.values()].filter((day) => day.jobs.length === 2).map((day) => day.iso).sort();
      const more = [...person.days.values()].filter((day) => day.jobs.length >= 3).map((day) => day.iso).sort();
      expect(thin.map((run) => run.from).sort()).toEqual(two);
      expect(busy.map((run) => run.from).sort()).toEqual(more);
      for (const run of [...thin, ...busy]) {
        const day = person.days.get(run.from)!;
        for (const row of day.jobs) expect(run.title).toContain(row.jobName);
      }
      total += worked.size;
    }
    expect(total).toBe(3071);
  });
});
