"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";
import { addDays, formatMedium } from "@/lib/dates";
import { ROLE_GROUPS, roleRank, type PersonSiteHistory } from "@/lib/crew-planning-history";
import { siteOnDay } from "@/lib/crew-site-days";
import type { CrewPerson } from "@/lib/crew-schedule";
import {
  crewForRange,
  planningColour,
  projectPeakCrew,
  type PlanningCrewMember,
  type PlanningProject,
} from "@/lib/crew-workforce-planning";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** One column: a whole Monday week, or one day of the week that is opened up. */
export type Column = { key: string; from: string; to: string; day: boolean };

/** Weeks across, with the opened week (if any) replaced by its 7 days. */
export function buildColumns(weeks: string[], openWeek: string | null): Column[] {
  const out: Column[] = [];
  for (const week of weeks) {
    if (week === openWeek) {
      for (let i = 0; i < 7; i += 1) {
        const iso = addDays(week, i);
        out.push({ key: iso, from: iso, to: iso, day: true });
      }
    } else {
      out.push({ key: week, from: week, to: addDays(week, 6), day: false });
    }
  }
  return out;
}

/** People a job needs in this column (a week, or one day). */
export function crewForColumn(project: PlanningProject, column: Column): number {
  return crewForRange(project, column.from, column.to);
}

/** Grid column sizes: weeks share the width, opened days get a bit more room. */
export function columnTracks(columns: Column[]): string {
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
    >
      {span.label}
      {open ? " · weeks" : ""}
    </button>
  );
}

const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Week number or day box at the top of the chart. Roomier labels when a month is open. */
export function ColumnHeadLabel({ column, zoomed }: { column: Column; zoomed: boolean }) {
  const date = new Date(`${column.from}T12:00:00`);
  const dayIndex = (date.getDay() + 6) % 7;
  const dayNum = Number(column.from.slice(8, 10));
  if (column.day) {
    const weekend = dayIndex >= 5;
    return (
      <span className={cn("block leading-tight", weekend && "text-muted-foreground")}>
        <span className="block text-[0.6rem] font-medium uppercase">{zoomed ? WEEKDAY_SHORT[dayIndex] : WEEKDAY_LETTERS[dayIndex]}</span>
        <span className={cn("block", zoomed && "text-sm")}>{dayNum}</span>
      </span>
    );
  }
  if (!zoomed) return <>{dayNum}</>;
  const end = addDays(column.from, 6);
  const endMonth = MONTH_SHORT[Number(end.slice(5, 7)) - 1];
  const startMonth = MONTH_SHORT[Number(column.from.slice(5, 7)) - 1];
  return (
    <span className="block leading-tight">
      <span className="block text-sm font-semibold text-foreground">
        {dayNum} {startMonth !== endMonth ? startMonth : ""}
      </span>
      <span className="block text-[0.6rem]">to {Number(end.slice(8, 10))} {endMonth}</span>
    </span>
  );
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
}: {
  weeks: string[];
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

  const columns = useMemo(() => buildColumns(weeks, openWeek), [weeks, openWeek]);

  const monthSpans = useMemo(() => {
    const spans: { label: string; key: string; start: number; length: number }[] = [];
    columns.forEach((column, index) => {
      const label = MONTHS[Number(column.from.slice(5, 7)) - 1];
      const last = spans[spans.length - 1];
      if (last && last.label === label) last.length += 1;
      else spans.push({ label, key: column.from.slice(0, 7), start: index, length: 1 });
    });
    return spans;
  }, [columns]);
  const monthStarts = useMemo(() => new Set(monthSpans.map((span) => span.start)), [monthSpans]);

  const live = useMemo(() => projects.filter((row) => row.status !== "Lost"), [projects]);

  const roster = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people
      .filter((person) => person.active !== false && !person.provisional)
      .map((person) => ({ person, role: history.get(person.id)?.role || person.role || "" }))
      .filter(({ person, role }) => !q || person.name.toLowerCase().includes(q) || role.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          roleRank(a.role) - roleRank(b.role) ||
          (history.get(b.person.id)?.total ?? 0) - (history.get(a.person.id)?.total ?? 0) ||
          a.person.name.localeCompare(b.person.name),
      );
  }, [people, history, query]);

  const groups = useMemo(() => {
    const out: { label: string; rows: typeof roster }[] = [];
    for (const row of roster) {
      const label = `${ROLE_GROUPS[roleRank(row.role)]}s`;
      const last = out[out.length - 1];
      if (last && last.label === label) last.rows.push(row);
      else out.push({ label, rows: [row] });
    }
    return out;
  }, [roster]);

  const gridStyle: CSSProperties = {
    gridTemplateColumns: `var(--overlook-name) ${columnTracks(columns)}`,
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
        <span>
          Top bar = planned job (draft). Grey line = where the Calendar already has them. Click a box to place or
          move someone. Tap a month for its weeks, then a week for its days.
        </span>
      </div>

      <div className="w-full min-w-0 overflow-x-auto">
        <div className="relative min-w-[48rem]">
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

          {/* Month row */}
          <div className="relative grid" style={gridStyle}>
            <div className="pb-0.5 text-[0.65rem] font-medium text-muted-foreground">
              {openMonth ? (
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
              {openWeek ? (
                <button type="button" onClick={() => setOpenWeek(null)} className="normal-case hover:underline">
                  Close week of {formatMedium(openWeek)}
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
                  onClick={() => setOpenWeek(column.day ? null : week)}
                  className={cn(
                    "relative pb-1.5 pl-1 text-left text-[0.65rem] tabular-nums hover:bg-muted hover:text-foreground",
                    column.day ? "font-semibold text-foreground" : "text-muted-foreground",
                  )}
                  title={column.day ? `${formatMedium(column.from)} (click to close)` : `Week of ${formatMedium(column.from)}: click to see days`}
                >
                  <ColumnHeadLabel column={column} zoomed={Boolean(openMonth)} />
                  <span className="absolute bottom-0 left-0 h-2 w-px bg-stone-500" aria-hidden />
                </button>
              );
            })}
          </div>

          {groups.map((group) => (
            <Fragment key={group.label}>
              <div className="relative grid pt-3 pb-1" style={gridStyle}>
                <div className="text-[0.7rem] font-semibold tracking-wider text-muted-foreground uppercase">
                  {group.label}
                </div>
              </div>
              {group.rows.map(({ person, role }) => (
                <PersonRow
                  key={person.id}
                  person={person}
                  role={role}
                  columns={columns}
                  projects={live}
                  gridStyle={gridStyle}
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
  onCell,
}: {
  person: CrewPerson;
  role: string;
  columns: Column[];
  projects: PlanningProject[];
  gridStyle: CSSProperties;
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
    <div className="relative grid h-9 items-stretch" style={gridStyle}>
      <div className="flex min-w-0 items-baseline gap-1.5 self-center pr-3" title={`${person.name} · ${role}`}>
        <span className={cn("max-w-[9rem] shrink-0 truncate text-xs", clashes.size ? "font-semibold text-rose-700" : "")}>
          {person.name}
        </span>
        <span className="min-w-0 truncate text-[0.65rem] text-muted-foreground">{role}</span>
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
