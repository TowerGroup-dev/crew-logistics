/** Editable workforce demand book: project pipeline and weekly crew needs (trial page). */

import { addDays, weekBounds } from "@/lib/dates";
import { WORKED_DATA } from "@/lib/crew-worked-data";
import { projectsFromWorked } from "@/lib/crew-worked-projects";

export const WORKFORCE_PLANNING_KEY = "tower-arctic-crew-workforce-planning-v1";

export type PlanningWorkType = "Piling" | "Civil" | "Install" | "";
export type PlanningStatus = "Contracted" | "Pending" | "Early-stage" | "Lost";

export type PlanningPhase = {
  /** Inclusive start (ISO date). */
  from: string;
  /** Inclusive end (ISO date). */
  to: string;
  /** Headcount needed each week this phase covers. */
  crew: number;
};

export type PlanningProject = {
  id: string;
  year: number;
  name: string;
  site: string;
  /** Camp, hub, or place note  -  shown next to the name. */
  location: string;
  workType: PlanningWorkType;
  status: PlanningStatus;
  phases: PlanningPhase[];
  notes: string;
  /** People we plan to send (whole job). Planning only: never written to the Calendar. */
  crew: PlanningCrewMember[];
};

export type PlanningCrewMember = {
  personId: string;
  /** Name at the time they were added (kept if the person later leaves the roster). */
  name: string;
  /** Role on this job (Foreman, Operator, Labourer…); defaults to their usual role. */
  role: string;
};

export const PLANNING_ROLE_SUGGESTIONS = [
  "Foreman",
  "Superintendent",
  "Operator",
  "Labourer",
  "Mechanic",
  "Surveyor",
  "Pile driver",
  "Carpenter",
  "Driver",
];

function readCrewMember(value: unknown): PlanningCrewMember | null {
  if (!value || typeof value !== "object") return null;
  const row = value as PlanningCrewMember;
  if (typeof row.personId !== "string" || !row.personId) return null;
  return {
    personId: row.personId,
    name: typeof row.name === "string" ? row.name : "",
    role: typeof row.role === "string" ? row.role.trim() : "",
  };
}

/** Most people the job needs in any one week (the number to name). */
export function projectPeakCrew(project: PlanningProject): number {
  let peak = 0;
  for (const phase of project.phases) peak = Math.max(peak, phase.crew);
  return peak;
}

/** Mondays on which this person is planned on 2+ jobs that run that week (Lost ignored). */
export function crewClashWeeks(
  projects: PlanningProject[],
  personId: string,
  weeks: string[],
): Set<string> {
  const mine = projects.filter(
    (row) => row.status !== "Lost" && row.crew.some((member) => member.personId === personId),
  );
  const out = new Set<string>();
  if (mine.length < 2) return out;
  for (const week of weeks) {
    let count = 0;
    for (const project of mine) if (crewForWeek(project, week) > 0) count += 1;
    if (count >= 2) out.add(week);
  }
  return out;
}

export type WorkforcePlanningBook = {
  projects: PlanningProject[];
};

export const PLANNING_WORK_TYPES: PlanningWorkType[] = ["Piling", "Civil", "Install", ""];
export const PLANNING_STATUSES: PlanningStatus[] = [
  "Contracted",
  "Pending",
  "Early-stage",
  "Lost",
];

/** Statuses that feed “people needed”. Contracted = real need; Pending is shown separately on top. */
export function statusCountsInDemand(status: PlanningStatus): boolean {
  return status === "Contracted" || status === "Pending";
}

export function emptyPlanningBook(): WorkforcePlanningBook {
  return { projects: [] };
}

function readPhase(value: unknown): PlanningPhase | null {
  if (!value || typeof value !== "object") return null;
  const row = value as PlanningPhase;
  if (typeof row.from !== "string" || typeof row.to !== "string") return null;
  const crew = typeof row.crew === "number" && Number.isFinite(row.crew) ? Math.max(0, Math.round(row.crew)) : 0;
  if (!row.from || !row.to || row.to < row.from) return null;
  return { from: row.from.slice(0, 10), to: row.to.slice(0, 10), crew };
}

function readProject(value: unknown): PlanningProject | null {
  if (!value || typeof value !== "object") return null;
  const row = value as PlanningProject;
  if (typeof row.id !== "string" || typeof row.name !== "string") return null;
  const year = typeof row.year === "number" && Number.isFinite(row.year) ? row.year : new Date().getFullYear();
  const workType: PlanningWorkType =
    row.workType === "Piling" || row.workType === "Civil" || row.workType === "Install" ? row.workType : "";
  const status: PlanningStatus =
    row.status === "Contracted" ||
    row.status === "Pending" ||
    row.status === "Early-stage" ||
    row.status === "Lost"
      ? row.status
      : "Pending";
  const phases = Array.isArray(row.phases)
    ? row.phases.map(readPhase).filter((item): item is PlanningPhase => Boolean(item))
    : [];
  return {
    id: row.id,
    year,
    name: row.name.trim() || "Untitled",
    site: typeof row.site === "string" ? row.site.trim() : "",
    location: typeof row.location === "string" ? row.location.trim() : "",
    workType,
    status,
    phases,
    notes: typeof row.notes === "string" ? row.notes : "",
    crew: Array.isArray(row.crew)
      ? row.crew
          .map(readCrewMember)
          .filter((item): item is PlanningCrewMember => Boolean(item))
          .filter((item, index, all) => all.findIndex((other) => other.personId === item.personId) === index)
      : [],
  };
}

export function readPlanningBook(raw: unknown): WorkforcePlanningBook {
  if (!raw || typeof raw !== "object") return emptyPlanningBook();
  const projects = Array.isArray((raw as WorkforcePlanningBook).projects)
    ? (raw as WorkforcePlanningBook).projects
        .map(readProject)
        .filter((item): item is PlanningProject => Boolean(item))
    : [];
  return { projects };
}

export function loadPlanningBook(): WorkforcePlanningBook {
  if (typeof window === "undefined") return emptyPlanningBook();
  try {
    return readPlanningBook(JSON.parse(localStorage.getItem(WORKFORCE_PLANNING_KEY) ?? "{}"));
  } catch {
    return emptyPlanningBook();
  }
}

export function savePlanningBook(book: WorkforcePlanningBook) {
  if (typeof window === "undefined") return;
  const next = JSON.stringify(book);
  if (localStorage.getItem(WORKFORCE_PLANNING_KEY) === next) return;
  localStorage.setItem(WORKFORCE_PLANNING_KEY, next);
}

export function planningStatusTone(status: PlanningStatus): string {
  if (status === "Contracted") return "bg-emerald-100 text-emerald-950";
  if (status === "Pending") return "bg-orange-100 text-orange-950";
  if (status === "Early-stage") return "bg-rose-100 text-rose-950";
  return "bg-stone-200 text-stone-700";
}

export function planningBarTone(status: PlanningStatus): string {
  if (status === "Contracted") return "bg-emerald-500/85 text-white";
  if (status === "Pending") return "bg-orange-400/90 text-white";
  if (status === "Early-stage") return "bg-rose-400/85 text-white";
  return "bg-stone-400/80 text-white";
}

function slugPart(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

export function newPlanningProjectId(name: string, year: number) {
  return `plan-${year}-${slugPart(name) || "project"}-${Date.now().toString(36)}`;
}

export function projectsForYear(book: WorkforcePlanningBook, year: number): PlanningProject[] {
  return book.projects.filter((row) => row.year === year);
}

/** Monday of the week containing iso. */
export function mondayOf(iso: string) {
  return weekBounds(iso).start;
}

/** Inclusive date range → Monday week starts that overlap the range. */
export function mondaysOverlapping(from: string, to: string): string[] {
  if (!from || !to || to < from) return [];
  const first = mondayOf(from);
  const last = mondayOf(to);
  const out: string[] = [];
  let cursor = first;
  while (cursor <= last) {
    out.push(cursor);
    cursor = addDays(cursor, 7);
  }
  return out;
}

/** Crew needed on a Monday week for one project (0 if none / TBD). */
export function crewForWeek(project: PlanningProject, weekMonday: string): number {
  return crewForRange(project, weekMonday, addDays(weekMonday, 6));
}

/** People needed on one day (phases running that day added together). */
export function crewForDay(project: PlanningProject, iso: string): number {
  let total = 0;
  for (const phase of project.phases) {
    if (phase.from <= iso && phase.to >= iso) total += phase.crew;
  }
  return total;
}

/**
 * Most people needed on any single day from `from` to `to`. A week where the crew
 * changes mid-week (7 until Wednesday, 12 from Thursday) needs 12, not 19.
 */
export function crewForRange(project: PlanningProject, from: string, to: string): number {
  let most = 0;
  for (let iso = from; iso <= to; iso = addDays(iso, 1)) most = Math.max(most, crewForDay(project, iso));
  return most;
}

/** Jobs built from B2W hours (what was actually worked, all Contracted). */
export function isWorkedProject(project: Pick<PlanningProject, "id">) {
  return project.id.startsWith("b2w-");
}

/** Site colours for B2W history jobs, same hues as the Calendar (strong = project, pale = yard / general). */
export const WORKED_SITE_COLOURS: { site: string; strong: string; pale: string; paleText: string }[] = [
  { site: "Iqaluit", strong: "#0EA5E9", pale: "#BAE6FD", paleText: "#0C4A6E" },
  { site: "Pond Inlet", strong: "#10B981", pale: "#A7F3D0", paleText: "#064E3B" },
  { site: "Alert", strong: "#F59E0B", pale: "#FDE68A", paleText: "#78350F" },
  { site: "Kugluktuk", strong: "#8B5CF6", pale: "#DDD6FE", paleText: "#4C1D95" },
];

/** Bar colour: B2W history jobs by site; planned jobs by status and work type (the Excel colours). */
export function jobColour(project: Pick<PlanningProject, "id" | "site" | "name" | "workType" | "status">) {
  if (isWorkedProject(project)) {
    const hit = WORKED_SITE_COLOURS.find((row) => row.site === project.site);
    if (hit) return { bg: hit.strong, fg: "#FFFFFF" };
  }
  return planningColour(project.workType, project.status);
}

export type DemandMode = "contracted" | "contracted_pending";

function statusInMode(status: PlanningStatus, mode: DemandMode) {
  if (status === "Early-stage" || status === "Lost") return false;
  if (mode === "contracted") return status === "Contracted";
  return status === "Contracted" || status === "Pending";
}

/**
 * Colour = status; shade = work type, like the 2027 Workload Forecast sheet.
 * Contracted: Piling green, Civil / Install / blank lighter green.
 * Pending: Piling orange (#FFC000), others light orange (#FFE389).
 * Early-stage red. Lost grey (lost bid, not counted).
 */
export const PLANNING_COLOURS = {
  contractedPiling: "#4EA72E",
  contractedOther: "#B5DFA0",
  pendingPiling: "#FFC000",
  pendingOther: "#FFE389",
  earlyStage: "#FF5050",
  lost: "#D6D3D1",
} as const;

/** Fill + text colour for a bar (inline style, so it never depends on CSS being rebuilt). */
export function planningColour(
  workType: PlanningWorkType,
  status: PlanningStatus,
): { bg: string; fg: string } {
  const c = PLANNING_COLOURS;
  if (status === "Lost") return { bg: c.lost, fg: "#57534e" };
  if (status === "Early-stage") return { bg: c.earlyStage, fg: "#ffffff" };
  const piling = workType === "Piling";
  if (status === "Pending") return { bg: piling ? c.pendingPiling : c.pendingOther, fg: "#1c1917" };
  return piling ? { bg: c.contractedPiling, fg: "#ffffff" } : { bg: c.contractedOther, fg: "#1c1917" };
}

/** Sum crew across projects for one Monday week. */
export function neededForWeek(
  projects: PlanningProject[],
  weekMonday: string,
  mode: DemandMode,
): number {
  let total = 0;
  for (const project of projects) {
    if (!statusInMode(project.status, mode)) continue;
    total += crewForWeek(project, weekMonday);
  }
  return total;
}

/** Person-weeks for a year (sum of weekly needed). */
export function personWeeksForYear(
  projects: PlanningProject[],
  year: number,
  mode: DemandMode,
): number {
  const weeks = mondayWeeksForYear(year);
  let total = 0;
  for (const week of weeks) {
    total += neededForWeek(projects, week, mode);
  }
  return total;
}

/** Season Mondays covering Mar–Dec of the year (and any phase spill). */
export function mondayWeeksForYear(year: number): string[] {
  const start = mondayOf(`${year}-03-01`);
  const end = mondayOf(`${year}-12-31`);
  const out: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    out.push(cursor);
    cursor = addDays(cursor, 7);
  }
  return out;
}

/** Mondays spanning all dated phases in the project list (fallback to year season). */
export function mondayWeeksForProjects(projects: PlanningProject[], year: number): string[] {
  let min: string | null = null;
  let max: string | null = null;
  for (const project of projects) {
    for (const phase of project.phases) {
      if (!min || phase.from < min) min = phase.from;
      if (!max || phase.to > max) max = phase.to;
    }
  }
  if (!min || !max) return mondayWeeksForYear(year);
  const first = mondayOf(min);
  const last = mondayOf(max);
  const out: string[] = [];
  let cursor = first;
  while (cursor <= last) {
    out.push(cursor);
    cursor = addDays(cursor, 7);
  }
  return out;
}

type SeedSpec = {
  name: string;
  site: string;
  workType: PlanningWorkType;
  status: PlanningStatus;
  phases: PlanningPhase[];
};

function seed2027(): PlanningProject[] {
  const year = 2027;
  const specs: SeedSpec[] = [
    {
      name: "WTP - Pile",
      site: "Pond Inlet",
      workType: "Piling",
      status: "Contracted",
      phases: [{ from: "2027-04-26", to: "2027-05-23", crew: 5 }],
    },
    {
      name: "WTP - Civil",
      site: "Pond Inlet",
      workType: "Civil",
      status: "Contracted",
      phases: [
        { from: "2027-06-07", to: "2027-06-20", crew: 12 },
        { from: "2027-06-21", to: "2027-07-25", crew: 7 },
        { from: "2027-07-26", to: "2027-10-17", crew: 12 },
      ],
    },
    {
      name: "Shelter - Civil",
      site: "Pond Inlet",
      workType: "Civil",
      status: "Contracted",
      phases: [{ from: "2027-06-21", to: "2027-07-11", crew: 5 }],
    },
    {
      name: "Daycare - Civil",
      site: "Pond Inlet",
      workType: "Civil",
      status: "Contracted",
      phases: [{ from: "2027-07-19", to: "2027-07-25", crew: 5 }],
    },
    {
      name: "IDP - Civil",
      site: "Pond Inlet",
      workType: "Civil",
      status: "Contracted",
      phases: [{ from: "2027-07-12", to: "2027-07-18", crew: 5 }],
    },
    {
      name: "Daycare - Pile",
      site: "Pond Inlet",
      workType: "Piling",
      status: "Pending",
      phases: [{ from: "2027-05-24", to: "2027-06-20", crew: 5 }],
    },
    {
      name: "Nikku Lane - Pile",
      site: "Iqaluit",
      workType: "Piling",
      status: "Contracted",
      phases: [{ from: "2027-03-29", to: "2027-04-25", crew: 5 }],
    },
    {
      name: "Critical Pipeline - Civil",
      site: "Iqaluit",
      workType: "Civil",
      status: "Contracted",
      phases: [
        { from: "2027-05-03", to: "2027-06-20", crew: 6 },
        { from: "2027-07-26", to: "2027-09-12", crew: 6 },
      ],
    },
    {
      name: "Noble House - Civil",
      site: "Iqaluit",
      workType: "Civil",
      status: "Contracted",
      phases: [{ from: "2027-05-24", to: "2027-06-06", crew: 4 }],
    },
    {
      name: "Hospital Hill - Civil",
      site: "Iqaluit",
      workType: "Civil",
      status: "Contracted",
      phases: [{ from: "2027-09-13", to: "2027-09-26", crew: 4 }],
    },
    {
      name: "CCTV - Civil",
      site: "Iqaluit",
      workType: "Civil",
      status: "Contracted",
      phases: [{ from: "2027-06-07", to: "2027-07-11", crew: 4 }],
    },
    {
      name: "Steam - Phase A - Civil",
      site: "Iqaluit",
      workType: "Civil",
      status: "Contracted",
      phases: [{ from: "2027-08-23", to: "2027-09-12", crew: 4 }],
    },
    {
      name: "Nikku Lane - Civil",
      site: "Iqaluit",
      workType: "Civil",
      status: "Contracted",
      phases: [{ from: "2027-07-26", to: "2027-08-22", crew: 4 }],
    },
    {
      name: "Elders - Phase A",
      site: "Iqaluit",
      workType: "",
      status: "Pending",
      phases: [{ from: "2027-09-13", to: "2027-10-24", crew: 5 }],
    },
    {
      name: "Steam - Phase B",
      site: "Iqaluit",
      workType: "",
      status: "Pending",
      phases: [],
    },
    {
      name: "City Garage - Civil",
      site: "Iqaluit",
      workType: "Civil",
      status: "Pending",
      phases: [{ from: "2027-06-14", to: "2027-07-25", crew: 5 }],
    },
    {
      name: "Fitzgerald Land - Pile",
      site: "Iqaluit",
      workType: "Piling",
      status: "Pending",
      phases: [{ from: "2027-06-21", to: "2027-07-25", crew: 5 }],
    },
    {
      name: "Fitzgerald Land - Civil",
      site: "Iqaluit",
      workType: "Civil",
      status: "Pending",
      phases: [{ from: "2027-05-10", to: "2027-06-06", crew: 5 }],
    },
    {
      name: "C&K AV (342) Install",
      site: "Iqaluit",
      workType: "Install",
      status: "Pending",
      phases: [{ from: "2027-10-04", to: "2027-10-10", crew: 5 }],
    },
    {
      name: "Heritage - Phase A",
      site: "Iqaluit",
      workType: "",
      status: "Early-stage",
      phases: [],
    },
    {
      name: "Trigram Extension",
      site: "Iqaluit",
      workType: "",
      status: "Early-stage",
      phases: [],
    },
    {
      name: "QEW & Nipisa",
      site: "",
      workType: "",
      status: "Lost",
      phases: [
        { from: "2027-04-26", to: "2027-06-06", crew: 6 },
        { from: "2027-07-26", to: "2027-11-14", crew: 6 },
      ],
    },
  ];

  return specs.map((spec, index) => ({
    id: `seed-2027-${index + 1}-${slugPart(spec.name)}`,
    year,
    name: spec.name,
    site: spec.site,
    location: "",
    workType: spec.workType,
    status: spec.status,
    phases: spec.phases,
    notes: "",
    crew: [],
  }));
}

/**
 * If `year` has no projects yet, copy the starter set once: 2027 from the forecast sheet,
 * the B2W year (2026) from the jobs actually worked.
 * Never overwrites a non-empty year.
 */
export function ensureYearSeeded(
  book: WorkforcePlanningBook,
  year: number,
): { book: WorkforcePlanningBook; seeded: boolean } {
  // A year with B2W hours: the jobs that were actually worked. History, not a plan, so these
  // are rebuilt from the latest B2W import every time (other jobs that year are left alone).
  if (year === Number(WORKED_DATA.to.slice(0, 4))) {
    const worked = projectsFromWorked(year);
    const current = book.projects.filter((row) => row.year === year && isWorkedProject(row));
    if (JSON.stringify(current) === JSON.stringify(worked)) return { book, seeded: false };
    const others = book.projects.filter((row) => !(row.year === year && isWorkedProject(row)));
    return { book: { projects: [...others, ...worked] }, seeded: true };
  }
  if (projectsForYear(book, year).length > 0) return { book, seeded: false };
  if (year !== 2027) return { book, seeded: false };
  return {
    book: { projects: [...book.projects, ...seed2027()] },
    seeded: true,
  };
}

export function upsertPlanningProject(
  book: WorkforcePlanningBook,
  project: PlanningProject,
): WorkforcePlanningBook {
  const index = book.projects.findIndex((row) => row.id === project.id);
  if (index < 0) return { projects: [...book.projects, project] };
  const projects = [...book.projects];
  projects[index] = project;
  return { projects };
}

export function removePlanningProject(
  book: WorkforcePlanningBook,
  projectId: string,
): WorkforcePlanningBook {
  return { projects: book.projects.filter((row) => row.id !== projectId) };
}

export function formatPhaseSummary(project: PlanningProject): string {
  if (!project.phases.length) return "TBD";
  return project.phases
    .map((phase) => {
      const from = formatShortDate(phase.from);
      const to = formatShortDate(phase.to);
      return `${from}–${to}: ${phase.crew}`;
    })
    .join("; ");
}

function formatShortDate(iso: string) {
  const [, m, d] = iso.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[(m || 1) - 1]}`;
}

export function siteGroupLabel(site: string) {
  return site.trim() || "Tender Gauging";
}

export function groupProjectsBySite(projects: PlanningProject[]): { site: string; projects: PlanningProject[] }[] {
  const order: string[] = [];
  const map = new Map<string, PlanningProject[]>();
  for (const project of projects) {
    const key = siteGroupLabel(project.site);
    if (!map.has(key)) {
      map.set(key, []);
      order.push(key);
    }
    map.get(key)!.push(project);
  }
  // Prefer Pond Inlet, Iqaluit, then others, then Tender Gauging (no site) last.
  const rank = (site: string) => {
    if (site === "Pond Inlet") return 0;
    if (site === "Iqaluit") return 1;
    if (site === "Tender Gauging") return 99;
    return 50;
  };
  return order
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((site) => ({ site, projects: map.get(site)! }));
}

/** People still to name on jobs at one site that week (needed minus named, never below 0). */
export function stillToNameForWeek(
  projects: PlanningProject[],
  site: string,
  week: string,
  status: PlanningStatus,
): number {
  let total = 0;
  for (const project of projects) {
    if (project.status !== status || project.site.trim() !== site) continue;
    const needed = crewForWeek(project, week);
    if (needed > 0) total += Math.max(0, needed - (project.crew?.length ?? 0));
  }
  return total;
}

function sharesAWeek(a: PlanningProject, b: PlanningProject): boolean {
  for (const phase of a.phases) {
    if (phase.crew <= 0) continue;
    for (let week = mondayOf(phase.from); week <= phase.to; week = addDays(week, 7)) {
      if (crewForWeek(b, week) > 0) return true;
    }
  }
  return false;
}

/**
 * Signed work comes first: signed (Contracted) jobs this person is already on that run
 * the same weeks as `project`. Empty unless `project` itself is not Contracted.
 */
export function signedJobsInTheWay(
  projects: PlanningProject[],
  personId: string,
  project: Pick<PlanningProject, "id" | "status" | "phases">,
): string[] {
  if (project.status === "Contracted" || project.status === "Lost") return [];
  return projects
    .filter(
      (row) =>
        row.id !== project.id &&
        row.status === "Contracted" &&
        (row.crew ?? []).some((member) => member.personId === personId) &&
        sharesAWeek(project as PlanningProject, row),
    )
    .map((row) => row.name);
}

/** Person ids already placed on a live (not Lost) job that runs that week. */
export function placedPeopleForWeek(projects: PlanningProject[], week: string): Set<string> {
  const out = new Set<string>();
  for (const project of projects) {
    if (project.status === "Lost" || crewForWeek(project, week) <= 0) continue;
    for (const member of project.crew ?? []) out.add(member.personId);
  }
  return out;
}
