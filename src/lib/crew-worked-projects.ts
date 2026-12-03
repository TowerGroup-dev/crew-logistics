/**
 * 2026 Overlook jobs built from the B2W hours export: one project per B2W job,
 * with the weeks it ran, how many people worked it each week, and who they were.
 */

import { addDays } from "@/lib/dates";
import { CREW_SCHEDULE } from "@/lib/crew-schedule";
import { WORKED_DATA } from "@/lib/crew-worked-data";
import { matchWorked, siteForJob, workedJobLabel, workedPeople, type WorkedPerson } from "@/lib/crew-worked";
import type { PlanningCrewMember, PlanningPhase, PlanningProject, PlanningWorkType } from "@/lib/crew-workforce-planning";

const SITE_NAMES: Record<string, string> = { IQA: "Iqaluit", POND: "Pond Inlet", ALRT: "Alert", KUG: "Kugluktuk" };

function mondayOf(iso: string) {
  const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return addDays(iso, -((day + 6) % 7));
}

function slug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

function workTypeFor(name: string): PlanningWorkType {
  if (/pil(e|ing)/i.test(name)) return "Piling";
  return "Civil";
}

/**
 * Phases from real headcount: each Monday week gets the most people on that job on
 * any one day; weeks in a row with the same number become one phase.
 */
export function phasesFromDays(dailyHeadcount: Map<string, number>, year?: number): PlanningPhase[] {
  const weekly = new Map<string, number>();
  for (const [iso, count] of dailyHeadcount) {
    const week = mondayOf(iso);
    weekly.set(week, Math.max(weekly.get(week) ?? 0, count));
  }
  const phases: PlanningPhase[] = [];
  for (const week of [...weekly.keys()].sort()) {
    const crew = weekly.get(week)!;
    const last = phases[phases.length - 1];
    if (last && last.crew === crew && addDays(last.to, 1) === week) last.to = addDays(week, 6);
    else phases.push({ from: week, to: addDays(week, 6), crew });
  }
  // Keep the job inside its own year (1 Jan 2026 is a Thursday; its week starts 29 Dec 2025).
  if (year) {
    for (const phase of phases) {
      if (phase.from < `${year}-01-01`) phase.from = `${year}-01-01`;
      if (phase.to > `${year}-12-31`) phase.to = `${year}-12-31`;
    }
  }
  return phases;
}

export function projectsFromWorked(
  year: number,
  people: WorkedPerson[] = workedPeople(),
  calendarPeople: { id: string; name: string; role: string }[] = CREW_SCHEDULE.people,
): PlanningProject[] {
  const { byPersonId } = matchWorked(calendarPeople, people);
  const idFor = new Map<WorkedPerson, { id: string; name: string; role: string }>();
  for (const [personId, worked] of byPersonId) {
    const person = calendarPeople.find((row) => row.id === personId)!;
    idFor.set(worked, { id: personId, name: person.name, role: person.role });
  }

  type Tally = { daily: Map<string, number>; days: Map<WorkedPerson, number> };
  const byJob = new Map<string, Tally>();
  for (const person of people) {
    for (const day of person.days.values()) {
      if (!day.iso.startsWith(`${year}-`)) continue;
      for (const job of [day.job, ...day.otherJobs]) {
        let tally = byJob.get(job);
        if (!tally) byJob.set(job, (tally = { daily: new Map(), days: new Map() }));
        tally.daily.set(day.iso, (tally.daily.get(day.iso) ?? 0) + 1);
        tally.days.set(person, (tally.days.get(person) ?? 0) + 1);
      }
    }
  }

  const jobs = WORKED_DATA.jobs as Record<string, string>;
  const out: PlanningProject[] = [];
  for (const [job, tally] of byJob) {
    const name = workedJobLabel(job, jobs[job] || job);
    const site = SITE_NAMES[siteForJob(job, jobs[job] || "")] || "";
    const crew: PlanningCrewMember[] = [...tally.days.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name))
      .map(([worked]) => {
        const linked = idFor.get(worked);
        return linked
          ? { personId: linked.id, name: linked.name, role: linked.role }
          : { personId: `b2w-${slug(worked.name)}`, name: worked.name, role: worked.trade };
      });
    const personDays = [...tally.days.values()].reduce((sum, days) => sum + days, 0);
    out.push({
      id: `b2w-${year}-${slug(job)}`,
      year,
      name,
      site,
      location: "",
      workType: workTypeFor(name),
      status: "Contracted",
      phases: phasesFromDays(tally.daily, year),
      notes: `From B2W (job ${job}): ${personDays} working days, ${crew.length} people.`,
      crew,
    });
  }
  // Earliest start first, like a schedule.
  return out.sort((a, b) => (a.phases[0]?.from ?? "").localeCompare(b.phases[0]?.from ?? "") || a.name.localeCompare(b.name));
}

/** Overlook job crew lookup: personId (Calendar id, or "b2w-name" for B2W-only people) -> B2W history. */
export function workedCrewLookup(
  people: WorkedPerson[] = workedPeople(),
  calendarPeople: { id: string; name: string }[] = CREW_SCHEDULE.people,
): Map<string, WorkedPerson> {
  const { byPersonId, unmatched } = matchWorked(calendarPeople, people);
  const out = new Map(byPersonId);
  for (const row of unmatched) out.set(`b2w-${slug(row.name)}`, row);
  return out;
}
