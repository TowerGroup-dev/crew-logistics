"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { addDays, formatMedium } from "@/lib/dates";
import { CrewConfirmDialog } from "@/components/crew-confirm-dialog";
import {
  ColumnHeadLabel,
  MonthLabel,
  buildColumns,
  columnTracks,
  CrewOverlookPeople,
  crewForColumn,
  WEEKDAY_LETTERS,
  type Column,
  WorkedJobCrew,
  WorkedJobSummary,
  ColumnHeadcount,
  MULTI_JOB_MARK,
  buildDayColumns,
  scrollOverlookTo,
  OverlookTooltip,
  useFloatingHead,
} from "@/components/crew-overlook-people";
import { workedCrewLookup } from "@/lib/crew-worked-projects";
import { buildSiteHistory, crewMixLabel, daysAtSite, roleRank, type PersonSiteHistory } from "@/lib/crew-planning-history";
import { siteLabel, type CrewPerson } from "@/lib/crew-schedule";
import { siteOnDay } from "@/lib/crew-site-days";
import {
  crewForWeek,
  groupProjectsBySite,
  crewClashWeeks,
  placedPeopleForWeek,
  signedJobsInTheWay,
  stillToNameForWeek,
  mondayOf,
  PLANNING_ROLE_SUGGESTIONS,
  projectPeakCrew,
  type PlanningCrewMember,
  mondayWeeksForProjects,
  newPlanningProjectId,
  PLANNING_STATUSES,
  planningColour,
  isWorkedProject,
  jobColour,
  WORKED_SITE_COLOURS,
  PLANNING_COLOURS,
  type PlanningPhase,
  type PlanningProject,
  type PlanningStatus,
  type PlanningWorkType,
  type WorkforcePlanningBook,
} from "@/lib/crew-workforce-planning";

const WORK_TYPE_OPTIONS: { value: PlanningWorkType; label: string }[] = [
  { value: "", label: "Not set" },
  { value: "Piling", label: "Piling" },
  { value: "Civil", label: "Civil" },
  { value: "Install", label: "Install" },
];

/** "Still to name" rows under the graph: hidden for now (asked 27 Nov). */
const SHOW_STILL_TO_NAME = false;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function emptyDraft(year: number): PlanningProject {
  return {
    id: "",
    year,
    name: "",
    site: "",
    location: "",
    workType: "",
    status: "Pending",
    phases: [],
    notes: "",
    crew: [],
  };
}

function firstStart(project: PlanningProject) {
  let min = "";
  for (const phase of project.phases) if (!min || phase.from < min) min = phase.from;
  return min;
}

/** Managers first, then surveyors, mechanics, operators, labourers; then most often at the site. */
function sortCrew(crew: PlanningCrewMember[], history: Map<string, PersonSiteHistory>, site: string) {
  return [...crew].sort(
    (a, b) =>
      roleRank(a.role) - roleRank(b.role) ||
      daysAtSite(history.get(b.personId), site) - daysAtSite(history.get(a.personId), site) ||
      a.name.localeCompare(b.name),
  );
}

/** True when this person is on another job during this job's weeks (not just any week). */
function clashesOnJob(projects: PlanningProject[], personId: string, project: PlanningProject, weeks: string[]) {
  for (const week of crewClashWeeks(projects, personId, weeks)) {
    if (crewForWeek(project, week) > 0) return true;
  }
  return false;
}

/**
 * People who can't go on this job, so they never show in the name suggestions:
 * already planned on another live job in the same weeks, or on the Calendar at a
 * different site during those weeks.
 */
function unavailableFor(project: PlanningProject, projects: PlanningProject[], people: CrewPerson[]): Set<string> {
  const out = new Set<string>();
  const jobWeeks = mondaysWithWork(project);
  if (jobWeeks.size === 0) return out;
  for (const other of projects) {
    if (other.id === project.id || other.status === "Lost") continue;
    if (![...mondaysWithWork(other)].some((week) => jobWeeks.has(week))) continue;
    for (const member of other.crew ?? []) out.add(member.personId);
  }
  const site = project.site.trim().toLowerCase();
  if (!site) return out;
  for (const person of people) {
    if (out.has(person.id)) continue;
    let elsewhere = false;
    for (const week of jobWeeks) {
      for (let day = 0; day < 7 && !elsewhere; day += 1) {
        const code = siteOnDay(person, addDays(week, day));
        if (code && siteLabel(code).toLowerCase() !== site) elsewhere = true;
      }
      if (elsewhere) break;
    }
    if (elsewhere) out.add(person.id);
  }
  return out;
}

/** Mondays on which a project needs people. */
function mondaysWithWork(project: PlanningProject): Set<string> {
  const out = new Set<string>();
  for (const phase of project.phases) {
    for (let week = mondayOf(phase.from); week <= phase.to; week = addDays(week, 7)) {
      if (phase.crew > 0) out.add(week);
    }
  }
  return out;
}

type Segment = { crew: number; weeks: number };
type Run = { start: number; length: number; segments: Segment[] };

/** Consecutive columns with crew > 0 → one bar; crew changes inside it → segments. */
function barRuns(project: PlanningProject, columns: Column[]): Run[] {
  const runs: Run[] = [];
  let current: Run | null = null;
  columns.forEach((column, index) => {
    // Hidden weeks between columns: never draw one bar across the gap.
    if (index > 0 && addDays(columns[index - 1].to, 1) !== column.from) current = null;
    const crew = crewForColumn(project, column);
    if (crew <= 0) {
      current = null;
      return;
    }
    if (!current) {
      current = { start: index, length: 0, segments: [] };
      runs.push(current);
    }
    current.length += 1;
    const last = current.segments[current.segments.length - 1];
    if (last && last.crew === crew) last.weeks += 1;
    else current.segments.push({ crew, weeks: 1 });
  });
  return runs;
}

export function CrewWorkforcePlanningPanel({
  year,
  book,
  people = [],
  onChange,
}: {
  year: number;
  book: WorkforcePlanningBook;
  /** Roster (with Calendar stays) for picking crew and "who is often there". */
  people?: CrewPerson[];
  /** Kept for later (needed vs available); not shown for now. */
  availableHeadcount?: number;
  onChange: (book: WorkforcePlanningBook) => void;
}) {
  const [editor, setEditor] = useState<PlanningProject | null>(null);
  /** Projects whose name slots are open under the bar. */
  const [openCrew, setOpenCrew] = useState<Set<string>>(() => new Set());
  /** Jobs whose named people are hidden (names show by default). */
  const [hiddenCrew, setHiddenCrew] = useState<Set<string>>(() => new Set());
  function flip(setter: (fn: (current: Set<string>) => Set<string>) => void, id: string, on?: boolean) {
    setter((current) => {
      const next = new Set(current);
      const want = on ?? !next.has(id);
      if (want) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  /** Count click: no names yet → open the lines to type; otherwise show / hide the names. */
  /** Names under a job: shown by default; tap the count to hide. */
  const workedLookup = useMemo(() => workedCrewLookup(), []);
  /** B2W history jobs whose people are open (folded to one summary line by default, like People). */
  const [openJobs, setOpenJobs] = useState<Set<string>>(() => new Set());
  function namesShown(project: PlanningProject, named: number) {
    if (isWorkedProject(project)) return openJobs.has(project.id);
    if (openCrew.has(project.id)) return true;
    if (named === 0) return false;
    return !hiddenCrew.has(project.id);
  }
  function toggleCrew(id: string, named: number) {
    if (id.startsWith("b2w-")) {
      flip(setOpenJobs, id);
      return;
    }
    if (openCrew.has(id)) {
      // Done typing: close the lines and show the names.
      flip(setOpenCrew, id, false);
      flip(setHiddenCrew, id, false);
      return;
    }
    if (named === 0) {
      flip(setOpenCrew, id, true);
      return;
    }
    flip(setHiddenCrew, id);
  }
  function saveCrew(project: PlanningProject, crew: PlanningCrewMember[]) {
    onChange({
      projects: book.projects.map((row) => (row.id === project.id ? { ...row, crew } : row)),
    });
  }
  /** Last full year on the Calendar before the one being planned. */
  const historyYear = year - 1;
  const history = useMemo(
    () => buildSiteHistory(people, `${historyYear}-01-01`, `${historyYear}-12-31`),
    [people, historyYear],
  );
  const [askDelete, setAskDelete] = useState<PlanningProject | null>(null);
  /** Quick person picker: add to a job (replaceId null) or swap one person for another. */
  const [picker, setPicker] = useState<{ projectId: string; replaceId: string | null; top: number; left: number } | null>(
    null,
  );
  function openPicker(project: PlanningProject, replaceId: string | null, anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    setPicker({ projectId: project.id, replaceId, top: rect.bottom + 4, left: rect.left });
  }
  function pickPerson(project: PlanningProject, replaceId: string | null, person: CrewPerson) {
    const member: PlanningCrewMember = {
      personId: person.id,
      name: person.name,
      role: history.get(person.id)?.role || person.role || "",
    };
    const crew = (project.crew ?? []).filter((row) => row.personId !== person.id);
    const next = replaceId ? crew.map((row) => (row.personId === replaceId ? member : row)) : [...crew, member];
    saveCrew(project, sortCrew(next, history, project.site));
    setPicker(null);
  }
  /** Last name taken off a job, so it can be undone for a few seconds. */
  const [undoClear, setUndoClear] = useState<{ project: PlanningProject; crew: PlanningCrewMember[]; name: string } | null>(null);
  useEffect(() => {
    if (!undoClear) return;
    const timer = window.setTimeout(() => setUndoClear(null), 8000);
    return () => window.clearTimeout(timer);
  }, [undoClear]);
  /** Monday whose "who is free" panel is open. */
  const [weekPanel, setWeekPanel] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [filterLocation, setFilterLocation] = useState("");
  const [filterSite, setFilterSite] = useState("");
  const [filterStatus, setFilterStatus] = useState<PlanningStatus | "">("");
  const [filterWorkType, setFilterWorkType] = useState<"all" | PlanningWorkType>("all");

  const yearProjects = useMemo(
    () =>
      book.projects
        .filter((row) => row.year === year)
        .sort((a, b) => {
          const fa = firstStart(a);
          const fb = firstStart(b);
          if (fa && fb && fa !== fb) return fa < fb ? -1 : 1;
          if (fa && !fb) return -1;
          if (!fa && fb) return 1;
          return a.name.localeCompare(b.name);
        }),
    [book.projects, year],
  );

  const locationOptions = useMemo(() => {
    const set = new Set<string>();
    for (const row of yearProjects) if (row.location.trim()) set.add(row.location.trim());
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [yearProjects]);

  const siteOptions = useMemo(() => {
    const set = new Set<string>();
    for (const row of yearProjects) if (row.site.trim()) set.add(row.site.trim());
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [yearProjects]);

  const projects = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return yearProjects.filter((row) => {
      if (q && !row.name.toLowerCase().includes(q) && !row.location.toLowerCase().includes(q)) {
        return false;
      }
      if (filterLocation && row.location.trim() !== filterLocation) return false;
      if (filterSite && row.site.trim() !== filterSite) return false;
      if (filterStatus && row.status !== filterStatus) return false;
      if (filterWorkType !== "all" && row.workType !== filterWorkType) return false;
      return true;
    });
  }, [yearProjects, filterQuery, filterLocation, filterSite, filterStatus, filterWorkType]);

  const filtersActive =
    Boolean(filterQuery.trim()) ||
    Boolean(filterLocation) ||
    Boolean(filterSite) ||
    Boolean(filterStatus) ||
    filterWorkType !== "all";

  const groups = useMemo(() => groupProjectsBySite(projects), [projects]);
  /** On: the whole year on one screen (weeks). Off: every day of every month, scrolled sideways. */
  const [fullYearView, setFullYearView] = useState(true);
  const dayByDay = !fullYearView;
  /** Jobs (bars per job) or People (one row per employee). */
  const [view, setView] = useState<"jobs" | "people">("jobs");
  /** Whole year (Mon weeks Jan to Dec), widened if a phase spills past it. */
  const allWeeks = useMemo(() => {
    const span = mondayWeeksForProjects(projects, year);
    // First Monday on or after 1 Jan, so the year never opens on a December week.
    let first = mondayOf(`${year}-01-01`);
    if (first < `${year}-01-01`) first = addDays(first, 7);
    let last = mondayOf(`${year}-12-31`);
    if (span.length && projects.some((row) => row.phases.length)) {
      if (span[0] < first) first = span[0];
      if (span[span.length - 1] > last) last = span[span.length - 1];
    }
    const out: string[] = [];
    for (let cursor = first; cursor <= last; cursor = addDays(cursor, 7)) out.push(cursor);
    return out;
  }, [projects, year]);
  /** Month zoomed into its weeks ("2027-06"), shared by Jobs and People. */
  const [openMonth, setOpenMonthState] = useState<string | null>(null);
  const weeks = useMemo(() => {
    if (openMonth) {
      const first = `${openMonth}-01`;
      const last = `${openMonth}-31`;
      const inMonth = allWeeks.filter((week) => week <= last && addDays(week, 6) >= first);
      if (inMonth.length) return inMonth;
    }
    return allWeeks;
  }, [allWeeks, openMonth]);
  /** Week opened into its 7 days (shared by the Jobs and People views). */
  const [openWeek, setOpenWeek] = useState<string | null>(null);
  function setOpenMonth(month: string | null) {
    setOpenMonthState(month);
    setOpenWeek(null);
  }
  const panelRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const dayColumns = useMemo(
    () => (dayByDay ? buildDayColumns(`${year}-01-01`, `${year}-12-31`) : null),
    [dayByDay, year],
  );
  const columns = useMemo(() => dayColumns ?? buildColumns(weeks, openWeek), [dayColumns, weeks, openWeek]);
  useFloatingHead(headRef, `${view}-${dayByDay}-${openWeek}-${openMonth}-${columns.length}`);
  /** Month tap: zoom into its weeks, or in the every-day view jump to its 1st. */
  function onMonth(month: string | null) {
    if (dayByDay) {
      if (month) scrollOverlookTo(panelRef.current, `${month}-01`);
      return;
    }
    setOpenMonth(month);
  }
  /** Column indexes that follow hidden weeks. */
  const gapStarts = useMemo(() => {
    const out = new Set<number>();
    columns.forEach((column, index) => {
      if (index > 0 && addDays(columns[index - 1].to, 1) !== column.from) out.add(index);
    });
    return out;
  }, [columns]);

  function openEditor(project: PlanningProject) {
    setEditor({
      ...project,
      location: project.location ?? "",
      site: project.site ?? "",
      phases: project.phases.map((phase) => ({ ...phase })),
      crew: (project.crew ?? []).map((member) => ({ ...member })),
    });
  }

  const demand = useMemo(
    () =>
      columns.map((column) => {
        let contracted = 0;
        let pending = 0;
        for (const project of projects) {
          if (project.status === "Contracted") contracted += crewForColumn(project, column);
          else if (project.status === "Pending") pending += crewForColumn(project, column);
        }
        return { week: column.key, column, contracted, pending, total: contracted + pending };
      }),
    [projects, columns],
  );
  const peak = useMemo(() => {
    let best = demand[0];
    for (const row of demand) if (!best || row.total > best.total) best = row;
    return best && best.total > 0 ? best : null;
  }, [demand]);
  const scaleMax = Math.max(1, ...demand.map((row) => row.total));
  /** Sites with signed or pending work this year, for the "still to name" rows. */
  const gapSites = useMemo(() => {
    const set = new Set<string>();
    for (const row of projects) {
      if ((row.status === "Contracted" || row.status === "Pending") && row.site.trim() && row.phases.length) {
        set.add(row.site.trim());
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [projects]);

  /** Month label spans across the week columns. */
  const monthSpans = useMemo(() => {
    const spans: { label: string; key: string; start: number; length: number }[] = [];
    columns.forEach((column, index) => {
      const start = column.labelFrom ?? column.from;
      const month = Number(start.slice(5, 7)) - 1;
      const last = spans[spans.length - 1];
      if (last && last.label === MONTHS[month]) last.length += 1;
      else spans.push({ label: MONTHS[month], key: start.slice(0, 7), start: index, length: 1 });
    });
    return spans;
  }, [columns]);
  const monthStarts = useMemo(() => new Set(monthSpans.map((span) => span.start)), [monthSpans]);

  const gridStyle: CSSProperties = {
    gridTemplateColumns: `var(--overlook-name) ${columns.length ? columnTracks(columns, dayByDay) : "minmax(0, 1fr)"}`,
  };

  function save(project: PlanningProject) {
    const name = project.name.trim();
    if (!name) return;
    const next: PlanningProject = {
      ...project,
      id: project.id || newPlanningProjectId(name, year),
      year,
      name,
      site: project.site.trim(),
      location: project.location.trim(),
      notes: project.notes.trim(),
      phases: project.phases
        .filter((phase) => phase.from && phase.to && phase.to >= phase.from)
        .sort((a, b) => (a.from < b.from ? -1 : 1)),
    };
    onChange({ projects: [...book.projects.filter((row) => row.id !== next.id), next] });
    setEditor(null);
  }

  function removeName(project: PlanningProject, member: PlanningCrewMember) {
    const before = [...(project.crew ?? [])];
    setUndoClear({ project, crew: before, name: member.name });
    onChange({
      projects: book.projects.map((row) =>
        row.id === project.id ? { ...row, crew: before.filter((item) => item.personId !== member.personId) } : row,
      ),
    });
  }
  function undoLastClear() {
    if (!undoClear) return;
    const { project, crew } = undoClear;
    onChange({ projects: book.projects.map((row) => (row.id === project.id ? { ...row, crew } : row)) });
    setUndoClear(null);
  }

  function remove(id: string) {
    onChange({ projects: book.projects.filter((row) => row.id !== id) });
    setEditor(null);
    setAskDelete(null);
  }

  return (
    <div ref={panelRef} className="px-3 pt-4 pb-8 sm:px-5 [--overlook-name:9.5rem] sm:[--overlook-name:15rem]">
      <OverlookTooltip />
      <div className="space-y-5 rounded-2xl border border-border bg-card px-3 py-4 sm:px-5 sm:py-5">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">Crew-Project Overlook</h2>
            <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[0.6rem] font-semibold tracking-wide text-amber-950 uppercase">
              Trial
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{year}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-lg border border-input p-0.5" role="group" aria-label="View">
            {(["jobs", "people"] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setView(key)}
                aria-pressed={view === key}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium",
                  view === key ? "bg-stone-900 text-white" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {key === "jobs" ? "Jobs" : "People"}
              </button>
            ))}
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={fullYearView}
            onClick={() => {
              setFullYearView((on) => !on);
              setOpenMonth(null);
            }}
            className="inline-flex items-center gap-2 text-sm font-medium text-foreground"
          >
            <span className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors", fullYearView ? "bg-stone-900" : "bg-stone-300")}>
              <span className={cn("absolute top-0.5 size-4 rounded-full bg-white transition-[left]", fullYearView ? "left-4" : "left-0.5")} />
            </span>
            Full year view
          </button>
          <button
            type="button"
            onClick={() => setEditor(emptyDraft(year))}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 text-sm font-semibold text-white hover:bg-stone-800"
          >
            <Plus className="size-4" />
            Add project
          </button>
        </div>
      </header>

      {/* Legend: B2W year = site colours; planning years = status colours, shade = work type */}
      {yearProjects.length > 0 && yearProjects.every(isWorkedProject) ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">All contracted (worked, from B2W)</span>
          {WORKED_SITE_COLOURS.map((row) => (
            <span key={row.site} className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ backgroundColor: row.strong }} />
              <span className="font-medium text-foreground">{row.site}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1 w-4 rounded-sm" style={{ backgroundColor: MULTI_JOB_MARK }} />
            more than one job that day
          </span>
        </div>
      ) : (
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
        {PLANNING_STATUSES.map((status) => (
          <span key={status} className="inline-flex items-center gap-1.5">
            {status === "Contracted" || status === "Pending" ? (
              <span className="inline-flex">
                <span className="size-2.5 rounded-l-sm" style={{ backgroundColor: planningColour("Piling", status).bg }} />
                <span className="size-2.5 rounded-r-sm" style={{ backgroundColor: planningColour("Civil", status).bg }} />
              </span>
            ) : (
              <span className="size-2.5 rounded-sm" style={{ backgroundColor: planningColour("", status).bg }} />
            )}
            <span className="font-medium text-foreground">{status}</span>
          </span>
        ))}
        <span className="text-[0.7rem]">darker = piling, lighter = civil / install</span>
      </div>
      )}

      <OverlookTopScroll rootRef={panelRef} year={year} watch={`${view}-${columns.length}-${yearProjects.length}-${dayByDay}`} />
      {view === "people" ? (
        <CrewOverlookPeople
          weeks={weeks}
          openWeek={openWeek}
          onOpenWeek={setOpenWeek}
          openMonth={openMonth}
          onOpenMonth={onMonth}
          dayColumns={dayColumns}
          projects={yearProjects}
          people={people}
          history={history}
          onCrewChange={(project, crew) => saveCrew(project, sortCrew(crew, history, project.site))}
        />
      ) : null}

      {/* Filters */}
      {view === "jobs" && yearProjects.length > 0 ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-4 sm:gap-3">
          <label className="grid min-w-[10rem] flex-1 gap-1 text-xs text-muted-foreground sm:max-w-xs">
            Project
            <input
              type="search"
              value={filterQuery}
              onChange={(event) => setFilterQuery(event.target.value)}
              placeholder="Name or location"
              className="h-9 rounded-lg border border-input bg-background px-2.5 text-sm text-foreground"
            />
          </label>
          <label className="grid min-w-[8rem] gap-1 text-xs text-muted-foreground">
            Location
            <select
              value={filterLocation}
              onChange={(event) => setFilterLocation(event.target.value)}
              className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"
            >
              <option value="">All</option>
              {locationOptions.map((location) => (
                <option key={location} value={location}>
                  {location}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-[8rem] gap-1 text-xs text-muted-foreground">
            Site
            <select
              value={filterSite}
              onChange={(event) => setFilterSite(event.target.value)}
              className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"
            >
              <option value="">All</option>
              {siteOptions.map((site) => (
                <option key={site} value={site}>
                  {site}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-[8rem] gap-1 text-xs text-muted-foreground">
            Status
            <select
              value={filterStatus}
              onChange={(event) => setFilterStatus(event.target.value as PlanningStatus | "")}
              className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"
            >
              <option value="">All</option>
              {PLANNING_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-[8rem] gap-1 text-xs text-muted-foreground">
            Work type
            <select
              value={filterWorkType === "all" ? "all" : filterWorkType}
              onChange={(event) => {
                const value = event.target.value;
                setFilterWorkType(value === "all" ? "all" : (value as PlanningWorkType));
              }}
              className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"
            >
              <option value="all">All</option>
              {WORK_TYPE_OPTIONS.map((option) => (
                <option key={option.label} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end gap-1">
            <button
              type="button"
              onClick={() => {
                setOpenJobs(new Set(yearProjects.filter(isWorkedProject).map((row) => row.id)));
                setHiddenCrew(new Set());
              }}
              className="h-9 rounded-lg border border-border px-2.5 text-sm font-medium text-foreground hover:bg-muted"
            >
              Expand all
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenJobs(new Set());
                setOpenCrew(new Set());
                setHiddenCrew(new Set(yearProjects.map((row) => row.id)));
              }}
              className="h-9 rounded-lg border border-border px-2.5 text-sm font-medium text-foreground hover:bg-muted"
            >
              Collapse all
            </button>
          </div>
          {filtersActive ? (
            <button
              type="button"
              onClick={() => {
                setFilterQuery("");
                setFilterLocation("");
                setFilterSite("");
                setFilterStatus("");
                setFilterWorkType("all");
              }}
              className="h-9 rounded-lg px-2.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Clear
            </button>
          ) : null}
        </div>
      ) : null}

      {view === "people" ? null : yearProjects.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No projects for {year} yet. Use Add project to start.
        </p>
      ) : projects.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No projects match these filters.
        </p>
      ) : (
        <div className={cn("w-full min-w-0 overflow-x-auto", dayByDay && "overlook-days")} data-overlook-scroll>
        <div className={cn("relative min-w-0 border-t border-border pt-4", dayByDay ? "w-max" : "w-full")}>
            {/* Month gridlines behind everything */}
            <div className="pointer-events-none absolute inset-0 top-4 grid" style={gridStyle} aria-hidden>
              <div />
              {columns.map((column, index) => (
                <div
                  key={column.key}
                  className={cn(
                    "border-l",
                    gapStarts.has(index)
                      ? "border-l-2 border-dashed border-stone-400"
                      : index > 0 && monthStarts.has(index)
                        ? "border-stone-300"
                        : "border-stone-100",
                  )}
                />
              ))}
            </div>

            <div ref={headRef} className="relative z-10 bg-card">
            {/* Month row */}
            <div className="relative grid" style={gridStyle}>
              <div className="pb-0.5 text-[0.65rem] font-medium text-muted-foreground">
                {dayByDay ? (
                  null
                ) : openMonth ? (
                  <button type="button" onClick={() => setOpenMonth(null)} className="font-semibold text-foreground hover:underline">
                    Back to year
                  </button>
                ) : null}
              </div>
              {monthSpans.map((span) => (
                <MonthLabel
                  key={`${span.label}-${span.start}`}
                  span={span}
                  openMonth={openMonth}
                  onOpenMonth={onMonth}
                />
              ))}
            </div>
            {/* Week row */}
            <div className="relative grid border-b border-border" style={gridStyle}>
              <div className="pb-1.5 text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
                {dayByDay ? (
                  null
                ) : openWeek ? (
                  <span className="flex flex-wrap gap-x-2 normal-case tracking-normal">
                    <button type="button" onClick={() => setOpenWeek(null)} className="font-semibold hover:underline">
                      Close week
                    </button>
                    <button type="button" onClick={() => setWeekPanel(openWeek)} className="hover:underline">
                      Who is free
                    </button>
                  </span>
                ) : null}
              </div>
              {columns.map((column) => (
                <button
                  type="button"
                  key={column.key}
                  data-day-head={dayByDay ? column.from : undefined}
                  onClick={() => {
                    if (!dayByDay) setOpenWeek(column.day ? null : column.from);
                  }}
                  className={cn(
                    "relative pb-2 pl-1 text-left text-[0.65rem] tabular-nums hover:bg-muted hover:text-foreground",
                    column.day ? "font-semibold text-foreground" : "text-muted-foreground",
                  )}
                  title={
                    column.day
                      ? `${formatMedium(column.from)} (click to close the week)`
                      : `Week of Monday ${formatMedium(column.from)}: click to see its days`
                  }
                >
                  <ColumnHeadLabel column={column} zoomed={Boolean(openMonth)} />
                  {yearProjects.some(isWorkedProject) ? <ColumnHeadcount column={column} /> : null}
                  <span className="absolute bottom-0 left-0 h-2 w-px bg-stone-500" aria-hidden />
                </button>
              ))}
            </div>

            </div>

            {/* Projects by site */}
            {groups.map((group) => (
              <div key={group.site || "unset"} className="relative">
                <div className="grid pt-4 pb-1" style={gridStyle}>
                  <div className="text-[0.7rem] font-semibold tracking-wider text-muted-foreground uppercase">
                    {group.site || "Tender Gauging"}
                  </div>
                </div>
                {group.projects.map((project) => {
                  const runs = barRuns(project, columns);
                  const muted = project.status === "Lost";
                  const peakCrew = projectPeakCrew(project);
                  const named = project.crew?.length ?? 0;
                  const isHistory = isWorkedProject(project);
                  const hasClash =
                    !isHistory &&
                    (project.crew ?? []).some((member) => clashesOnJob(yearProjects, member.personId, project, weeks));
                  return (
                    <Fragment key={project.id}>
                    <div className="group/row grid h-9 items-center" style={gridStyle}>
                      <div className="flex h-full min-w-0 items-center gap-2 pr-3">
                      <button
                        type="button"
                        onClick={() => (isHistory ? toggleCrew(project.id, named) : openEditor(project))}
                        aria-expanded={isHistory ? namesShown(project, named) : undefined}
                        className="flex h-full min-w-0 flex-1 items-center gap-2 bg-card text-left"
                        title={isHistory ? `${project.name}: click to show or hide who worked it` : `${project.name} · ${project.status}${project.workType ? ` · ${project.workType}` : ""}${project.location ? ` · ${project.location}` : ""}`}
                      >
                        {isHistory ? (
                          <span
                            className={cn(
                              "shrink-0 text-xs text-muted-foreground transition-transform",
                              namesShown(project, named) && "rotate-90",
                            )}
                          >
                            ▸
                          </span>
                        ) : null}
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: jobColour(project).bg }}
                        />
                        <span
                          className={cn(
                            "min-w-0 truncate text-sm group-hover/row:underline",
                            muted ? "text-muted-foreground line-through decoration-stone-400" : "font-medium",
                          )}
                        >
                          {project.name}
                          {project.location ? (
                            <span className="font-normal text-muted-foreground"> · {project.location}</span>
                          ) : null}
                        </span>
                      </button>
                        {peakCrew > 0 && !muted ? (
                          <button
                            type="button"
                            onClick={() => toggleCrew(project.id, named)}
                            aria-expanded={namesShown(project, named)}
                            className={cn(
                              "shrink-0 rounded px-1 text-xs tabular-nums underline decoration-dotted underline-offset-4 hover:bg-muted",
                              isHistory
                                ? "text-muted-foreground"
                                : hasClash
                                ? "font-semibold text-rose-700"
                                : named >= peakCrew
                                  ? "font-semibold text-emerald-800"
                                  : "text-muted-foreground",
                              namesShown(project, named) && "bg-muted",
                            )}
                            title={isHistory ? `${named} people worked on it (most at once: ${peakCrew}). Click to show or hide names.` : `${named} of ${peakCrew} people named${named ? `: ${crewMixLabel((project.crew ?? []).map((m) => m.role))}` : ""}${hasClash ? ". Someone here is also on another job the same week" : ""}. ${named ? " Click to show or hide names; click a name to change them." : " Click to type names."}`}
                          >
                            {isHistory ? `${named} ${named === 1 ? "person" : "people"}` : `${named}/${peakCrew}`}
                          </button>
                        ) : null}
                      </div>
                      {/* B2W history jobs: no job bar, the people's bars below say it all. */}
                      {isHistory && !namesShown(project, named) ? (
                        <WorkedJobSummary
                          jobName={project.name}
                          crew={project.crew ?? []}
                          lookup={workedLookup}
                          columns={columns}
                          colour={jobColour(project)}
                        />
                      ) : null}
                      {(isHistory ? [] : runs).map((run) => (
                          <button
                            type="button"
                            key={run.start}
                            onClick={() => openEditor(project)}
                            className="flex h-6 overflow-hidden rounded-md px-px transition-[filter] hover:brightness-110"
                            style={{ gridColumn: `${run.start + 2} / span ${run.length}`, gridRow: 1 }}
                            title={`${project.name} · ${formatMedium(columns[run.start].from)} to ${formatMedium(columns[run.start + run.length - 1].to)}`}
                          >
                            {run.segments.map((segment, index) => (
                              <span
                                key={index}
                                className={cn(
                                  "flex items-center justify-center text-xs font-semibold tabular-nums",
                                  index > 0 && "border-l-2 border-card",
                                )}
                                style={{
                                  flexGrow: segment.weeks,
                                  flexBasis: 0,
                                  backgroundColor: jobColour(project).bg,
                                  color: jobColour(project).fg,
                                }}
                              >
                                {isHistory ? "" : segment.crew}
                              </span>
                            ))}
                          </button>
                        ))}
                    </div>
                    {isHistory && namesShown(project, named) ? (
                      <WorkedJobCrew
                        jobName={project.name}
                        crew={project.crew ?? []}
                        lookup={workedLookup}
                        columns={columns}
                        gridStyle={gridStyle}
                        colour={jobColour(project)}
                      />
                    ) : null}
                    {!isHistory && namesShown(project, named) ? (
                      <div className="grid pb-1.5" style={gridStyle}>
                        <ul className="space-y-0.5 pr-3 pl-4">
                          {sortCrew(project.crew ?? [], history, project.site).map((member) => {
                            const clash = !isHistory && clashesOnJob(yearProjects, member.personId, project, weeks);
                            return (
                              <li key={member.personId} className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={(event) => openPicker(project, member.personId, event.currentTarget)}
                                  className="flex min-w-0 flex-1 items-baseline gap-1.5 rounded text-left hover:bg-muted"
                                  title={`${member.name}${member.role ? ` · ${member.role}` : ""}${clash ? " · also on another job the same week" : ""}. Click to swap for someone else.`}
                                >
                                  <span className={cn("max-w-[9rem] shrink-0 truncate text-xs", clash ? "font-semibold text-rose-700" : "text-foreground")}>
                                    {member.name}
                                  </span>
                                  {member.role ? (
                                    <span className="min-w-0 truncate text-[0.65rem] text-muted-foreground">{member.role}</span>
                                  ) : null}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeName(project, member)}
                                  aria-label={`Take ${member.name} off ${project.name}`}
                                  title={`Take ${member.name} off this job`}
                                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground/70 hover:bg-rose-50 hover:text-rose-700"
                                >
                                  <X className="size-3" />
                                </button>
                              </li>
                            );
                          })}
                          {named < peakCrew ? (
                            <li>
                              <button
                                type="button"
                                onClick={(event) => openPicker(project, null, event.currentTarget)}
                                className="flex items-center gap-1 rounded px-0.5 text-xs font-medium text-primary hover:bg-muted"
                              >
                                <Plus className="size-3" />
                                Add person
                                <span className="font-normal text-muted-foreground">({peakCrew - named} open)</span>
                              </button>
                            </li>
                          ) : null}
                        </ul>
                      </div>
                    ) : null}
                    </Fragment>
                  );
                })}
              </div>
            ))}

            {/* People needed per week (planning years only: B2W years show real daily counts in the header) */}
            {peak && !yearProjects.some(isWorkedProject) ? (
              <div className="relative mt-6 border-t border-border pt-3">
                <div className="grid" style={gridStyle}>
                  <div className="flex flex-col justify-end bg-card pr-3 pb-1">
                    <p className="text-sm font-semibold">People needed</p>
                    <p className="mt-1 flex items-center gap-1.5 text-[0.7rem] leading-snug text-muted-foreground">
                      <span className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: PLANNING_COLOURS.contractedPiling }} />
                      Signed work
                    </p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[0.7rem] leading-snug text-muted-foreground">
                      <span className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: PLANNING_COLOURS.pendingPiling }} />
                      Extra if pending jobs are won
                    </p>
                  </div>
                  {demand.map((row) => {
                    const height = 7.5; // rem
                    const contractedH = (row.contracted / scaleMax) * height;
                    const pendingH = (row.pending / scaleMax) * height;
                    const fits = (h: number) => h >= 0.8;
                    return (
                      <div
                        key={row.week}
                        className="flex h-[8rem] flex-col items-stretch justify-end px-[2px]"
                        title={
                          row.pending > 0
                            ? `${row.column.day ? formatMedium(row.column.from) : `Week of ${formatMedium(row.column.from)}`}: ${row.contracted} people for signed work, ${row.pending} more if pending jobs are won (${row.total} in all)`
                            : `${row.column.day ? formatMedium(row.column.from) : `Week of ${formatMedium(row.column.from)}`}: ${row.contracted} people for signed work`
                        }
                      >
                        {row.pending > 0 ? (
                          <span
                            className="flex items-center justify-center rounded-t-sm text-[0.6rem] font-semibold text-stone-900 tabular-nums"
                            style={{ height: `${pendingH}rem`, backgroundColor: PLANNING_COLOURS.pendingPiling }}
                          >
                            {fits(pendingH) ? row.pending : ""}
                          </span>
                        ) : null}
                        {row.contracted > 0 ? (
                          <span
                            className={cn(
                              "flex items-center justify-center text-[0.6rem] font-semibold text-white tabular-nums",
                              row.pending > 0 ? "" : "rounded-t-sm",
                            )}
                            style={{ height: `${contractedH}rem`, backgroundColor: PLANNING_COLOURS.contractedPiling }}
                          >
                            {fits(contractedH) ? row.contracted : ""}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                {/* Totals under the graph, like the Excel head count row */}
                <div className="grid border-t border-border pt-1.5" style={gridStyle}>
                  <div className="pr-3 text-[0.7rem] font-medium text-muted-foreground">Signed work</div>
                  {demand.map((row) => (
                    <div key={row.week} className="text-center text-[0.65rem] text-muted-foreground tabular-nums">
                      {row.contracted || ""}
                    </div>
                  ))}
                </div>
                <div className="grid pt-0.5" style={gridStyle}>
                  <div className="pr-3 text-[0.7rem] font-semibold">Total if pending won</div>
                  {demand.map((row) => (
                    <div
                      key={row.week}
                      className={cn(
                        "text-center text-[0.65rem] tabular-nums",
                        peak && row.week === peak.week ? "font-bold text-foreground" : "font-semibold text-foreground/80",
                      )}
                    >
                      {row.total || ""}
                    </div>
                  ))}
                </div>

                {/* Still to name, by site (hidden for now; flip SHOW_STILL_TO_NAME to bring it back) */}
                {SHOW_STILL_TO_NAME ? (
                <>
                <div className="mt-4 grid border-t border-border pt-2" style={gridStyle}>
                  <div className="pr-3">
                    <p className="text-sm font-semibold">Still to name</p>
                    <p className="text-[0.7rem] text-muted-foreground">People needed minus people named</p>
                  </div>
                </div>
                {gapSites.map((site) => (
                  <Fragment key={site}>
                    <div className="grid h-6 items-center" style={gridStyle}>
                      <div className="truncate pr-3 text-[0.7rem] font-medium">{site} · signed</div>
                      {columns.map((column) => {
                        const week = mondayOf(column.from);
                        const short = stillToNameForWeek(yearProjects, site, week, "Contracted");
                        return (
                          <div
                            key={column.key}
                            className={cn(
                              "mx-px rounded-sm text-center text-[0.65rem] font-semibold tabular-nums",
                              short > 0 ? "bg-rose-50 text-rose-700" : "",
                            )}
                            title={short > 0 ? `${site}, week of ${formatMedium(week)}: ${short} still to name on signed jobs` : undefined}
                          >
                            {short || ""}
                          </div>
                        );
                      })}
                    </div>
                    <div className="grid h-6 items-center" style={gridStyle}>
                      <div className="truncate pr-3 text-[0.7rem] text-muted-foreground">{site} · if pending won</div>
                      {columns.map((column) => {
                        const week = mondayOf(column.from);
                        const extra = stillToNameForWeek(yearProjects, site, week, "Pending");
                        return (
                          <div
                            key={column.key}
                            className="text-center text-[0.65rem] text-amber-800 tabular-nums"
                            title={extra > 0 ? `${site}, week of ${formatMedium(week)}: ${extra} more to name if pending jobs are won` : undefined}
                          >
                            {extra || ""}
                          </div>
                        );
                      })}
                    </div>
                  </Fragment>
                ))}
                </>
                ) : null}
              </div>
            ) : null}
        </div>
        </div>
      )}
      </div>

      {editor ? (
        <ProjectSheet
          initial={editor}
          year={year}
          locations={locationOptions}
          history={history}
          people={people}
          otherProjects={yearProjects.filter((row) => row.id !== editor.id)}
          onSave={save}
          onCancel={() => setEditor(null)}
          onDelete={editor.id ? () => setAskDelete(editor) : undefined}
        />
      ) : null}

      {picker
        ? (() => {
            const project = yearProjects.find((row) => row.id === picker.projectId);
            if (!project) return null;
            return (
              <PersonPicker
                project={project}
                replaceId={picker.replaceId}
                top={picker.top}
                left={picker.left}
                people={people}
                history={history}
                allProjects={yearProjects}
                onPick={(person) => pickPerson(project, picker.replaceId, person)}
                onClose={() => setPicker(null)}
              />
            );
          })()
        : null}

      {undoClear ? (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 z-[85] flex -translate-x-1/2 items-center gap-3 rounded-lg bg-stone-900 px-4 py-2.5 text-sm text-white shadow-lg sm:bottom-6"
        >
          {undoClear.name} taken off {undoClear.project.name}
          <button type="button" onClick={undoLastClear} className="font-semibold underline underline-offset-2">
            Undo
          </button>
        </div>
      ) : null}

      {weekPanel ? (
        <WeekSheet
          week={weekPanel}
          projects={yearProjects}
          people={people}
          history={history}
          onPlace={(project, member) =>
            saveCrew(project, sortCrew([...(project.crew ?? []), member], history, project.site))
          }
          onClose={() => setWeekPanel(null)}
        />
      ) : null}


      {askDelete ? (
        <CrewConfirmDialog
          title={`Delete ${askDelete.name}?`}
          message="It will be removed from this overlook. This does not change the Calendar."
          confirmLabel="Delete project"
          onConfirm={() => remove(askDelete.id)}
          onCancel={() => setAskDelete(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * One week: who is not placed on any job yet, and which jobs still have open spots.
 * Pick a person, then a job, to place them (whole job, planning only).
 */
function WeekSheet({
  week,
  projects,
  people,
  history,
  onPlace,
  onClose,
}: {
  week: string;
  projects: PlanningProject[];
  people: CrewPerson[];
  history: Map<string, PersonSiteHistory>;
  onPlace: (project: PlanningProject, member: PlanningCrewMember) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const openJobs = useMemo(
    () =>
      projects
        .filter((row) => row.status !== "Lost" && crewForWeek(row, week) > 0)
        .map((row) => ({ project: row, open: Math.max(0, projectPeakCrew(row) - (row.crew?.length ?? 0)) }))
        .sort(
          (a, b) =>
            (a.project.status === "Contracted" ? 0 : 1) - (b.project.status === "Contracted" ? 0 : 1) ||
            b.open - a.open ||
            a.project.name.localeCompare(b.project.name),
        ),
    [projects, week],
  );

  const free = useMemo(() => {
    const placed = placedPeopleForWeek(projects, week);
    return people
      .filter((person) => person.active !== false && !person.provisional && !placed.has(person.id))
      .map((person) => ({ person, info: history.get(person.id) }))
      .sort(
        (a, b) =>
          roleRank(a.info?.role || a.person.role) - roleRank(b.info?.role || b.person.role) ||
          (b.info?.total ?? 0) - (a.info?.total ?? 0) ||
          a.person.name.localeCompare(b.person.name),
      );
  }, [people, projects, week, history]);

  const pickedPerson = free.find((row) => row.person.id === picked) ?? null;
  const placedCount = people.filter((person) => person.active !== false && !person.provisional).length - free.length;

  function place(project: PlanningProject) {
    if (!pickedPerson) return;
    const { person, info } = pickedPerson;
    onPlace(project, { personId: person.id, name: person.name, role: info?.role || person.role || "" });
    setPicked(null);
  }

  return (
    <div className="fixed inset-0 z-[80] flex justify-end bg-black/25" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Who is free, week of ${formatMedium(week)}`}
        className="flex h-full w-full max-w-md flex-col bg-card shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-border px-5 py-4">
          <div>
            <p className="text-lg font-semibold tracking-tight">Week of {formatMedium(week)}</p>
            <p className="text-xs text-muted-foreground">
              {free.length} free · {placedCount} placed
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {pickedPerson ? (
            <div className="border-b border-border bg-muted/50 px-5 py-3">
              <p className="text-sm">
                Place <span className="font-semibold">{pickedPerson.person.name}</span> on:
              </p>
              <ul className="mt-2 space-y-1.5">
                {openJobs.map(({ project, open }) => (
                  <li key={project.id}>
                    <button
                      type="button"
                      disabled={open === 0}
                      onClick={() => place(project)}
                      className="flex w-full items-center gap-2 rounded-lg border border-input bg-card px-3 py-2 text-left text-sm hover:border-stone-900 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <span
                        className="size-2.5 shrink-0 rounded-sm"
                        style={{ backgroundColor: jobColour(project).bg }}
                      />
                      <span className="min-w-0 flex-1 truncate font-medium">{project.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {project.site || "Tender Gauging"} · {open ? `${open} open` : "full"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => setPicked(null)} className="mt-2 text-xs font-medium text-muted-foreground hover:underline">
                Cancel
              </button>
            </div>
          ) : null}

          <p className="px-5 pt-4 pb-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
            Not placed this week · managers first, then most often on site
          </p>
          {free.length === 0 ? (
            <p className="px-5 py-3 text-sm text-muted-foreground">Everyone is placed this week.</p>
          ) : (
            <ul className="pb-4">
              {free.map(({ person, info }) => (
                <li key={person.id}>
                  <button
                    type="button"
                    onClick={() => setPicked(person.id === picked ? null : person.id)}
                    className={cn(
                      "flex w-full items-baseline gap-2 px-5 py-1.5 text-left hover:bg-muted",
                      picked === person.id && "bg-stone-900 text-white hover:bg-stone-900",
                    )}
                  >
                    <span className="text-sm font-medium">{person.name}</span>
                    <span className={cn("truncate text-xs", picked === person.id ? "text-white/80" : "text-muted-foreground")}>
                      {info?.role || person.role}
                    </span>
                    {info?.usualSite ? (
                      <span
                        className={cn("ml-auto shrink-0 text-[0.7rem]", picked === person.id ? "text-white/80" : "text-muted-foreground")}
                      >
                        {info.usualSite}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

/** Small list right where you clicked: pick a person to add, or to swap in. */
function PersonPicker({
  project,
  replaceId,
  top,
  left,
  people,
  history,
  allProjects,
  onPick,
  onClose,
}: {
  project: PlanningProject;
  replaceId: string | null;
  top: number;
  left: number;
  people: CrewPerson[];
  history: Map<string, PersonSiteHistory>;
  allProjects: PlanningProject[];
  onPick: (person: CrewPerson) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top, left });

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const height = box.offsetHeight;
    const width = box.offsetWidth;
    let nextTop = top;
    if (top + height > window.innerHeight - 8) nextTop = Math.max(8, top - height - 32);
    const nextLeft = Math.min(left, window.innerWidth - width - 8);
    setPos({ top: nextTop, left: Math.max(8, nextLeft) });
  }, [top, left]);

  useEffect(() => {
    function onDown(event: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) onClose();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onClose, { passive: true });
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onClose);
    };
  }, [onClose]);

  const unavailable = useMemo(() => unavailableFor(project, allProjects, people), [project, allProjects, people]);
  const onJob = useMemo(() => new Set((project.crew ?? []).map((row) => row.personId)), [project.crew]);
  const replacing = replaceId ? (project.crew ?? []).find((row) => row.personId === replaceId) : null;

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people
      .filter((person) => person.active !== false && !person.provisional)
      .filter((person) => !onJob.has(person.id) && !unavailable.has(person.id))
      .map((person) => ({ person, info: history.get(person.id) }))
      .filter(
        ({ person, info }) =>
          !q || person.name.toLowerCase().includes(q) || (info?.role || person.role || "").toLowerCase().includes(q),
      )
      .sort(
        (a, b) =>
          roleRank(a.info?.role || a.person.role) - roleRank(b.info?.role || b.person.role) ||
          daysAtSite(b.info, project.site) - daysAtSite(a.info, project.site) ||
          (b.info?.total ?? 0) - (a.info?.total ?? 0) ||
          a.person.name.localeCompare(b.person.name),
      );
  }, [people, onJob, unavailable, history, query, project.site]);

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label={replacing ? `Swap ${replacing.name}` : `Add a person to ${project.name}`}
      className="fixed z-[90] flex w-72 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl"
      style={{ top: pos.top, left: pos.left }}
    >
      <div className="border-b border-border px-3 pt-2.5 pb-2">
        <p className="mb-1.5 truncate text-xs font-semibold">
          {replacing ? `Swap ${replacing.name} for…` : `Add to ${project.name}`}
        </p>
        <input
          autoFocus
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && list[0]) onPick(list[0].person);
          }}
          placeholder="Type a name or role"
          className="h-8 w-full rounded-md border border-input bg-card px-2 text-sm"
        />
      </div>
      <ul className="max-h-72 overflow-y-auto py-1">
        {list.length === 0 ? (
          <li className="px-3 py-2 text-xs text-muted-foreground">No one available.</li>
        ) : (
          list.map(({ person, info }) => (
            <li key={person.id}>
              <button
                type="button"
                onClick={() => onPick(person)}
                className="flex w-full items-baseline gap-2 px-3 py-1.5 text-left hover:bg-muted"
              >
                <span className="shrink-0 text-sm font-medium">{person.name}</span>
                <span className="min-w-0 truncate text-xs text-muted-foreground">{info?.role || person.role}</span>
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

/** Right-hand panel to add or edit one project. */
function ProjectSheet({
  initial,
  year,
  locations,
  history,
  people,
  otherProjects,
  onSave,
  onCancel,
  onDelete,
}: {
  initial: PlanningProject;
  year: number;
  locations: string[];
  history: Map<string, PersonSiteHistory>;
  people: CrewPerson[];
  otherProjects: PlanningProject[];
  onSave: (project: PlanningProject) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [draft, setDraft] = useState<PlanningProject>(() => ({
    ...initial,
    location: initial.location ?? "",
  }));

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  function setPhase(index: number, patch: Partial<PlanningPhase>) {
    setDraft((current) => ({
      ...current,
      phases: current.phases.map((phase, i) => (i === index ? { ...phase, ...patch } : phase)),
    }));
  }

  function addPhase() {
    setDraft((current) => {
      const last = current.phases[current.phases.length - 1];
      const from = last ? addDays(last.to, 1) : `${year}-06-07`;
      return {
        ...current,
        phases: [...current.phases, { from, to: addDays(from, 13), crew: last?.crew ?? 5 }],
      };
    });
  }

  const inputClass = "h-9 w-full rounded-lg border border-input bg-card px-2.5 text-sm";
  const [crewQuery, setCrewQuery] = useState("");
  const crew = draft.crew ?? [];
  const peakCrew = projectPeakCrew(draft);

  /** Other live jobs this person is already planned on that overlap this one. */
  function busyWith(personId: string): string[] {
    const mine = mondaysWithWork(draft);
    return otherProjects
      .filter((row) => row.status !== "Lost" && (row.crew ?? []).some((member) => member.personId === personId))
      .filter((row) => [...mondaysWithWork(row)].some((week) => mine.has(week)))
      .map((row) =>
        row.status === "Contracted" && draft.status !== "Contracted" ? `${row.name} (signed, comes first)` : row.name,
      );
  }

  const unavailable = useMemo(
    () => unavailableFor(draft, [...otherProjects, draft], people),
    [draft, otherProjects, people],
  );
  const candidates = useMemo(() => {
    const taken = new Set(crew.map((member) => member.personId));
    const query = crewQuery.trim().toLowerCase();
    return people
      .filter((person) => person.active !== false && !person.provisional && !taken.has(person.id))
      .filter((person) => !unavailable.has(person.id))
      .filter((person) => !query || person.name.toLowerCase().includes(query) || (person.role || "").toLowerCase().includes(query))
      .map((person) => ({ person, info: history.get(person.id) }))
      .sort(
        (a, b) =>
          roleRank(a.info?.role || a.person.role) - roleRank(b.info?.role || b.person.role) ||
          daysAtSite(b.info, draft.site) - daysAtSite(a.info, draft.site) ||
          (b.info?.total ?? 0) - (a.info?.total ?? 0) ||
          a.person.name.localeCompare(b.person.name),
      );
  }, [crew, crewQuery, people, history, draft.site, unavailable]);

  const full = peakCrew > 0 && crew.length >= peakCrew;
  function addMember(person: CrewPerson) {
    if (full) return;
    const info = history.get(person.id);
    setDraft((current) => ({
      ...current,
      crew: sortCrew(
        [...(current.crew ?? []), { personId: person.id, name: person.name, role: info?.role || person.role || "" }],
        history,
        current.site,
      ),
    }));
  }

  function setMember(personId: string, patch: Partial<PlanningCrewMember>) {
    setDraft((current) => ({
      ...current,
      crew: (current.crew ?? []).map((member) => (member.personId === personId ? { ...member, ...patch } : member)),
    }));
  }

  return (
    <div className="fixed inset-0 z-[80] flex justify-end bg-black/25" onMouseDown={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={initial.id ? `Edit ${initial.name}` : "Add project"}
        className="flex h-full w-full max-w-md flex-col bg-card shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <p className="text-lg font-semibold tracking-tight">{initial.id ? "Edit project" : "Add project"}</p>
          <button
            type="button"
            aria-label="Close"
            onClick={onCancel}
            className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">Name</span>
            <input
              autoFocus={!initial.id}
              value={draft.name}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              className={inputClass}
              placeholder="e.g. WTP - Civil"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">Site</span>
              <input
                value={draft.site}
                onChange={(event) => setDraft({ ...draft, site: event.target.value })}
                placeholder="Iqaluit"
                list="forecast-sites"
                className={inputClass}
              />
              <datalist id="forecast-sites">
                <option value="Iqaluit" />
                <option value="Pond Inlet" />
                <option value="Kugluktuk" />
                <option value="Alert" />
              </datalist>
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">Location</span>
              <input
                value={draft.location}
                onChange={(event) => setDraft({ ...draft, location: event.target.value })}
                placeholder="Camp, hub, area…"
                list="forecast-locations"
                className={inputClass}
              />
              <datalist id="forecast-locations">
                {locations.map((location) => (
                  <option key={location} value={location} />
                ))}
              </datalist>
            </label>
          </div>

          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">Work type</span>
            <select
              value={draft.workType}
              onChange={(event) => setDraft({ ...draft, workType: event.target.value as PlanningWorkType })}
              className={inputClass}
            >
              {WORK_TYPE_OPTIONS.map((option) => (
                <option key={option.label} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <fieldset className="grid gap-1.5 text-sm">
            <legend className="mb-1.5 font-medium">Status</legend>
            <div className="grid grid-cols-2 gap-2">
              {PLANNING_STATUSES.map((status) => (
                <button
                  type="button"
                  key={status}
                  onClick={() => setDraft({ ...draft, status })}
                  className={cn(
                    "flex h-9 items-center gap-2 rounded-lg border px-2.5 text-left text-sm",
                    draft.status === status
                      ? "border-stone-900 font-semibold"
                      : "border-input text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span className="size-2.5 rounded-sm" style={{ backgroundColor: planningColour(draft.workType, status).bg }} />
                  {status}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Only Contracted adds to people needed. Pending is maybe awarded, not signed.
            </p>
          </fieldset>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <p className="text-sm font-medium">Dates and people</p>
              <button type="button" onClick={addPhase} className="text-xs font-semibold text-primary hover:underline">
                + Add dates
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              Add another line when the number of people changes.
            </p>
            {draft.phases.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                No dates yet — add a date range above when you know them.
              </p>
            ) : (
              <ul className="space-y-2">
                {draft.phases.map((phase, index) => (
                  <li key={index} className="grid grid-cols-[1fr_1fr_4.5rem_2.25rem] items-end gap-2">
                    <label className="grid gap-1 text-xs">
                      {index === 0 ? <span className="text-muted-foreground">From</span> : null}
                      <input
                        type="date"
                        value={phase.from}
                        onChange={(event) => setPhase(index, { from: event.target.value })}
                        className={inputClass}
                      />
                    </label>
                    <label className="grid gap-1 text-xs">
                      {index === 0 ? <span className="text-muted-foreground">To</span> : null}
                      <input
                        type="date"
                        value={phase.to}
                        onChange={(event) => setPhase(index, { to: event.target.value })}
                        className={inputClass}
                      />
                    </label>
                    <label className="grid gap-1 text-xs">
                      {index === 0 ? <span className="text-muted-foreground">People</span> : null}
                      <input
                        type="number"
                        min={0}
                        value={phase.crew}
                        onChange={(event) => setPhase(index, { crew: Math.max(0, Number(event.target.value) || 0) })}
                        className={inputClass}
                      />
                    </label>
                    <button
                      type="button"
                      aria-label="Remove these dates"
                      onClick={() =>
                        setDraft((current) => ({ ...current, phases: current.phases.filter((_, i) => i !== index) }))
                      }
                      className="flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-rose-800"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between">
              <p className="text-sm font-medium">Crew</p>
              <p className={cn("text-xs tabular-nums", peakCrew > 0 && crew.length >= peakCrew ? "text-emerald-800" : "text-muted-foreground")}>
                {crew.length}
                {peakCrew > 0 ? ` of ${peakCrew}` : ""} named
              </p>
            </div>
            {crew.length ? (
              <p className="text-xs font-medium">{crewMixLabel(crew.map((member) => member.role))}</p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              Who we plan to send, for the whole job. Planning only: nothing is added to the Calendar.
            </p>

            {crew.length ? (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {crew.map((member) => {
                  const info = history.get(member.personId);
                  const busy = busyWith(member.personId);
                  return (
                    <li key={member.personId} className="space-y-1.5 px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", busy.length && "text-rose-700")}>
                          {member.name}
                        </span>
                        <input
                          value={member.role}
                          onChange={(event) => setMember(member.personId, { role: event.target.value })}
                          list="overlook-roles"
                          placeholder="Role"
                          aria-label={`Role for ${member.name}`}
                          className="h-8 w-32 rounded-md border border-input bg-card px-2 text-xs"
                        />
                        <button
                          type="button"
                          aria-label={`Remove ${member.name}`}
                          onClick={() =>
                            setDraft((current) => ({
                              ...current,
                              crew: (current.crew ?? []).filter((row) => row.personId !== member.personId),
                            }))
                          }
                          className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-rose-800"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                      {info ? <p className="text-[0.7rem] text-muted-foreground">{info.category}</p> : null}
                      {busy.length ? (
                        <p className="text-[0.7rem] font-medium text-rose-700">Also on {busy.join(", ")} at the same time</p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
            <datalist id="overlook-roles">
              {PLANNING_ROLE_SUGGESTIONS.map((role) => (
                <option key={role} value={role} />
              ))}
            </datalist>

            {full ? (
              <p className="text-xs text-emerald-800">All {peakCrew} spots named. Remove someone to change the crew.</p>
            ) : (
            <div className="rounded-lg border border-border">
              <input
                type="search"
                value={crewQuery}
                onChange={(event) => setCrewQuery(event.target.value)}
                placeholder="Add a person: type a name or role"
                className="h-9 w-full rounded-t-lg border-b border-border bg-card px-3 text-sm"
              />
              <p className="px-3 pt-2 text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
                {draft.site.trim() ? `Most often at ${draft.site.trim()} first` : "Most often on site first"}
              </p>
              <ul className="max-h-64 overflow-y-auto py-1">
                {candidates.length === 0 ? (
                  <li className="px-3 py-2 text-xs text-muted-foreground">No one matches.</li>
                ) : (
                  candidates.slice(0, 60).map(({ person, info }) => {
                    const busy = busyWith(person.id);
                    return (
                      <li key={person.id}>
                        <button
                          type="button"
                          onClick={() => addMember(person)}
                          className="flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-muted"
                        >
                          <Plus className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline gap-2">
                              <span className="truncate text-sm font-medium">{person.name}</span>
                              <span className="truncate text-[0.7rem] text-muted-foreground">{info?.role || person.role}</span>
                            </span>
                            {info ? <span className="block text-[0.7rem] text-muted-foreground">{info.category}</span> : null}
                            {busy.length ? (
                              <span className="block text-[0.7rem] font-medium text-rose-700">Already on {busy.join(", ")}</span>
                            ) : null}
                          </span>
                        </button>
                      </li>
                    );
                  })
                )}
              </ul>
            </div>
            )}
          </div>

          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">Notes</span>
            <textarea
              value={draft.notes}
              onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
              rows={3}
              className="w-full rounded-lg border border-input bg-card px-2.5 py-2 text-sm"
              placeholder="Optional"
            />
          </label>
        </div>

        <div className="flex items-center gap-2 border-t border-border px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {onDelete ? (
            <button
              type="button"
              onClick={onDelete}
              className="h-9 rounded-lg px-3 text-sm font-medium text-rose-800 hover:bg-rose-50"
            >
              Delete
            </button>
          ) : null}
          <div className="ml-auto flex gap-2">
            <button type="button" onClick={onCancel} className="h-9 rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted">
              Cancel
            </button>
            <button
              type="button"
              disabled={!draft.name.trim()}
              onClick={() => onSave(draft)}
              className="h-9 rounded-lg bg-stone-900 px-4 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-40"
            >
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Every-day view bar (Full year view off), pinned at the top while scrolling down: previous / next month. */
function OverlookTopScroll({ rootRef, watch, year }: { rootRef: React.RefObject<HTMLDivElement | null>; watch: string; year: number }) {
  const [state, setState] = useState({ left: 0, max: 0, month: 0, width: 0 });
  const scrollerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const scroller = rootRef.current?.querySelector<HTMLElement>("[data-overlook-scroll]") ?? null;
    scrollerRef.current = scroller;
    if (!scroller) return;
    const read = () => {
      const max = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      const heads = [...scroller.querySelectorAll<HTMLElement>("[data-day-head]")];
      const name = (heads[0]?.parentElement?.firstElementChild as HTMLElement | null)?.offsetWidth ?? 0;
      const first = heads.find((head) => head.offsetLeft + head.offsetWidth > scroller.scrollLeft + name + 4);
      const month = first ? Number(first.dataset.dayHead!.slice(5, 7)) - 1 : 0;
      setState({ left: scroller.scrollLeft, max, month, width: 0 });
    };
    read();
    scroller.addEventListener("scroll", read, { passive: true });
    const observer = new ResizeObserver(read);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", read);
      observer.disconnect();
    };
  }, [rootRef, watch]);
  const go = (dir: -1 | 1) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (scroller.querySelector("[data-day-head]")) {
      const month = state.month + dir;
      if (month < 0 || month > 11) return;
      scrollOverlookTo(rootRef.current, `${year}-${String(month + 1).padStart(2, "0")}-01`);
      return;
    }
    scroller.scrollBy({ left: dir * Math.max(240, scroller.clientWidth * 0.8), behavior: "smooth" });
  };
  if (state.max <= 0) return null;
  return (
    <div
      className="sticky z-20 w-full bg-card py-2"
      style={{ top: "var(--crew-nav-h, 0px)" }}
      data-overlook-bar
    >
      <div className="mb-1 flex items-center gap-2">
        <button
          type="button"
          aria-label="Scroll calendar left"
          onClick={() => go(-1)}
          disabled={state.left <= 0}
          className="inline-flex size-9 items-center justify-center rounded-full border border-border bg-card text-primary shadow-sm hover:bg-muted disabled:opacity-40"
        >
          <ChevronLeft className="size-5" />
        </button>
        <button
          type="button"
          aria-label="Scroll calendar right"
          onClick={() => go(1)}
          disabled={state.left >= state.max - 1}
          className="inline-flex size-9 items-center justify-center rounded-full border border-border bg-card text-primary shadow-sm hover:bg-muted disabled:opacity-40"
        >
          <ChevronRight className="size-5" />
        </button>
        <span className="text-sm font-semibold">
          {MONTHS[state.month]} {year}
        </span>
      </div>
    </div>
  );
}
