/**
 * What people actually worked (B2W hours export): person, day, job, site.
 * Read only. Shown on the Crew-Project Overlook next to the Calendar line.
 */

import { WORKED_DATA } from "@/lib/crew-worked-data";

export type WorkedDay = {
  iso: string;
  job: string;
  jobName: string;
  site: string;
  hours: number;
  /** Other jobs booked the same day (smaller hours). */
  otherJobs: string[];
  /** Every job that day with its hours, most hours first. */
  jobs: { job: string; jobName: string; site: string; hours: number }[];
};

export type WorkedPerson = {
  /** Name as B2W spells it, flipped to "First Last". */
  name: string;
  trade: string;
  days: Map<string, WorkedDay>;
};

/** B2W spelling -> Calendar spelling, where the two systems differ. */
export const WORKED_NAME_ALIASES: Record<string, string> = {
  "Javier Humberto Bedoya": "Javier Humberto Castano Bedoya",
  "Kirk Clifford": "Clifford Kirk Anstey",
  "Nathanael Lachance": "Natanael Lachance",
  "Louis Coulombe": "Louis Coloumbe",
};

/** General / overhead jobs: shown in a pale shade so project work stands out. */
const GENERAL_JOB = /yard|garage|maintenance|as & when|camp|quarry operations|misc/i;

/** Site from the B2W job number: 1430 Iqaluit, 1670 Pond Inlet, 1184 Alert, 1188 Kugluktuk. */
export function siteForJob(job: string, jobName = ""): string {
  const key = job.trim().toUpperCase();
  if (key === "1184" || /\balert\b/i.test(jobName)) return "ALRT";
  if (key === "1188" || /kugluktuk/i.test(jobName)) return "KUG";
  if (key.startsWith("1670") || /pond inlet/i.test(jobName)) return "POND";
  if (key.startsWith("1430")) return "IQA";
  return "";
}

export function isGeneralJob(jobName: string) {
  return GENERAL_JOB.test(jobName);
}

/** Clean names for B2W job titles that carry export clutter ("Track Copy Of", "2026 Scope"). */
const CLEAN_JOB_NAMES: Record<string, string> = {
  "1430-2610": "Nikku Lane Civil/Piling",
  "1430-2612": "Critical Pipeline Repairs",
  "1430-2617": "Ampere Steam Building",
  "1430-2620": "Fire Flow Testing",
  "1430-2624": "CBC Satellite Lot (Piling + Access Road)",
  "1430-2507": "AV335 to AV341 Utilidor Upgrades",
  "1430-2614": "Geotech ABG - Astro Hill",
  "1430-2615": "Geotech EXP - Ampere Site",
};

/** Readable job name: cleaned title, with the site added to the generic "As & When". */
export function workedJobLabel(job: string, jobName: string) {
  const clean = CLEAN_JOB_NAMES[job.trim()];
  if (clean) return clean;
  jobName = jobName
    .replace(/^track copy( of)?\s+/i, "")
    .replace(/^20\d\d\s+(scope\s+)?/i, "")
    .replace(/\s+track$/i, "")
    .trim();
  if (/^as & when$/i.test(jobName.trim())) {
    const site = siteForJob(job);
    return site === "POND" ? "As & When (Pond Inlet)" : site === "IQA" ? "As & When (Iqaluit)" : jobName;
  }
  return jobName;
}

export function normalizeName(name: string) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type RawWorked = { from: string; to: string; jobs: Record<string, string>; people: Record<string, { trade: string; days: string }> };

export function parseWorked(data: RawWorked): WorkedPerson[] {
  const out: WorkedPerson[] = [];
  for (const [name, row] of Object.entries(data.people)) {
    const days = new Map<string, WorkedDay>();
    for (const chunk of row.days.split(";")) {
      if (!chunk) continue;
      const [iso, rest] = chunk.split("|");
      if (!iso || !rest) continue;
      const jobs = rest
        .split(",")
        .map((part) => {
          const [job, hours] = part.split("=");
          const raw = data.jobs[job!] || job!;
          return { job: job!, jobName: workedJobLabel(job!, raw), site: siteForJob(job!, raw), hours: Number(hours) || 0 };
        })
        .filter((row) => row.job);
      if (!jobs.length) continue;
      const main = jobs[0]!;
      days.set(iso, {
        iso,
        job: main.job,
        jobName: main.jobName,
        site: main.site,
        hours: Math.round(jobs.reduce((sum, row) => sum + row.hours, 0) * 100) / 100,
        otherJobs: jobs.slice(1).map((row) => row.job),
        jobs,
      });
    }
    out.push({ name, trade: row.trade, days });
  }
  return out;
}

let cached: WorkedPerson[] | null = null;
export function workedPeople(): WorkedPerson[] {
  if (!cached) cached = parseWorked(WORKED_DATA as unknown as RawWorked);
  return cached;
}

export const WORKED_RANGE = { from: WORKED_DATA.from, to: WORKED_DATA.to, source: WORKED_DATA.source };

export function workedJobName(job: string) {
  const jobs = WORKED_DATA.jobs as Record<string, string>;
  return workedJobLabel(job, jobs[job] || job);
}

/**
 * Link B2W people to Calendar people by name (accents, case and spacing ignored,
 * plus WORKED_NAME_ALIASES). Returns calendar person id -> worked person, and the
 * B2W people with no match.
 */
export function matchWorked(
  calendarPeople: { id: string; name: string }[],
  worked: WorkedPerson[] = workedPeople(),
): { byPersonId: Map<string, WorkedPerson>; unmatched: WorkedPerson[] } {
  const idByName = new Map<string, string>();
  for (const person of calendarPeople) idByName.set(normalizeName(person.name), person.id);
  const byPersonId = new Map<string, WorkedPerson>();
  const unmatched: WorkedPerson[] = [];
  const leftover: WorkedPerson[] = [];
  for (const row of worked) {
    const alias = WORKED_NAME_ALIASES[row.name];
    const id = idByName.get(normalizeName(alias || row.name));
    if (id && !byPersonId.has(id)) byPersonId.set(id, row);
    else leftover.push(row);
  }
  // Calendar rows with a first name only ("Shakira"): link when exactly one B2W person has that first name.
  const linked = new Set(byPersonId.keys());
  for (const person of calendarPeople) {
    const key = normalizeName(person.name);
    if (linked.has(person.id) || !key || key.includes(" ")) continue;
    const hits = leftover.filter((row) => normalizeName(row.name).split(" ")[0] === key);
    if (hits.length === 1 && !unmatchedTaken(hits[0]!, byPersonId)) {
      byPersonId.set(person.id, hits[0]!);
      linked.add(person.id);
    }
  }
  for (const row of leftover) if (!unmatchedTaken(row, byPersonId)) unmatched.push(row);
  return { byPersonId, unmatched };
}

function unmatchedTaken(row: WorkedPerson, byPersonId: Map<string, WorkedPerson>) {
  for (const value of byPersonId.values()) if (value === row) return true;
  return false;
}

/** Main job across a date range (most days), for one week or one day column. */
export function workedForRange(person: WorkedPerson | undefined, from: string, to: string, addDays: (iso: string, n: number) => string) {
  if (!person) return null;
  const tally = new Map<string, { day: WorkedDay; count: number; hours: number }>();
  let worked = 0;
  for (let iso = from; iso <= to; iso = addDays(iso, 1)) {
    const day = person.days.get(iso);
    if (!day) continue;
    worked += 1;
    const hit = tally.get(day.job);
    if (hit) {
      hit.count += 1;
      hit.hours += day.hours;
    } else tally.set(day.job, { day, count: 1, hours: day.hours });
  }
  if (!worked) return null;
  const main = [...tally.values()].sort((a, b) => b.count - a.count || b.hours - a.hours)[0]!;
  return { day: main.day, daysWorked: worked, jobs: tally.size };
}

let headcountCache: Map<string, number> | null = null;
/** People who worked (any job) on each day, from B2W. */
export function workedHeadcount(): Map<string, number> {
  if (headcountCache) return headcountCache;
  const out = new Map<string, number>();
  for (const person of workedPeople()) for (const iso of person.days.keys()) out.set(iso, (out.get(iso) ?? 0) + 1);
  headcountCache = out;
  return out;
}

/** Busiest day in a range (a week column shows its busiest day). */
export function busiestDay(counts: Map<string, number>, from: string, to: string, addDays: (iso: string, n: number) => string) {
  let most = 0;
  for (let iso = from; iso <= to; iso = addDays(iso, 1)) most = Math.max(most, counts.get(iso) ?? 0);
  return most;
}
