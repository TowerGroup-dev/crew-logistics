"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";
import { addDays, formatMedium } from "@/lib/dates";
import { roleRank, type PersonSiteHistory } from "@/lib/crew-planning-history";
import { siteOnDay } from "@/lib/crew-site-days";
import { siteColour } from "@/lib/crew-sites";
import {
  WORKED_RANGE,
  busiestDay,
  isGeneralJob,
  matchWorked,
  workedForRange,
  workedHeadcount,
  workedJobName,
  type WorkedPerson,
} from "@/lib/crew-worked";
import {
  CREW_CATEGORY_ORDER,
  CREW_ROLE_ORDER,
  crewCategoryFor,
  normalizeRole,
  roleSectionTitle,
  type CrewPerson,
} from "@/lib/crew-schedule";
import { CrewRoleHeader } from "@/components/crew-role-header";
import {
  isWorkedProject,
  WORKED_SITE_COLOURS,
  crewForRange,
  planningColour,
  projectPeakCrew,
  type PlanningCrewMember,
  type PlanningProject,
} from "@/lib/crew-workforce-planning";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** One column: a whole Monday week, or one day of the week that is opened up. */
export type Column = {
  key: string;
  from: string;
  to: string;
  day: boolean;
  /** Date to label the column by: the first week of a year that starts mid-week says "1 Jan", not "29 Dec". */
  labelFrom?: string;
};

/** Weeks across, with the opened week (if any) replaced by its 7 days. */
export function buildColumns(weeks: string[], openWeek: string | null): Column[] {
  const out: Column[] = [];
  for (const [index, week] of weeks.entries()) {
    if (week === openWeek) {
      for (let i = 0; i < 7; i += 1) {
        const iso = addDays(week, i);
        out.push({ key: iso, from: iso, to: iso, day: true });
      }
    } else {
      const to = addDays(week, 6);
      const crossesIntoYear = index === 0 && week.slice(0, 4) !== to.slice(0, 4);
      out.push({ key: week, from: week, to, day: false, labelFrom: crossesIntoYear ? `${to.slice(0, 4)}-01-01` : undefined });
    }
  }
  return out;
}

/** People a job needs in this column (a week, or one day). */
export function crewForColumn(project: PlanningProject, column: Column): number {
  return crewForRange(project, column.from, column.to);
}

/** Grid column sizes: weeks share the width, opened days get a bit more room. */
export function columnTracks(columns: Column[], dayByDay = false): string {
  if (dayByDay) return `repeat(${columns.length}, 1.75rem)`;
  return columns.map((column) => (column.day ? "minmax(1.6rem, 1.4fr)" : "minmax(0, 1fr)")).join(" ");
}

/** Month name above the chart: tap to zoom into that month's weeks, tap again for the year. */
export function MonthLabel({
  span,
  openMonth,
  onOpenMonth,
}: {
  span: { label: string; key: string; start: number; length: number };
  openMonth: string | null;
  onOpenMonth: (month: string | null) => void;
}) {
  const open = openMonth === span.key;
  const outside = Boolean(openMonth) && !open;
  return (
    <button
      type="button"
      onClick={() => onOpenMonth(open ? null : span.key)}
      className={cn(
        "mb-1 truncate rounded-md px-1 py-0.5 text-left text-xs font-semibold hover:bg-muted",
        open ? "bg-stone-900 text-white hover:bg-stone-800" : outside ? "text-muted-foreground" : "text-foreground",
      )}
      style={{ gridColumn: `${span.start + 2} / span ${span.length}` }}
      title={open ? "Back to the whole year" : `See ${span.label} week by week`}
      data-month-label
    >
      <span>
        {span.label}
        {open ? " · weeks" : ""}
      </span>
    </button>
  );
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Week number or day box at the top of the chart. Roomier labels when a month is open. */
/** People working that day (busiest day for a week), shown under the date like the Calendar. */
export function HeadcountPill({ count, title }: { count: number; title: string }) {
  if (!count) return <span className="mt-1 block h-4" aria-hidden />;
  return (
    <span
      className="mx-auto mt-1 block w-fit min-w-[1.1rem] rounded bg-sky-100 px-1 text-center text-[0.6rem] leading-4 font-semibold text-sky-800 tabular-nums"
      data-tip={title}
    >
      {count}
    </span>
  );
}

export function ColumnHeadLabel({ column, zoomed }: { column: Column; zoomed: boolean }) {
  const start = column.labelFrom ?? column.from;
  const date = new Date(`${start}T12:00:00`);
  const dayIndex = (date.getDay() + 6) % 7;
  const dayNum = Number(start.slice(8, 10));
  if (column.day) {
    const weekend = dayIndex >= 5;
    return (
      <span className={cn("block text-center leading-tight", weekend && "text-muted-foreground")}>
        <span className={cn("block", zoomed && "text-sm")}>{dayNum}</span>
        <span className="block text-[0.6rem] font-medium uppercase">{zoomed ? WEEKDAY_SHORT[dayIndex] : WEEKDAY_LETTERS[dayIndex]}</span>
      </span>
    );
  }
  if (!zoomed) return <>{dayNum}</>;
  const end = column.to;
  const endMonth = MONTH_SHORT[Number(end.slice(5, 7)) - 1];
  const startMonth = MONTH_SHORT[Number(start.slice(5, 7)) - 1];
  return (
    <span className="block leading-tight">
      <span className="block text-sm font-semibold text-foreground">
        {dayNum} {startMonth !== endMonth ? startMonth : ""}
      </span>
      <span className="block text-[0.6rem]">to {Number(end.slice(8, 10))} {endMonth}</span>
    </span>
  );
}

/** Calendar section order: Managers, Surveyors, Operators / Truck Drivers, Labourers, Mechanics, then others. */
function calendarRoleRank(role: string) {
  const index = (CREW_ROLE_ORDER as readonly string[]).indexOf(normalizeRole(role));
  return index === -1 ? CREW_ROLE_ORDER.length : index;
}

export const WEEKDAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

/** Short camp code for the Calendar line (IQA, POND, …). */
function shortSite(code: string) {
  return code.length > 4 ? code.slice(0, 4) : code;
}

export function jobOnColumn(project: PlanningProject, column: Column) {
  return crewForColumn(project, column) > 0;
}

/**
 * People view of the Overlook: one row per employee (managers first), weeks across
 * (click a week to open its 7 days). Each row shows the planned jobs (draft, this page
 * only) and, underneath, where the Calendar already has them. Click a box to place.
 */
export function CrewOverlookPeople({
  weeks,
  projects,
  people,
  history,
  onCrewChange,
  openWeek,
  onOpenWeek,
  openMonth,
  onOpenMonth,
  dayColumns,
}: {
  weeks: string[];
  /** Full year view off: every day of the year as a column (scrolls sideways). */
  dayColumns: Column[] | null;
  /** Month zoomed into its weeks (shared with the Jobs view). */
  openMonth: string | null;
  onOpenMonth: (month: string | null) => void;
  /** Week opened into days (shared with the Jobs view). */
  openWeek: string | null;
  onOpenWeek: (week: string | null) => void;
  /** All of this year's jobs (not filtered). */
  projects: PlanningProject[];
  people: CrewPerson[];
  history: Map<string, PersonSiteHistory>;
  onCrewChange: (project: PlanningProject, crew: PlanningCrewMember[]) => void;
}) {
  const setOpenWeek = onOpenWeek;
  const [menu, setMenu] = useState<{ personId: string; column: Column; top: number; left: number } | null>(null);
  const [query, setQuery] = useState("");


  /** 2026 B2W: people whose job lines are open (folded to one line by default). */
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  function toggleExpanded(key: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  const dayByDay = Boolean(dayColumns);
  const headRef = useRef<HTMLDivElement>(null);
  useFloatingHead(headRef, `${dayByDay}-${openWeek}-${openMonth}`);
  const columns = useMemo(() => dayColumns ?? buildColumns(weeks, openWeek), [dayColumns, weeks, openWeek]);

  const monthSpans = useMemo(() => {
    const spans: { label: string; key: string; start: number; length: number }[] = [];
    columns.forEach((column, index) => {
      const start = column.labelFrom ?? column.from;
      const label = MONTHS[Number(start.slice(5, 7)) - 1];
      const last = spans[spans.length - 1];
      if (last && last.label === label) last.length += 1;
      else spans.push({ label, key: start.slice(0, 7), start: index, length: 1 });
    });
    return spans;
  }, [columns]);
  const monthStarts = useMemo(() => new Set(monthSpans.map((span) => span.start)), [monthSpans]);

  /** B2W "worked" history, linked to Calendar people by name. */
  const worked = useMemo(() => matchWorked(people), [people]);
  /** B2W is shown on its real dates only (nothing in years it has no data for). */
  const workedShift = 0;
  const viewYear = (weeks[Math.floor(weeks.length / 2)] || "").slice(0, 4);
  const showWorked = viewYear >= WORKED_RANGE.from.slice(0, 4) && viewYear <= WORKED_RANGE.to.slice(0, 4);
  const workedOnly = useMemo(() => {
    const key = query.trim().toLowerCase();
    return worked.unmatched
      .filter((row) => !key || `${row.name} ${row.trade}`.toLowerCase().includes(key))
      .sort((a, b) => roleRank(a.trade) - roleRank(b.trade) || a.name.localeCompare(b.name));
  }, [worked, query]);



  // Planned jobs only: B2W history jobs already show as the coloured "worked" line.
  const live = useMemo(
    () => projects.filter((row) => row.status !== "Lost" && !isWorkedProject(row)),
    [projects],
  );

  const roster = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people
      .filter((person) => person.active !== false && !person.provisional)
      .map((person) => ({ person, role: history.get(person.id)?.role || person.role || "" }))
      .filter(({ person, role }) => !q || person.name.toLowerCase().includes(q) || role.toLowerCase().includes(q))
      // Same order as the Calendar: role sections, then Regular / Local / Sub / Temp, then name.
      .sort(
        (a, b) =>
          calendarRoleRank(a.role) - calendarRoleRank(b.role) ||
          CREW_CATEGORY_ORDER.indexOf(crewCategoryFor(a.person)) - CREW_CATEGORY_ORDER.indexOf(crewCategoryFor(b.person)) ||
          a.person.name.localeCompare(b.person.name),
      );
  }, [people, history, query]);

  const groups = useMemo(() => {
    const out: { label: string; rows: typeof roster }[] = [];
    for (const row of roster) {
      const label = roleSectionTitle(normalizeRole(row.role) || "Other");
      const last = out[out.length - 1];
      if (last && last.label === label) last.rows.push(row);
      else out.push({ label, rows: [row] });
    }
    return out;
  }, [roster]);

  /** 2026: only people with B2W hours, in Calendar role sections, then B2W-only people. */
  const workedGroups = useMemo(() => {
    const out: { label: string; rows: { key: string; name: string; worked: WorkedPerson }[] }[] = [];
    for (const group of groups) {
      const rows = group.rows
        .map(({ person }) => ({ key: person.id, name: person.name, worked: worked.byPersonId.get(person.id) }))
        .filter((row): row is { key: string; name: string; worked: WorkedPerson } => Boolean(row.worked));
      if (rows.length) out.push({ label: group.label, rows });
    }
    if (workedOnly.length)
      out.push({
        label: "In B2W, not on the Calendar",
        rows: workedOnly.map((row) => ({ key: `b2w-${row.name}`, name: row.name, worked: row })),
      });
    return out;
  }, [groups, worked, workedOnly]);

  const gridStyle: CSSProperties = {
    gridTemplateColumns: `var(--overlook-name) ${columnTracks(columns, dayByDay)}`,
  };

  function openMenu(personId: string, column: Column, anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    setMenu({ personId, column, top: rect.bottom + 4, left: rect.left });
  }

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a person or role"
          className="h-9 w-56 rounded-lg border border-input bg-background px-2.5 text-sm text-foreground"
        />
        {showWorked ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setExpanded(new Set(workedGroups.flatMap((group) => group.rows.map((row) => row.key))))}
              className="h-9 rounded-lg border border-border px-2.5 text-sm font-medium text-foreground hover:bg-muted"
            >
              Expand all
            </button>
            <button
              type="button"
              onClick={() => setExpanded(new Set())}
              className="h-9 rounded-lg border border-border px-2.5 text-sm font-medium text-foreground hover:bg-muted"
            >
              Collapse all
            </button>
          </div>
        ) : null}
        <span>
          {showWorked
            ? ""
            : "Top bar = planned job (draft). Grey line = the Calendar. Click a box to place or move someone. Tap a month for its weeks, then a week for its days."}
        </span>
      </div>

      <div className={cn("w-full min-w-0 overflow-x-auto", dayByDay && "overlook-days")} data-overlook-scroll>
        <div className={cn("relative min-w-[48rem]", dayByDay && "w-max")}>
          {/* Month and week lines */}
          <div className="pointer-events-none absolute inset-0 grid" style={gridStyle} aria-hidden>
            <div />
            {columns.map((column, index) => (
              <div
                key={column.key}
                className={cn(
                  "border-l",
                  index > 0 && monthStarts.has(index) ? "border-stone-300" : "border-stone-100",
                  column.day && "bg-stone-50/60",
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
                <button type="button" onClick={() => onOpenMonth(null)} className="font-semibold text-foreground hover:underline">
                  Back to year
                </button>
              ) : (
                "Tap a month for its weeks"
              )}
            </div>
            {monthSpans.map((span) => (
              <MonthLabel key={`${span.label}-${span.start}`} span={span} openMonth={openMonth} onOpenMonth={onOpenMonth} />
            ))}
          </div>
          {/* Week / day row */}
          <div className="relative grid border-b border-border" style={gridStyle}>
            <div className="pb-1.5 text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
              {dayByDay ? (
                null
              ) : openWeek ? (
                <button type="button" onClick={() => setOpenWeek(null)} className="normal-case hover:underline">
                  Close week of{" "}
                  {formatMedium(
                    openWeek === weeks[0] && openWeek.slice(0, 4) !== addDays(openWeek, 6).slice(0, 4)
                      ? `${addDays(openWeek, 6).slice(0, 4)}-01-01`
                      : openWeek,
                  )}
                </button>
              ) : (
                <>
                  <span className="normal-case tracking-normal">Tap a week for its days</span>
                </>
              )}
            </div>
            {columns.map((column) => {
              const week = column.day ? null : column.from;
              return (
                <button
                  type="button"
                  key={column.key}
                  data-day-head={dayByDay ? column.from : undefined}
                  onClick={() => {
                    if (!dayByDay) setOpenWeek(column.day ? null : week);
                  }}
                  className={cn(
                    "relative pb-1.5 pl-1 text-left text-[0.65rem] tabular-nums hover:bg-muted hover:text-foreground",
                    column.day ? "font-semibold text-foreground" : "text-muted-foreground",
                  )}
                  title={column.day ? `${formatMedium(column.from)} (click to close)` : `Week of ${formatMedium(column.from)}: click to see days`}
                >
                  <ColumnHeadLabel column={column} zoomed={Boolean(openMonth)} />
                  {showWorked ? <ColumnHeadcount column={column} /> : null}
                  <span className="absolute bottom-0 left-0 h-2 w-px bg-stone-500" aria-hidden />
                </button>
              );
            })}
          </div>

          </div>

          {showWorked
            ? workedGroups.map((group) => (
                <Fragment key={group.label}>
                  <CrewRoleHeader
                    role={group.label}
                    count={group.rows.length}
                    className="crew-role-band relative h-10 items-center border-y border-slate-300 bg-slate-200 px-3 py-0"
                  />
                  {group.rows.map((row) => (
                    <WorkedPersonBlock
                      key={row.key}
                      name={row.name}
                      worked={row.worked}
                      columns={columns}
                      gridStyle={gridStyle}
                      open={expanded.has(row.key)}
                      onToggle={() => toggleExpanded(row.key)}
                    />
                  ))}
                </Fragment>
              ))
            : null}
          {!showWorked && groups.map((group) => (
            <Fragment key={group.label}>
              <CrewRoleHeader
                role={group.label}
                count={group.rows.length}
                className="crew-role-band relative h-10 items-center border-y border-slate-300 bg-slate-200 px-3 py-0"
              />
              {group.rows.map(({ person, role }) => (
                <PersonRow
                  key={person.id}
                  person={person}
                  role={role}
                  columns={columns}
                  projects={live}
                  gridStyle={gridStyle}
                  worked={undefined}
                  workedShift={workedShift}
                  onCell={(column, anchor) => openMenu(person.id, column, anchor)}
                />
              ))}
            </Fragment>
          ))}

          {roster.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No one matches.</p>
          ) : null}
        </div>
      </div>

      {menu
        ? (() => {
            const person = people.find((row) => row.id === menu.personId);
            if (!person) return null;
            return (
              <PlaceMenu
                person={person}
                role={history.get(person.id)?.role || person.role || ""}
                column={menu.column}
                projects={live}
                top={menu.top}
                left={menu.left}
                onAdd={(project) => {
                  const member: PlanningCrewMember = {
                    personId: person.id,
                    name: person.name,
                    role: history.get(person.id)?.role || person.role || "",
                  };
                  onCrewChange(project, [...(project.crew ?? []).filter((row) => row.personId !== person.id), member]);
                  setMenu(null);
                }}
                onRemove={(project) => {
                  onCrewChange(
                    project,
                    (project.crew ?? []).filter((row) => row.personId !== person.id),
                  );
                  setMenu(null);
                }}
                onClose={() => setMenu(null)}
              />
            );
          })()
        : null}
    </div>
  );
}

function PersonRow({
  person,
  role,
  columns,
  projects,
  gridStyle,
  worked,
  workedShift,
  onCell,
}: {
  person: CrewPerson;
  role: string;
  columns: Column[];
  projects: PlanningProject[];
  gridStyle: CSSProperties;
  worked: WorkedPerson | undefined;
  workedShift: number;
  onCell: (column: Column, anchor: HTMLElement) => void;
}) {
  const mine = useMemo(
    () => projects.filter((row) => (row.crew ?? []).some((member) => member.personId === person.id)),
    [projects, person.id],
  );

  /** Planned job bars: consecutive columns on the same job make one bar. */
  const bars = useMemo(() => {
    const out: { project: PlanningProject; start: number; length: number }[] = [];
    for (const project of mine) {
      let current: { project: PlanningProject; start: number; length: number } | null = null;
      columns.forEach((column, index) => {
        if (jobOnColumn(project, column)) {
          if (current && current.start + current.length === index) current.length += 1;
          else {
            current = { project, start: index, length: 1 };
            out.push(current);
          }
        } else current = null;
      });
    }
    return out;
  }, [mine, columns]);

  /** Columns where 2+ planned jobs overlap. */
  const clashes = useMemo(() => {
    const out = new Set<number>();
    columns.forEach((column, index) => {
      if (mine.filter((project) => jobOnColumn(project, column)).length > 1) out.add(index);
    });
    return out;
  }, [mine, columns]);

  /** Calendar line: site code per column, merged into runs. */
  const calendar = useMemo(() => {
    const codes = columns.map((column) => {
      const seen = new Map<string, number>();
      for (let iso = column.from; iso <= column.to; iso = addDays(iso, 1)) {
        const code = siteOnDay(person, iso);
        if (code) seen.set(code, (seen.get(code) || 0) + 1);
      }
      if (seen.size === 0) return "";
      return [...seen.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    });
    const runs: { code: string; start: number; length: number }[] = [];
    codes.forEach((code, index) => {
      if (!code) return;
      const last = runs[runs.length - 1];
      if (last && last.code === code && last.start + last.length === index) last.length += 1;
      else runs.push({ code, start: index, length: 1 });
    });
    return runs;
  }, [person, columns]);

  return (
    <div className="relative grid h-[3.25rem] items-stretch border-b border-border" style={gridStyle}>
      <div className="flex min-w-0 items-center self-center pr-3 pl-3" title={`${person.name} · ${role}`}>
        <span className={cn("min-w-0 truncate text-sm", clashes.size ? "font-semibold text-rose-700" : "")}>
          {person.name}
        </span>
      </div>
      {/* Click targets, one per column */}
      {columns.map((column, index) => (
        <button
          type="button"
          key={column.key}
          onClick={(event) => onCell(column, event.currentTarget)}
          className="hover:bg-stone-900/5"
          style={{ gridColumn: `${index + 2} / span 1`, gridRow: 1 }}
          aria-label={`${person.name}, ${column.day ? formatMedium(column.from) : `week of ${formatMedium(column.from)}`}`}
        />
      ))}
      {bars.map((bar) => {
        const colour = planningColour(bar.project.workType, bar.project.status);
        return (
          <span
            key={`${bar.project.id}-${bar.start}`}
            className="pointer-events-none mt-1 flex h-4 items-center overflow-hidden rounded px-1 text-[0.6rem] font-semibold whitespace-nowrap"
            style={{
              gridColumn: `${bar.start + 2} / span ${bar.length}`,
              gridRow: 1,
              alignSelf: "start",
              backgroundColor: colour.bg,
              color: colour.fg,
            }}
            title={bar.project.name}
          >
            {bar.length >= 2 ? bar.project.name : ""}
          </span>
        );
      })}
      {[...clashes].map((index) => (
        <span
          key={`clash-${index}`}
          className="pointer-events-none mt-1 h-4 rounded bg-rose-600/80"
          style={{ gridColumn: `${index + 2} / span 1`, gridRow: 1, alignSelf: "start" }}
          title="On two jobs at once"
        />
      ))}
      <WorkedLine worked={worked} columns={columns} workedShift={workedShift} />
      {calendar.map((run) => (
        <span
          key={`cal-${run.start}`}
          className="pointer-events-none mb-1 flex h-2.5 items-center self-end overflow-hidden rounded-sm bg-stone-300 px-0.5 text-[0.5rem] leading-none font-semibold text-stone-700"
          style={{ gridColumn: `${run.start + 2} / span ${run.length}`, gridRow: 1 }}
          title={`Calendar: ${run.code}`}
        >
          {run.length >= 1 ? shortSite(run.code) : ""}
        </span>
      ))}
    </div>
  );
}

type WorkedRun = { job: string; jobName: string; site: string; start: number; length: number; days: number; hours: number; others: number };

/** B2W line: one block per run of columns on the same job, coloured by site (pale for yard / general work). */
function WorkedLine({
  worked,
  columns,
  workedShift,
}: {
  worked: WorkedPerson | undefined;
  columns: Column[];
  workedShift: number;
}) {
  const runs = useMemo(() => {
    const out: WorkedRun[] = [];
    if (!worked) return out;
    columns.forEach((column, index) => {
      const hit = workedForRange(worked, addDays(column.from, workedShift), addDays(column.to, workedShift), addDays);
      if (!hit) return;
      const last = out[out.length - 1];
      if (last && last.job === hit.day.job && last.start + last.length === index) {
        last.length += 1;
        last.days += hit.daysWorked;
        last.hours += column.day ? hit.day.hours : 0;
        last.others += column.day ? hit.day.otherJobs.length : 0;
      } else
        out.push({
          job: hit.day.job,
          jobName: hit.day.jobName,
          site: hit.day.site,
          start: index,
          length: 1,
          days: hit.daysWorked,
          hours: column.day ? hit.day.hours : 0,
          others: column.day ? hit.day.otherJobs.length : 0,
        });
    });
    return out;
  }, [worked, columns, workedShift]);

  return (
    <>
      {runs.map((run) => {
        const colour = siteColour(run.site || null);
        const general = isGeneralJob(run.jobName);
        const single = columns[run.start]?.day && run.length === 1;
        const label = run.jobName;
        const extra = single && run.others ? ` +${run.others}` : "";
        const when = workedShift ? ` (${WORKED_RANGE.to.slice(0, 4)})` : "";
        const title = single
          ? `B2W${when}: ${run.jobName} · ${run.site || "?"} · ${run.hours} h${
              run.others ? ` · also ${columns[run.start] ? otherJobNames(worked, addDays(columns[run.start]!.from, workedShift)) : ""}` : ""
            }`
          : `B2W${when}: ${run.jobName} · ${run.site || "?"} · ${run.days} day${run.days === 1 ? "" : "s"} worked`;
        return (
          <span
            key={`worked-${run.start}`}
            className={cn(
              "pointer-events-none flex h-3.5 items-center self-start overflow-hidden rounded-sm px-1 text-[0.55rem] leading-none font-semibold text-ellipsis whitespace-nowrap",
              general ? colour.chip : colour.solid,
            )}
            style={{ gridColumn: `${run.start + 2} / span ${run.length}`, gridRow: 1, marginTop: "1.4rem" }}
            title={title}
          >
            <FitText text={`${label}${extra}`} />
          </span>
        );
      })}
    </>
  );
}

const SITE_ORDER = ["IQA", "POND", "ALRT", "KUG"];
const SITE_NAME: Record<string, string> = { IQA: "Iqaluit", POND: "Pond Inlet", ALRT: "Alert", KUG: "Kugluktuk" };
const GENERAL_WORK = /yard|garage|maintenance|as & when|camp|quarry operations|misc/i;

function siteFill(site: string, jobName: string) {
  const hit = WORKED_SITE_COLOURS.find((row) => row.site === SITE_NAME[site]);
  if (!hit) return { bg: "#D6D3D1", fg: "#292524" };
  void jobName;
  return { bg: hit.strong, fg: "#FFFFFF" };
}

/** Mark under a day with more than one job (thicker for 3+). Neutral so it never reads as a site. */
export const MULTI_JOB_MARK = "#57534E";

function hoursLabel(hours: number) {
  return `${Math.round(hours * 100) / 100} h`;
}

function formatHours(hours: number) {
  return `${Math.round(hours * 10) / 10} h`;
}

/** A stretch of consecutive calendar days, drawn at day precision whatever the zoom. */
export type DayRun = { from: string; to: string; bg: string; title: string };

function dayIndex(iso: string) {
  return Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
}

/** Consecutive days (no gaps) from a set of ISO dates. */
export function consecutiveRuns(days: Iterable<string>): { from: string; to: string; days: number }[] {
  const sorted = [...days].sort();
  const out: { from: string; to: string; days: number }[] = [];
  for (const iso of sorted) {
    const last = out[out.length - 1];
    if (last && dayIndex(iso) - dayIndex(last.to) === 1) {
      last.to = iso;
      last.days += 1;
    } else out.push({ from: iso, to: iso, days: 1 });
  }
  return out;
}

export function rangeLabel(from: string, to: string) {
  return from === to ? formatMedium(from) : `${formatMedium(from)} to ${formatMedium(to)}`;
}

/**
 * Draw day runs on the chart's columns. A week column is split into 7 day slots, so one day
 * worked shows as a thin mark in its own day, never stretched across the week.
 */
export function DayRunsLane({
  runs,
  columns,
  marginTop,
  height,
}: {
  runs: DayRun[];
  columns: Column[];
  marginTop: string;
  height: string;
}) {
  return (
    <>
      {columns.map((column, index) => {
        const pieces = runs.filter((run) => run.from <= column.to && run.to >= column.from);
        if (!pieces.length) return null;
        const start = dayIndex(column.from);
        const length = dayIndex(column.to) - start + 1;
        return (
          <span
            key={column.key}
            className="pointer-events-none relative"
            style={{ gridColumn: `${index + 2} / span 1`, gridRow: 1, alignSelf: "start", marginTop, height }}
          >
            {pieces.map((run, pieceIndex) => {
              const from = run.from > column.from ? run.from : column.from;
              const to = run.to < column.to ? run.to : column.to;
              const a = dayIndex(from) - start;
              const b = dayIndex(to) - start + 1;
              const opensHere = run.from >= column.from;
              const closesHere = run.to <= column.to;
              return (
                <span
                  key={`${run.from}-${run.to}-${pieceIndex}`}
                  className="pointer-events-auto absolute inset-y-0"
                  style={{
                    left: `${(a / length) * 100}%`,
                    width: `max(2px, ${((b - a) / length) * 100}%)`,
                    backgroundColor: run.bg,
                    borderTopLeftRadius: opensHere ? 3 : 0,
                    borderBottomLeftRadius: opensHere ? 3 : 0,
                    borderTopRightRadius: closesHere ? 3 : 0,
                    borderBottomRightRadius: closesHere ? 3 : 0,
                  }}
                  data-tip={run.title}
                />
              );
            })}
          </span>
        );
      })}
    </>
  );
}

export type SummaryJob = { job: string; jobName: string; site: string; days: Map<string, number> };

/**
 * Folded person line, day by day: each day shows its main job (real projects before yard /
 * As & When, then the job with most days) as the solid bar. A day with more jobs gets a mark
 * underneath (thicker for 3+) whose tooltip lists every job and its hours. Touching days of the
 * same colour join into one bar.
 */
export function summaryRuns(jobs: SummaryJob[]): { solid: DayRun[]; thin: DayRun[]; busy: DayRun[] } {
  const general = (job: SummaryJob) => (GENERAL_WORK.test(job.jobName) ? 1 : 0);
  const ranked = [...jobs].sort((a, b) => general(a) - general(b) || b.days.size - a.days.size);
  const mainOn = new Map<string, SummaryJob>();
  for (const job of ranked) {
    for (const iso of job.days.keys()) {
      if (!mainOn.has(iso)) mainOn.set(iso, job);
    }
  }
  // Solid: one bar per stretch of days in a row at the same site. Hover lists every job in it.
  const solid: DayRun[] = [];
  let current: { from: string; to: string; site: string } | null = null;
  const close = () => {
    if (!current) return;
    const { from, to, site } = current;
    const rows = jobs
      .map((job) => {
        let days = 0;
        let hours = 0;
        for (const [iso, h] of job.days) {
          if (iso < from || iso > to) continue;
          days += 1;
          hours += h;
        }
        return { job, days, hours };
      })
      .filter((row) => row.days > 0)
      .sort((a, b) => b.hours - a.hours);
    const worked = consecutiveRuns([...mainOn.keys()].filter((iso) => iso >= from && iso <= to)).reduce((n, r) => n + r.days, 0);
    const total = rows.reduce((sum, row) => sum + row.hours, 0);
    solid.push({
      from,
      to,
      bg: siteFill(site, "").bg,
      title: `${SITE_NAME[site] || site}\n${rangeLabel(from, to)} · ${worked} day${worked === 1 ? "" : "s"} · ${hoursLabel(total)}\n\n${rows
        .map((row) => `${row.job.jobName} · ${row.days} day${row.days === 1 ? "" : "s"} · ${hoursLabel(row.hours)}`)
        .join("\n")}`,
    });
  };
  for (const iso of [...mainOn.keys()].sort()) {
    const site = mainOn.get(iso)!.site;
    if (current && current.site === site && dayIndex(iso) - dayIndex(current.to) === 1) current.to = iso;
    else {
      close();
      current = { from: iso, to: iso, site };
    }
  }
  close();

  // Days with more than one job: a mark under that day listing every job and its hours.
  // 2 jobs = thin line; 3 or more = thicker line so busy days stand out.
  const thin: DayRun[] = [];
  const busy: DayRun[] = [];
  const allDays = new Set<string>();
  for (const job of jobs) for (const iso of job.days.keys()) allDays.add(iso);
  for (const iso of [...allDays].sort()) {
    const today = jobs
      .filter((job) => job.days.has(iso))
      .map((job) => ({ job, hours: job.days.get(iso) ?? 0 }))
      .sort((a, b) => b.hours - a.hours);
    if (today.length < 2) continue;
    const list = today.map((row) => `${row.job.jobName} · ${hoursLabel(row.hours)}`).join("\n");
    const run: DayRun = {
      from: iso,
      to: iso,
      bg: MULTI_JOB_MARK,
      title: `${formatMedium(iso)}\n${today.length} jobs that day:\n${list}`,
    };
    (today.length >= 3 ? busy : thin).push(run);
  }
  return { solid, thin, busy };
}

/** One person in the B2W year: name and totals, then one line per job (Iqaluit first) with days and hours. */
function WorkedPersonBlock({
  name,
  worked,
  columns,
  gridStyle,
  open,
  onToggle,
}: {
  name: string;
  worked: WorkedPerson;
  columns: Column[];
  gridStyle: CSSProperties;
  open: boolean;
  onToggle: () => void;
}) {
  const jobs = useMemo(() => {
    const byJob = new Map<string, { job: string; jobName: string; site: string; days: Map<string, number>; hours: number }>();
    for (const day of worked.days.values()) {
      for (const row of day.jobs) {
        let hit = byJob.get(row.job);
        if (!hit) byJob.set(row.job, (hit = { job: row.job, jobName: row.jobName, site: row.site, days: new Map(), hours: 0 }));
        hit.days.set(day.iso, row.hours);
        hit.hours += row.hours;
      }
    }
    const rank = (site: string) => (SITE_ORDER.indexOf(site) === -1 ? SITE_ORDER.length : SITE_ORDER.indexOf(site));
    return [...byJob.values()].sort((a, b) => rank(a.site) - rank(b.site) || b.days.size - a.days.size);
  }, [worked]);

  const sites = useMemo(() => {
    const seen = new Set(jobs.map((job) => job.site));
    return SITE_ORDER.filter((site) => seen.has(site));
  }, [jobs]);
  const summary = useMemo(() => summaryRuns(jobs), [jobs]);

  return (
    <div className={cn("border-b border-border", open && "pb-1")}>
      <div className="relative grid h-9 items-stretch" style={gridStyle}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 items-center gap-1.5 self-center pr-3 pl-2 text-left"
          title={open ? "Hide their jobs" : "Show their jobs"}
        >
          <span className={cn("shrink-0 text-xs text-muted-foreground transition-transform", open && "rotate-90")}>▸</span>
          <span className="min-w-0 truncate text-sm font-semibold">{name}</span>
          <span className="flex shrink-0 items-center gap-1">
            {sites.map((site) => (
              <span
                key={site}
                className="size-2 rounded-full"
                style={{ backgroundColor: siteFill(site, "").bg }}
                title={SITE_NAME[site] || site}
              />
            ))}
          </span>
        </button>
        <DayRunsLane runs={summary.solid} columns={columns} marginTop="0.5rem" height="1.25rem" />
        <DayRunsLane runs={summary.thin} columns={columns} marginTop="1.875rem" height="0.25rem" />
        <DayRunsLane runs={summary.busy} columns={columns} marginTop="1.8rem" height="0.45rem" />
      </div>
      {open && jobs.map((job) => {
        const fill = siteFill(job.site, job.jobName);
        return (
          <div key={job.job} className="relative grid h-6 items-center" style={gridStyle}>
            <div className="flex min-w-0 items-center gap-1.5 pr-3 pl-5" title={`${job.jobName} · ${SITE_NAME[job.site] || job.site}`}>
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: fill.bg }} />
              <span className="min-w-0 truncate text-xs">{job.jobName}</span>
            </div>
            <DayRunsLane
              runs={consecutiveRuns(job.days.keys()).map((run) => ({
                from: run.from,
                to: run.to,
                bg: fill.bg,
                title: `${job.jobName}\n${rangeLabel(run.from, run.to)}\n${run.days} day${run.days === 1 ? "" : "s"} · ${hoursLabel(
                  [...job.days].filter(([iso]) => iso >= run.from && iso <= run.to).reduce((sum, [, h]) => sum + h, 0),
                )}`,
              }))}
              columns={columns}
              marginTop="0.25rem"
              height="1rem"
            />
          </div>
        );
      })}
    </div>
  );
}

/** Shows the text only when it fits whole; otherwise nothing (no "Pond Inl"). Hover still has the name. */
export function FitText({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const check = () => setFits(el.scrollWidth <= box.clientWidth - 6);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(box);
    return () => observer.disconnect();
  }, [text]);
  return (
    <span ref={ref} className={cn("whitespace-nowrap", !fits && "invisible")}>
      {text}
    </span>
  );
}

function otherJobNames(worked: WorkedPerson | undefined, iso: string) {
  const day = worked?.days.get(iso);
  return day ? day.otherJobs.map((job) => workedJobName(job)).join(", ") : "";
}

/** Every day of the year as its own column (Full year view off). */
export function buildDayColumns(from: string, to: string): Column[] {
  const out: Column[] = [];
  for (let iso = from; iso <= to; iso = addDays(iso, 1)) out.push({ key: iso, from: iso, to: iso, day: true });
  return out;
}

/** Scroll the visible Overlook chart sideways so this day sits at the left, just after the names. */
export function scrollOverlookTo(root: HTMLElement | null, iso: string) {
  const scroller = root?.querySelector<HTMLElement>("[data-overlook-scroll]");
  const cell = scroller?.querySelector<HTMLElement>(`[data-day-head="${iso}"]`);
  if (!scroller || !cell) return;
  const nameWidth = (cell.parentElement?.firstElementChild as HTMLElement | null)?.offsetWidth ?? 0;
  scroller.scrollTo({ left: Math.max(0, cell.offsetLeft - nameWidth), behavior: "smooth" });
}

/** Small menu on a person's box: jobs they are on that week (take off) and jobs they can join. */
function PlaceMenu({
  person,
  role,
  column,
  projects,
  top,
  left,
  onAdd,
  onRemove,
  onClose,
}: {
  person: CrewPerson;
  role: string;
  column: Column;
  projects: PlanningProject[];
  top: number;
  left: number;
  onAdd: (project: PlanningProject) => void;
  onRemove: (project: PlanningProject) => void;
  onClose: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top, left });

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let nextTop = top;
    if (top + box.offsetHeight > window.innerHeight - 8) nextTop = Math.max(8, top - box.offsetHeight - 40);
    setPos({ top: nextTop, left: Math.max(8, Math.min(left, window.innerWidth - box.offsetWidth - 8)) });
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

  const running = projects.filter((project) => jobOnColumn(project, column));
  const on = running.filter((project) => (project.crew ?? []).some((member) => member.personId === person.id));
  const could = running
    .filter((project) => !on.includes(project))
    .sort(
      (a, b) =>
        (a.status === "Contracted" ? 0 : 1) - (b.status === "Contracted" ? 0 : 1) || a.name.localeCompare(b.name),
    );

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label={`Place ${person.name}`}
      className="fixed z-[90] w-72 overflow-hidden rounded-xl border border-border bg-card shadow-xl"
      style={{ top: pos.top, left: pos.left }}
    >
      <div className="border-b border-border px-3 py-2.5">
        <p className="truncate text-sm font-semibold">{person.name}</p>
        <p className="text-xs text-muted-foreground">
          {role ? `${role} · ` : ""}
          {column.day ? formatMedium(column.from) : `week of ${formatMedium(column.from)}`}
        </p>
      </div>
      <div className="max-h-80 overflow-y-auto py-1">
        {on.length ? (
          <>
            <p className="px-3 pt-1.5 pb-0.5 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
              Planned on
            </p>
            {on.map((project) => (
              <div key={project.id} className="flex items-center gap-2 px-3 py-1.5">
                <span
                  className="size-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: planningColour(project.workType, project.status).bg }}
                />
                <span className="min-w-0 flex-1 truncate text-sm">{project.name}</span>
                <button
                  type="button"
                  onClick={() => onRemove(project)}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                >
                  <X className="size-3" />
                  Take off
                </button>
              </div>
            ))}
          </>
        ) : null}
        <p className="px-3 pt-1.5 pb-0.5 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
          {on.length ? "Or also put on" : "Put on a job"} (whole job)
        </p>
        {could.length === 0 ? (
          <p className="px-3 py-1.5 text-xs text-muted-foreground">No jobs running then.</p>
        ) : (
          could.map((project) => {
            const open = projectPeakCrew(project) - (project.crew?.length ?? 0);
            return (
              <button
                type="button"
                key={project.id}
                disabled={open <= 0}
                onClick={() => onAdd(project)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span
                  className="size-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: planningColour(project.workType, project.status).bg }}
                />
                <span className="min-w-0 flex-1 truncate text-sm">{project.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {project.site || "Tender Gauging"} · {open > 0 ? `${open} open` : "full"}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function shortDate(iso: string) {
  return `${Number(iso.slice(8, 10))} ${SHORT_MONTHS[Number(iso.slice(5, 7)) - 1]}`;
}

/** Under a B2W job (Jobs view): each person who worked it, until when, and bars for their days on it. */
export function WorkedJobCrew({
  jobName,
  crew,
  lookup,
  columns,
  gridStyle,
  colour,
}: {
  jobName: string;
  crew: { personId: string; name: string }[];
  lookup: Map<string, WorkedPerson>;
  columns: Column[];
  gridStyle: CSSProperties;
  colour: { bg: string; fg: string };
}) {
  const rows = useMemo(
    () =>
      crew
        .map((member) => {
          const worked = lookup.get(member.personId);
          const days = new Map<string, number>();
          if (worked)
            for (const day of worked.days.values())
              for (const row of day.jobs) if (row.jobName === jobName) days.set(day.iso, row.hours);
          const dates = [...days.keys()].sort();
          return { member, days, first: dates[0] ?? "", last: dates[dates.length - 1] ?? "" };
        })
        .filter((row) => row.days.size > 0)
        .sort((a, b) => a.first.localeCompare(b.first) || a.member.name.localeCompare(b.member.name)),
    [crew, lookup, jobName],
  );
  return (
    <div className="pb-2">
      {rows.map(({ member, days, first, last }) => (
        <div key={member.personId} className="relative grid h-6 items-center" style={gridStyle}>
          <div className="flex min-w-0 items-baseline gap-1.5 pr-3 pl-4" title={`${member.name}: ${shortDate(first)} to ${shortDate(last)}`}>
            <span className="min-w-0 truncate text-xs">{member.name}</span>
            <span className="shrink-0 text-[0.65rem] text-muted-foreground">until {shortDate(last)}</span>
          </div>
          <DayRunsLane
            runs={consecutiveRuns(days.keys()).map((run) => ({
              from: run.from,
              to: run.to,
              bg: colour.bg,
              title: `${member.name}\n${rangeLabel(run.from, run.to)}\n${run.days} day${run.days === 1 ? "" : "s"} · ${hoursLabel(
                [...days].filter(([iso]) => iso >= run.from && iso <= run.to).reduce((sum, [, h]) => sum + h, 0),
              )}`,
            }))}
            columns={columns}
            marginTop="0.25rem"
            height="1rem"
          />
        </div>
      ))}
    </div>
  );
}

/**
 * Keep the month + day header in view while the page scrolls down (the chart scrolls sideways,
 * so CSS sticky cannot be used). Slides the header down under the nav and the Day by day bar.
 */
export function useFloatingHead(headRef: React.RefObject<HTMLElement | null>, watch: unknown) {
  useEffect(() => {
    const head = headRef.current;
    if (!head) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const box = head.parentElement;
      if (!box) return;
      const navH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--crew-nav-h")) || 0;
      const bar = document.querySelector<HTMLElement>("[data-overlook-bar]");
      const top = navH + (bar ? bar.offsetHeight + 4 : 0);
      const boxTop = box.getBoundingClientRect().top;
      const natural = head.offsetTop;
      const room = box.offsetHeight - natural - head.offsetHeight;
      const shift = Math.max(0, Math.min(top - (boxTop + natural), room));
      head.style.transform = shift ? `translateY(${shift}px)` : "";
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
      head.style.transform = "";
    };
  }, [headRef, watch]);
}

/** Folded B2W job (Jobs view): one line with every day anyone worked it; hover for dates and who. */
export function WorkedJobSummary({
  jobName,
  crew,
  lookup,
  columns,
  colour,
}: {
  jobName: string;
  crew: { personId: string; name: string }[];
  lookup: Map<string, WorkedPerson>;
  columns: Column[];
  colour: { bg: string; fg: string };
}) {
  const runs = useMemo(() => {
    /** day -> person -> hours on this job */
    const who = new Map<string, Map<string, number>>();
    for (const member of crew) {
      const worked = lookup.get(member.personId);
      if (!worked) continue;
      for (const day of worked.days.values())
        for (const row of day.jobs)
          if (row.jobName === jobName) {
            if (!who.has(day.iso)) who.set(day.iso, new Map());
            who.get(day.iso)!.set(member.name, (who.get(day.iso)!.get(member.name) ?? 0) + row.hours);
          }
    }
    return consecutiveRuns(who.keys()).map((run) => {
      const people = new Map<string, number>();
      for (const [iso, names] of who)
        if (iso >= run.from && iso <= run.to) for (const [name, hours] of names) people.set(name, (people.get(name) ?? 0) + hours);
      const total = [...people.values()].reduce((sum, hours) => sum + hours, 0);
      const list = [...people.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([name, hours]) => `${name} · ${hoursLabel(hours)}`)
        .join("\n");
      return {
        from: run.from,
        to: run.to,
        bg: colour.bg,
        title: `${jobName}\n${rangeLabel(run.from, run.to)} · ${run.days} day${run.days === 1 ? "" : "s"} · ${hoursLabel(total)}\n\n${
          run.days === 1 ? "" : "Everyone across these days, "
        }${people.size} ${people.size === 1 ? "person" : "people"}:\n${list}`,
      };
    });
  }, [crew, lookup, jobName, colour.bg]);
  // Where a column is one day, hovering that day lists only the people on the job that day.
  const perDay = useMemo(() => {
    const out = new Map<string, Map<string, number>>();
    for (const member of crew) {
      const worked = lookup.get(member.personId);
      if (!worked) continue;
      for (const day of worked.days.values())
        for (const row of day.jobs)
          if (row.jobName === jobName) {
            if (!out.has(day.iso)) out.set(day.iso, new Map());
            out.get(day.iso)!.set(member.name, (out.get(day.iso)!.get(member.name) ?? 0) + row.hours);
          }
    }
    return out;
  }, [crew, lookup, jobName]);
  return (
    <>
      <DayRunsLane runs={runs} columns={columns} marginTop="0.5rem" height="1.25rem" />
      {columns.map((column, index) => {
        if (!column.day) return null;
        const people = perDay.get(column.from);
        if (!people?.size) return null;
        const total = [...people.values()].reduce((sum, hours) => sum + hours, 0);
        const list = [...people.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([name, hours]) => `${name} · ${hoursLabel(hours)}`)
          .join("\n");
        return (
          <span
            key={`d-${column.key}`}
            style={{ gridColumn: `${index + 2} / span 1`, gridRow: 1, alignSelf: "start", marginTop: "0.5rem", height: "1.25rem", zIndex: 1 }}
            data-tip={`${jobName}\n${formatMedium(column.from)} · ${hoursLabel(total)}\n\n${people.size} ${
              people.size === 1 ? "person" : "people"
            }:\n${list}`}
          />
        );
      })}
    </>
  );
}

/**
 * Hover box for the Overlook bars (anything with data-tip): first line bold, then one item per
 * line. Replaces the browser's one-line tooltip so lists of people or jobs read top to bottom.
 */
export function OverlookTooltip() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  useEffect(() => {
    const over = (event: MouseEvent) => {
      const el = (event.target as HTMLElement | null)?.closest?.("[data-tip]") as HTMLElement | null;
      if (!el) {
        setTip(null);
        return;
      }
      setTip({ text: el.dataset.tip || "", x: event.clientX, y: event.clientY });
    };
    const move = (event: MouseEvent) => setTip((current) => (current ? { ...current, x: event.clientX, y: event.clientY } : current));
    const hide = () => setTip(null);
    document.addEventListener("mouseover", over);
    document.addEventListener("mousemove", move, { passive: true });
    window.addEventListener("scroll", hide, { passive: true });
    return () => {
      document.removeEventListener("mouseover", over);
      document.removeEventListener("mousemove", move);
      window.removeEventListener("scroll", hide);
    };
  }, []);
  if (!tip || !tip.text) return null;
  const [first, ...rest] = tip.text.split("\n");
  const width = 380;
  const left = Math.min(tip.x + 14, (typeof window === "undefined" ? 1200 : window.innerWidth) - width - 8);
  const lines = tip.text.split("\n").length;
  const estHeight = 20 + lines * 18;
  const below = tip.y + 18;
  const top = typeof window !== "undefined" && below + estHeight > window.innerHeight ? Math.max(8, tip.y - estHeight - 10) : below;
  return (
    <div
      className="pointer-events-none fixed z-[60] rounded-lg bg-stone-900 px-3 py-2 text-xs leading-[1.15rem] text-white shadow-lg"
      style={{ left, top, maxWidth: width }}
      role="tooltip"
    >
      <div className="font-semibold">{first}</div>
      {rest.map((line, index) => (line ? <div key={index}>{line}</div> : <div key={index} className="h-2" />))}
    </div>
  );
}

/** Header pill for a column: people who worked that day in B2W (week = busiest day). */
export function ColumnHeadcount({ column }: { column: Column }) {
  const counts = workedHeadcount();
  const count = busiestDay(counts, column.from, column.to, addDays);
  const title = column.day
    ? `${formatMedium(column.from)}\n${count} ${count === 1 ? "person" : "people"} working`
    : `Week of ${formatMedium(column.labelFrom ?? column.from)}\nBusiest day: ${count} ${count === 1 ? "person" : "people"} working`;
  return <HeadcountPill count={count} title={title} />;
}
