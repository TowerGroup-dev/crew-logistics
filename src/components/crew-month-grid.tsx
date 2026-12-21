"use client";

import {
  memo,
  startTransition,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  CalendarClock,
  CalendarPlus,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronRight,
  Eraser,
  Eye,
  EyeOff,
  MapPin,
  MousePointerClick,
  Pencil,
  PlaneLanding,
  PlaneTakeoff,
  Plus,
  StickyNote,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { CalendarInteractionMode } from "@/lib/crew-schedule-view";
import {
  CREW_CATEGORY_ORDER,
  CREW_ROLE_ORDER,
  crewCategoryFor,
  crewCategoryLabel,
  isCampSite,
  isOffRotation,
  normalizeRole,
  exclusiveOutForStint,
  isTentativeArrivalDay,
  tentativeArrivalFrom,
  tentativeArrivalThrough,
  roleLabel,
  roleSectionTitle,
  scheduleYearLastDay,
  scheduleYearOutExclusive,
  siteLabel,
  statusOnDate,
  type CrewCategory,
  type CrewPerson,
} from "@/lib/crew-schedule";
import { CrewRoleHeader } from "@/components/crew-role-header";
import { type PlaceRotationInput } from "@/components/crew-place-dialog";
import { emptyCrewOps, opsFor, type CrewOpsBook, type CrewPersonOps } from "@/lib/crew-ops";
import { BOOK_BEFORE_ARRIVAL_DAYS } from "@/lib/crew-rotations";
import {
  CALENDAR_SPILL_DAYS,
  MAX_ROTATION_DAYS,
  MAX_STAY_NOTE_CHARS,
  PLANNED_ARRIVAL_LEAD_DAYS,
  STANDARD_ROTATION_DAYS,
  dateNotesFor,
  dateNotesOn,
  employmentStatusFor,
  employmentStatusLabel,
  findRotationPlanAt,
  getStayNote,
  type CrewRosterBook,
  type DateNote,
  type RosterRotationPlan,
} from "@/lib/crew-roster";
import {
  DEFAULT_SITES,
  normalizeCampCode,
  siteColour,
  sortSitesForDisplay,
  worksiteFromMark,
  type CrewSite,
} from "@/lib/crew-sites";
import {
  DEFAULT_TRAVEL_HUBS,
  formatJourneyNames,
  formatJourneyPath,
  hubFromMark,
  transitCellMark,
  travelHubLabel,
  travelHubName,
  type CrewTravelHubsBook,
  type TravelHub,
} from "@/lib/crew-travel-hubs";
import { arrivalWindowFromStayDay, returnWindowFromStayDay } from "@/lib/crew-month-gestures";
import { flightPlaceOnDay } from "@/lib/crew-routes";
import type { FlightBook } from "@/lib/crew-flights";
import {
  captionFromSheetRoute,
  journeyDayCaption,
  journeyDayDestination,
  journeyDayLeaveCaption,
  segmentsForPersonDay,
} from "@/lib/crew-journey-legs";
import { stayNoteBarLayout } from "@/lib/crew-stay-notes";
import { CrewConfirmDialog } from "@/components/crew-confirm-dialog";
import {
  CrewJourneyPlanner,
  type JourneyPlannerApply,
} from "@/components/crew-journey-planner";
import {
  CrewMultiSchedule,
  type MultiScheduleRow,
} from "@/components/crew-multi-schedule";
import { journeyDateSpan } from "@/lib/crew-journey-plan";
import { bookingCoveringDay } from "@/lib/crew-flights";
import {
  stopoverDatesFor,
  stopoverOnDay,
  travelPlanForStay,
  type CrewStopoverBook,
} from "@/lib/crew-stopovers";
import {
  addDays,
  dayCountLabel,
  daysBetween,
  formatDate,
  formatMedium,
  formatWeekdayNarrow,
  toISODate,
} from "@/lib/dates";
import { cn } from "@/lib/cn";
import { roleOnDay, siteOnDay, travelSegmentOnDay } from "@/lib/crew-site-days";
import { CrewUndoButton } from "@/components/crew-undo-provider";
import { useIsPhone } from "@/lib/use-phone";

type StaySelection = {
  personId: string;
  /** App plan id when the stay was painted in-app; empty for sheet-imported stays. */
  planId: string;
  from: string;
  out: string;
  note: string;
};

/** Legend paint brush, click a camp site on top, then drag In→Out on the grid. */
type PaintBrush =
  | { kind: "site"; code: string }
  | { kind: "travel" }
  | { kind: "return" }
  | { kind: "arrival" };

type CellMenu = {
  personId: string;
  iso: string;
  x: number;
  y: number;
  hasSite: boolean;
  plan: RosterRotationPlan | null;
  noteOpen: boolean;
};

/** Excel-style Hide / Unhide for people rows (right-click name or role). */
type RowMenu =
  | {
      kind: "person";
      personId: string;
      personName: string;
      sectionRole: string;
      x: number;
      y: number;
    }
  | {
      kind: "role";
      role: string;
      x: number;
      y: number;
      canHide: boolean;
      canUnhide: boolean;
      personIds: string[];
      hiddenPeople: { id: string; name: string }[];
    };

/** Map any sheet/app site mark onto the four camp colours (IQA / POND / ALRT / KUG). */
function siteTone(site: string, sites: CrewSite[]) {
  const camp =
    normalizeCampCode(site) ||
    worksiteFromMark(site) ||
    (["IQA", "POND", "ALRT", "KUG"] as const).find(
      (code) => site.toUpperCase() === code || site.toUpperCase().includes(code),
    );
  const code = camp && ["IQA", "POND", "ALRT", "KUG"].includes(camp) ? camp : null;
  if (code) {
    const hit = sites.find((row) => row.code === code) || DEFAULT_SITES.find((row) => row.code === code);
    if (hit) return siteColour(hit).solid;
  }
  const key = site.toUpperCase();
  const hit = sites.find((row) => key === row.code || key.includes(row.code));
  if (hit) return siteColour(hit).solid;
  const fallback = sites.find((row) => row.camp) || DEFAULT_SITES[0];
  if (fallback && (isCampSite(site) || !hit)) return siteColour(fallback).solid;
  return siteColour(site).solid;
}

/** Yellow return paint stays until leave tickets are confirmed, then back to site colour. */
function showReturnWindow(ops: CrewPersonOps, iso: string) {
  if (ops.returnFlight === "confirmed") return false;
  return inBookWindow(iso, ops.returnBookFrom, ops.returnBookTo);
}

function flightOnDay(
  person: CrewPerson,
  iso: string,
  flightBook?: FlightBook,
): "in" | "out" | null {
  for (const flight of person.flights || []) {
    if (flight.arriveIqa === iso) return "in";
    if (flight.departIqa === iso) return "out";
  }
  if (!flightBook) return null;
  for (const booking of flightBook.bookings) {
    if (booking.personId !== person.id || booking.status === "cancelled") continue;
    for (const segment of booking.segments) {
      if (booking.direction === "outbound" && segment.arriveDate === iso) return "in";
      if (booking.direction === "return" && segment.departDate === iso) return "out";
      if (booking.direction === "outbound" && segment.departDate === iso) return "in";
      if (booking.direction === "return" && segment.arriveDate === iso) return "out";
    }
  }
  return null;
}

/** Travel hub on a day from painted cells, sheet marks, or flight segments. */
function hubOnDay(
  person: CrewPerson,
  iso: string,
  stopoverBook?: CrewStopoverBook,
  flightBook?: FlightBook,
  hubs: TravelHub[] = DEFAULT_TRAVEL_HUBS,
) {
  const painted = stopoverOnDay(stopoverBook || {}, person.id, iso);
  if (painted) return painted;
  // Travel legs typed on the sheet inside a stay (YK, YOW, …). Skip generic TRV / prose.
  const sheetLeg = travelSegmentOnDay(person, iso);
  if (sheetLeg?.label) {
    const hub = hubFromMark(sheetLeg.label, hubs);
    if (hub) return hub;
    const code = sheetLeg.label.replace(/^via\s+/i, "").trim().toUpperCase();
    if (/^[A-Z0-9]{2,8}$/.test(code) && code !== "TRV" && code !== "TRAVEL") return code;
  }
  for (const event of person.events || []) {
    if (event.date === iso) {
      const hub = hubFromMark(event.mark, hubs);
      if (hub) return hub;
    }
  }
  if (!flightBook) return null;
  // Booked trip: every day from first take-off to final landing, including nights at a stopover.
  for (const booking of flightBook.bookings) {
    if (booking.personId !== person.id || booking.status === "cancelled") continue;
    const place = flightPlaceOnDay(booking.segments, iso);
    if (place) return hubFromMark(place, hubs) || place.toUpperCase();
  }
  return null;
}

/** Airport / hub codes for a booking direction. */
function journeyCodesForPerson(
  flightBook: FlightBook | undefined,
  personId: string,
  direction?: "outbound" | "return",
) {
  if (!flightBook) return [] as string[];
  const booking = flightBook.bookings.find(
    (row) =>
      row.personId === personId &&
      row.status !== "cancelled" &&
      (!direction || row.direction === direction),
  );
  if (!booking?.segments.length) return [];
  const airports: string[] = [];
  for (const segment of booking.segments) {
    if (segment.fromAirport) airports.push(segment.fromAirport);
    if (segment.toAirport) airports.push(segment.toAirport);
  }
  return airports;
}

function journeyForPerson(flightBook: FlightBook | undefined, personId: string, direction?: "outbound" | "return") {
  return formatJourneyPath(journeyCodesForPerson(flightBook, personId, direction));
}

/**
 * Quiet booking path under the name (airport codes only).
 * Place names live on the transit day boxes, not here.
 */
function dynamicJourneyLine(
  person: CrewPerson,
  _stopoverBook: CrewStopoverBook | undefined,
  flightBook: FlightBook | undefined,
  _year: number,
) {
  // Place names live on the day boxes. Only show a booked flight path under the name.
  return journeyForPerson(flightBook, person.id, "outbound");
}

/** Hover / tooltip: turn a code path into place names with arrows. */
/** Short code in a travel box (YK, YEG, IQA ...); the full route is on hover. */
function travelBoxCode(hub: string) {
  const code = hub.replace(/^via\s+/i, "").trim().toUpperCase();
  if (code === "KU") return "KUG";
  if (code === "IQ") return "IQA";
  if (code === "PD" || code === "PND") return "POND";
  return code.length > 5 ? code.slice(0, 5) : code;
}

function journeyDisplayNames(path: string, hubs: TravelHub[]) {
  if (!path || path.startsWith("No travel yet.")) return path;
  const codes = path
    .split(/\s*→\s*/)
    .map((part) => part.replace(/^[→\s]+|[→\s]+$/g, "").trim())
    .filter(Boolean);
  if (!codes.length) return path;
  return formatJourneyNames(codes, hubs);
}

function inBookWindow(iso: string, from: string | null, to: string | null) {
  if (!from && !to) return false;
  const start = from || to!;
  const end = to || from!;
  return iso >= start && iso <= end;
}

function orderedRange(a: string, b: string) {
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

/** Cap length only  -  stays may cross Dec 31 into the next year (e.g. Nov → March). */
function clampPlaceRange(from: string, to: string) {
  const range = orderedRange(from, to);
  const maxTo = addDays(range.from, MAX_ROTATION_DAYS - 1);
  return { from: range.from, to: range.to > maxTo ? maxTo : range.to };
}

function overlapMessage(person: CrewPerson, from: string, to: string) {
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const site = siteOnDay(person, d);
    if (site) {
      return `Overlaps existing stay (${siteLabel(site)} on ${formatMedium(d)}). Pick empty days.`;
    }
  }
  return null;
}

/** Last inclusive camp day of a stay (typed OUT, or season end for open stays). */
function stayLastInclusiveDay(
  stint: { from?: string; out?: string | null },
  scheduleYear?: number,
) {
  return addDays(exclusiveOutForStint(stint, scheduleYear), -1);
}

type DragMode = "place" | "clear" | "open" | "extend" | "moveIn" | "return" | "arrival";

function stintCovering(person: CrewPerson, iso: string) {
  for (const stint of person.stints || []) {
    // Open (null OUT) stays end at the crew season  -  they must not run forever.
    const out = exclusiveOutForStint(stint);
    if (stint.from <= iso && iso < out) return stint;
  }
  return null;
}

/** Last inclusive camp day of a stay (the Departure box)  -  allowed for leave travel. */
function isInclusiveOutDay(person: CrewPerson, iso: string) {
  if (!siteOnDay(person, iso)) return false;
  const stint = stintCovering(person, iso);
  if (!stint) return false;
  // Open (null OUT) stays still have a last day  -  season end  -  so leave travel can paint.
  return iso === stayLastInclusiveDay(stint);
}

/** Stay whose planned-arrival hatch covers this day (may be before Arrival). */
function stintWithArrivalWindow(person: CrewPerson, iso: string) {
  for (const stint of person.stints || []) {
    if (!(stint.tentative || stint.unsure)) continue;
    if (isTentativeArrivalDay(stint, iso)) return stint;
  }
  return null;
}

/**
 * Stay to attach a planned-arrival gesture to: covering stay, existing hatch,
 * or the next Arrival within the lead window (so you can paint Sep 29 for an Oct 1 stay).
 */
function stayForArrivalGesture(person: CrewPerson, iso: string) {
  const covering = stintCovering(person, iso);
  if (covering) return covering;
  const hatched = stintWithArrivalWindow(person, iso);
  if (hatched) return hatched;
  const leadEnd = addDays(iso, PLANNED_ARRIVAL_LEAD_DAYS);
  return (
    (person.stints || [])
      .filter((stint) => stint.from > iso && stint.from <= leadEnd)
      .sort((a, b) => a.from.localeCompare(b.from))[0] || null
  );
}

/**
 * Stay for the cell menu: covering / arrival hatch, else the stay that just ended
 * (leave-travel days after Departure), else the next Arrival within the lead window.
 */
function stayForCellMenu(person: CrewPerson, iso: string) {
  const covering = stintCovering(person, iso);
  if (covering) return covering;
  const hatched = stintWithArrivalWindow(person, iso);
  if (hatched) return hatched;
  // Empty days right after Departure → attach leave actions to that stay
  // (prefer over a later Arrival so "go home" still works in the gap).
  for (let back = 0; back <= 14; back++) {
    const d = addDays(iso, -back);
    const stint = stintCovering(person, d);
    if (!stint) continue;
    const last = stayLastInclusiveDay(stint);
    if (iso > last) return stint;
  }
  return stayForArrivalGesture(person, iso);
}

function clampArrivalWindow(stint: { from: string; out?: string | null }, from: string, to: string) {
  const range = orderedRange(from, to);
  const last = addDays(exclusiveOutForStint(stint), -1);
  const earliest = addDays(stint.from, -PLANNED_ARRIVAL_LEAD_DAYS);
  let start = range.from < earliest ? earliest : range.from;
  let end = range.to > last ? last : range.to;
  if (start > last) start = last;
  if (end < start) end = start;
  return { start, through: end };
}

function placementHasBookedFlights(ops: CrewPersonOps) {
  return (
    ops.outboundFlight === "booked" ||
    ops.outboundFlight === "confirmed" ||
    ops.returnFlight === "booked" ||
    ops.returnFlight === "confirmed"
  );
}

type MonthRowActions = {
  click: (personId: string, iso: string) => void;
  pointerDown: (event: React.PointerEvent, personId: string, iso: string, hasSite: boolean) => void;
  contextMenu: (event: React.MouseEvent, personId: string, iso: string) => void;
  pointerEnter: (
    event: React.PointerEvent,
    personId: string,
    iso: string,
    hasMark: boolean,
    hover: { heading: string; plan: string } | null,
  ) => void;
  pointerMove: (event: React.PointerEvent, personId: string, iso: string, hasMark: boolean) => void;
  pointerLeave: (personId: string, iso: string) => void;
};

type DayMeta = {
  iso: string;
  d: number;
  monthIndex: number;
  weekend: boolean;
  monthStartDay: boolean;
  isToday: boolean;
  weekday: string;
};

/**
 * One person's row of day boxes for the whole year. Memoised: it only redraws when
 * this person's data or the drag on this row changes.
 * Scrolling, hovering and edits to other people never touch it.
 */
const MonthRow = memo(function MonthRow({
  person,
  opsEntry,
  draft,
  stopoverBook,
  flightBook,
  roster,
  travelHubs,
  siteList,
  paintBrush,
  canEdit,
  year,
  dayMeta,
  gridColumns,
  daysTrackWidth,
  dayColRem,
  padStartRem = 0,
  padEndRem = 0,
  actions,
}: {
  person: CrewPerson;
  opsEntry: CrewPersonOps | undefined;
  draft: { personId: string; start: string; end: string; mode: DragMode; stayFrom?: string } | null;
  stopoverBook: CrewStopoverBook | undefined;
  flightBook: FlightBook | undefined;
  roster: CrewRosterBook | undefined;
  travelHubs: TravelHub[];
  siteList: CrewSite[];
  paintBrush: PaintBrush;
  canEdit: boolean;
  year: number;
  dayMeta: DayMeta[];
  gridColumns: string;
  daysTrackWidth: string;
  dayColRem: number;
  /** Left/right spacer tracks for virtualized windows  -  must render empty cells or days shift under the header. */
  padStartRem?: number;
  padEndRem?: number;
  actions: MonthRowActions;
}) {
  const siteAt = dayMeta.map((day) => siteOnDay(person, day.iso));
  const hubAt = dayMeta.map((day) => hubOnDay(person, day.iso, stopoverBook, flightBook, travelHubs));
  const ops = opsEntry ?? emptyCrewOps(person.id);
  const draftRange =
    draft?.personId === person.id ? orderedRange(draft.start, draft.end) : null;
  const draftMode = draft?.personId === person.id ? draft.mode : null;
  const journeyLine = dynamicJourneyLine(person, stopoverBook, flightBook, year);
  // Stay notes are written once across the whole stay (not squeezed into one box).
  const yearStart = dayMeta[0]?.iso || `${year}-01-01`;
  const stayNotes = (person.stints || []).flatMap((stint) => {
    const out = exclusiveOutForStint(stint, year);
    const plan = roster ? findRotationPlanAt(roster, person.id, stint.from) : null;
    const note =
      getStayNote(roster, person.id, stint.from, out) ||
      (plan && plan.from === stint.from ? plan.note || "" : "");
    const bar = stayNoteBarLayout({
      yearStart,
      dayCount: dayMeta.length,
      stayFrom: stint.from,
      stayOutExclusive: out,
      note: note || "",
    });
    return bar ? [bar] : [];
  });
  // Notes on dates the coordinator picked: a thin amber line over those days, text at its start.
  const dateNoteBars = dateNotesFor(roster, person.id).flatMap((row) => {
    const start = Math.max(0, daysBetween(yearStart, row.from));
    const end = Math.min(dayMeta.length, daysBetween(yearStart, row.to) + 1);
    return end > start ? [{ ...row, start, span: end - start }] : [];
  });
  return (
    <div
      className="crew-day-row relative grid h-11"
      style={{
        gridTemplateColumns: gridColumns,
        width: daysTrackWidth,
        minWidth: daysTrackWidth,
      }}
    >
      {/* Skipped (not mounted) days still get their own grid tracks, so every row, the header and
          the blue month line share one column layout and line up exactly at any zoom. */}
      {padStartRem > 0 ? (
        <div
          aria-hidden
          className="min-w-0"
          style={{ gridColumn: `span ${Math.max(1, Math.round(padStartRem / dayColRem))}` }}
        />
      ) : null}
                            {dayMeta.map((day, dayIndex) => {
        const iso = day.iso;
        const site = siteAt[dayIndex];
        const hubMark = hubAt[dayIndex];
        const coveringStay = stintCovering(person, iso);
        const arrivalStay = stintWithArrivalWindow(person, iso) || coveringStay;
        const daySegments = segmentsForPersonDay(
          flightBook?.bookings || [],
          person.id,
          iso,
          coveringStay?.from || null,
          coveringStay?.out || null,
        );
        const travelDestCamp = journeyDayDestination(daySegments, iso);
        // Leave day of a stay: keep camp colour (IQA blue) even if a leave route is painted.
        const stayLastInclusive =
          coveringStay?.out && coveringStay.out.length >= 10
            ? addDays(coveringStay.out, -1)
            : null;
        const leaveDayCamp =
          !site && stayLastInclusive === iso && coveringStay
            ? worksiteFromMark(coveringStay.site) ||
              coveringStay.sites?.map(worksiteFromMark).find(Boolean) ||
              null
            : null;
        const displaySite = site || leaveDayCamp;
        const hub = !displaySite ? hubMark : null;
        // Travel box colour = that day's camp destination (KUG purple); hub/home stays grey.
        const travelCampColour = !displaySite ? travelDestCamp : null;
        const travelOnStay = Boolean(displaySite && hubMark);
        const prevIso = addDays(iso, -1);
        const nextIso = addDays(iso, 1);
        const prevHubCode =
          !(dayIndex > 0 ? siteAt[dayIndex - 1] : siteOnDay(person, prevIso))
            ? (dayIndex > 0 ? hubAt[dayIndex - 1] : hubOnDay(person, prevIso, stopoverBook, flightBook, travelHubs))
            : null;
        const nextHubCode =
          !(dayIndex < siteAt.length - 1 ? siteAt[dayIndex + 1] : siteOnDay(person, nextIso))
            ? (dayIndex < hubAt.length - 1 ? hubAt[dayIndex + 1] : hubOnDay(person, nextIso, stopoverBook, flightBook, travelHubs))
            : null;
        const prevHub = Boolean(prevHubCode);
        const nextHub = Boolean(nextHubCode);
        const nextSite = Boolean((dayIndex < siteAt.length - 1 ? siteAt[dayIndex + 1] : siteOnDay(person, nextIso)));
        const hubTransition =
          Boolean(hub && prevHubCode && prevHubCode !== hub);
        const assignmentRole = roleOnDay(person, iso);
        const flight = flightOnDay(person, iso, flightBook);
        const journey =
          hub || flight
            ? journeyForPerson(flightBook, person.id, flight === "out" ? "return" : "outbound")
            : "";
        const weekend = day.weekend;
        const monthIndex = day.monthIndex;
        const monthStartDay = day.monthStartDay;
        const dayPlan = displaySite ? (roster ? findRotationPlanAt(roster, person.id, iso) : null) : null;
        const covering = displaySite ? coveringStay : null;
        // One IN (first day of stay) and one OUT (last day), never mid-stay doubles.
        // A stay can end on a travel day (e.g. IQA, then YOW on the way home): OUT goes on that last box.
        const stayForOut = covering || (hub ? coveringStay : null);
        // Open stays (null OUT) still get an OUT marker on the season last day.
        const stayLastDay = stayForOut
          ? addDays(exclusiveOutForStint(stayForOut, year), -1)
          : null;
        const stayIsPrelim = Boolean(
          arrivalStay && (arrivalStay.tentative || arrivalStay.unsure),
        );
        const isPrelimDay = Boolean(
          arrivalStay && isTentativeArrivalDay(arrivalStay, iso),
        );
        const prelimSite =
          isPrelimDay && arrivalStay
            ? worksiteFromMark(arrivalStay.site) || arrivalStay.site || null
            : null;
        // Arrival: true stay start, or mid-stay camp hop (KUG → YK → IQA).
        // Do not treat "null site yesterday → camp today" as IN when yesterday was
        // outside the stay, or when today is the OUT day (that caused IN IN / IN+→YOW).
        const prevSite = dayIndex > 0 ? siteAt[dayIndex - 1] : siteOnDay(person, prevIso);
        const stayOutExclusive = covering ? exclusiveOutForStint(covering, year) : null;
        const prevInSameStay = Boolean(
          covering &&
            stayOutExclusive &&
            covering.from <= prevIso &&
            prevIso < stayOutExclusive,
        );
        const isFirstDay = Boolean(covering && iso === covering.from);
        const isLastDay = Boolean(stayLastDay && iso === stayLastDay);
        const midStayCampArrival = Boolean(
          covering &&
            site &&
            !isFirstDay &&
            !isLastDay &&
            prevInSameStay &&
            prevSite !== site,
        );
        // No Arrival label while planned-arrival hatch is on  -  Confirm paints the one Arrival.
        const stintStart = Boolean(
          covering && !stayIsPrelim && site && (isFirstDay || midStayCampArrival),
        );
        const stintEnd = isLastDay;
        // No day counts in the boxes (asked to keep the calendar clean); progress shows in the side panel.
        const dayCount = "";
        const inDraft =
          Boolean(draftRange && iso >= draftRange.from && iso <= draftRange.to);
        // Yellow only on stay days; white (away) days stay white.
        const returnWindow = Boolean(displaySite) && showReturnWindow(ops, iso);
        const placePreview = inDraft && draftMode === "place";
        const returnPreview = inDraft && draftMode === "return";
        const arrivalPreview = inDraft && draftMode === "arrival";
        // Same fill as yesterday → hide the day rule so stays / windows read as one block.
        const prevDisplaySite =
          dayIndex > 0
            ? siteAt[dayIndex - 1] ||
              (() => {
                const prevCover = stintCovering(person, prevIso);
                const prevLast =
                  prevCover?.out && prevCover.out.length >= 10 ? addDays(prevCover.out, -1) : null;
                return prevLast === prevIso && prevCover
                  ? worksiteFromMark(prevCover.site) ||
                      prevCover.sites?.map(worksiteFromMark).find(Boolean) ||
                      null
                  : null;
              })()
            : null;
        const prevReturnWindow =
          Boolean(prevDisplaySite) && showReturnWindow(ops, prevIso);
        const prevArrivalStay = stintWithArrivalWindow(person, prevIso) || stintCovering(person, prevIso);
        const prevPrelimDay = Boolean(
          prevArrivalStay && isTentativeArrivalDay(prevArrivalStay, prevIso),
        );
        const prevInDraft =
          Boolean(draftRange && prevIso >= draftRange.from && prevIso <= draftRange.to);
        const continuousShade =
          (returnWindow && prevReturnWindow) ||
          (isPrelimDay && prevPrelimDay && !displaySite && !prevDisplaySite) ||
          (Boolean(displaySite) &&
            displaySite === prevDisplaySite &&
            !returnWindow &&
            !prevReturnWindow) ||
          (inDraft &&
            prevInDraft &&
            (draftMode === "return" || draftMode === "arrival" || draftMode === "place"));
        const arrivalPreviewStay =
          arrivalPreview && draft
            ? (draft.stayFrom
                ? (person.stints || []).find((row) => row.from === draft.stayFrom) || null
                : null) || stayForArrivalGesture(person, draftRange?.from || iso)
            : null;
        const arrivalPreviewSite = arrivalPreviewStay
          ? worksiteFromMark(arrivalPreviewStay.site) || arrivalPreviewStay.site || null
          : null;
        const stayDrag = draftMode === "extend" || draftMode === "moveIn";
        const extendPreview = inDraft && stayDrag;
        // Days this drag takes off the stay: faded until you let go.
        const trimPreview =
          !inDraft &&
          stayDrag &&
          Boolean(displaySite) &&
          Boolean(covering && draft?.stayFrom && covering.from === draft.stayFrom);
        const paintPreview = placePreview || extendPreview;
        const stayFrom = covering?.from || coveringStay?.from || dayPlan?.from || "";
        const stayOut = covering?.out || coveringStay?.out || dayPlan?.out || "";
        const stayNote =
          (stayFrom && stayOut
            ? getStayNote(roster, person.id, stayFrom, stayOut)
            : "") ||
          dayPlan?.note ||
          "";
        const stayTravel =
          coveringStay && stopoverBook
            ? travelPlanForStay(
                stopoverBook,
                person.id,
                coveringStay.from,
                coveringStay.out,
                site || travelCampColour,
              )
            : "";
        const bookedTravel = journey || journeyForPerson(flightBook, person.id, "return");
        const sheetLeg = travelSegmentOnDay(person, iso);
        const sheetRoute = sheetLeg?.route || "";
        const sheetPiece = (coveringStay?.segments || []).find(
          (piece) => piece.from <= iso && iso < piece.out,
        );
        const captionSite = displaySite || site || travelCampColour;
        const arriveLeg =
          journeyDayCaption(daySegments, iso, { siteOnIso: captionSite }) ||
          (sheetRoute
            ? captionFromSheetRoute(sheetRoute, iso, {
                siteOnIso: captionSite,
                departDate: sheetPiece?.from,
                arriveDate: sheetPiece ? addDays(sheetPiece.out, -1) : undefined,
              })
            : "");
        const leaveLeg = journeyDayLeaveCaption(daySegments, iso, {
          siteOnIso: site || captionSite,
        });
        const isTravelBox = Boolean((hub || flight) && !displaySite);
        const bookingOnDay = flightBook ? bookingCoveringDay(flightBook, person.id, iso) : null;
        const goingHome =
          stintEnd ||
          Boolean(leaveDayCamp) ||
          (isTravelBox && bookingOnDay?.direction === "return");
        const comingIn =
          stintStart || (isTravelBox && !goingHome && Boolean(arriveLeg || travelCampColour));
        // Leave: camp colour already says IQA  -  corner arrow only, e.g. "→ YOW".
        const leaveDestRaw =
          leaveLeg.replace(/^→\s*/, "").trim() ||
          (hubMark || hub ? travelBoxCode(String(hubMark || hub)) : "");
        const leaveOrigin = displaySite ? travelBoxCode(displaySite) : "";
        let leaveDest =
          leaveOrigin && leaveDestRaw.startsWith(`${leaveOrigin} →`)
            ? leaveDestRaw.slice(leaveOrigin.length + 3).trim()
            : leaveDestRaw;
        if (leaveOrigin && leaveDest === leaveOrigin) leaveDest = "";
        const leaveCaption =
          !paintPreview && !returnWindow && goingHome && leaveDest
            ? leaveDest.startsWith("→")
              ? leaveDest
              : `→ ${leaveDest}`
            : "";
        // Arrive: camp colour = destination; corner shows where from (or stops).
        const arriveCaption =
          !paintPreview && !returnWindow && comingIn
            ? arriveLeg || (hub && !displaySite && !goingHome ? `→ ${travelBoxCode(hub)}` : "")
            : "";
        const travelDisplay = journeyDisplayNames(
          sheetRoute ||
            bookedTravel ||
            stayTravel ||
            journeyLine ||
            leaveCaption ||
            arriveCaption ||
            "",
          travelHubs,
        );
        const onSiteHover =
          displaySite && !isTravelBox
            ? {
                heading: "On site",
                plan: [
                  siteLabel(displaySite),
                  formatMedium(iso),
                  isPrelimDay ? "Planned arrival" : stintStart ? "Arrival" : "",
                  stintEnd ? "Departure" : "",
                  arriveCaption ? `Arrive ${arriveCaption}` : "",
                  leaveCaption ? `Leave ${leaveCaption}` : "",
                  stayNote,
                ]
                  .filter(Boolean)
                  .join(" · "),
              }
            : null;
        const travelHoverInfo =
          isTravelBox || flight
            ? {
                heading: "Travel",
                plan:
                  travelDisplay ||
                  leaveCaption ||
                  arriveCaption ||
                  (hub ? travelHubName(hub, travelHubs) : formatMedium(iso)),
              }
            : null;
        const cellHover = onSiteHover || travelHoverInfo;

        return (
          <div
            key={`${person.id}-${iso}`}
            role="button"
            data-iso={iso}
            data-person-id={person.id}
            tabIndex={0}
            // No native title  -  the floating hover card is the only tip (browser tooltips stacked on top).
            onClick={() => actions.click(person.id, iso)}
            onPointerDown={(event) => actions.pointerDown(event, person.id, iso, Boolean(site))}
            onContextMenu={(event) => actions.contextMenu(event, person.id, iso)}
            onPointerEnter={(event) =>
              actions.pointerEnter(
                event,
                person.id,
                iso,
                Boolean(displaySite || isTravelBox || flight),
                cellHover,
              )
            }
            onPointerMove={(event) =>
              actions.pointerMove(event, person.id, iso, Boolean(displaySite || isTravelBox || flight))
            }
            onPointerLeave={() => actions.pointerLeave(person.id, iso)}
            className={cn(
              "relative flex h-11 min-w-0 items-center justify-center overflow-hidden border-b border-l border-slate-300 text-[0.625rem] font-bold outline-none focus:outline-none focus-visible:outline-none",
              // Continuous stay / window: hairline so columns still read through the colour.
              // Keep a left edge on the 1st too  -  otherwise day 30/31 looks open before the blue month rule.
              continuousShade && "border-l-black/15",
              monthStartDay && !continuousShade && "border-l-primary/40",
              canEdit ? "cursor-cell select-none touch-none" : "cursor-pointer touch-pan-x touch-pan-y",
              !displaySite &&
                !isTravelBox &&
                !returnWindow &&
                !isPrelimDay &&
                !paintPreview &&
                !arrivalPreview &&
                weekend &&
                "bg-muted/40",
              !displaySite &&
                !isTravelBox &&
                !returnWindow &&
                !isPrelimDay &&
                !paintPreview &&
                !arrivalPreview &&
                !weekend &&
                monthIndex % 2 === 1 &&
                "bg-sky-50/40",
              // Camp stays always use the legend IQA/POND/ALRT/KUG colours.
              displaySite &&
                !returnWindow &&
                !paintPreview &&
                !arrivalPreview &&
                siteTone(displaySite, siteList),
              // Planned arrival before Arrival: soft camp tint so the hatch reads on empty days.
              !displaySite &&
                isPrelimDay &&
                prelimSite &&
                !returnWindow &&
                !paintPreview &&
                !arrivalPreview &&
                cn(siteTone(prelimSite, siteList), "opacity-70"),
              // Travel: destination camp colour when flying to a site; grey for hub/home.
              isTravelBox &&
                !returnWindow &&
                !paintPreview &&
                (travelCampColour
                  ? siteTone(travelCampColour, siteList)
                  : "bg-stone-500 text-white"),
              returnWindow && "bg-[#FFD600] text-stone-900",
              // Planned arrival: dashed hatch  -  Confirm locks Arrival.
              (isPrelimDay || arrivalPreview) &&
                !paintPreview &&
                "bg-[repeating-linear-gradient(-45deg,transparent,transparent_2px,rgba(0,0,0,0.14)_2px,rgba(0,0,0,0.14)_4px)] outline outline-2 outline-dashed outline-offset-[-2px] outline-stone-900/55",
              placePreview &&
                paintBrush.kind === "site" &&
                cn(siteTone(paintBrush.code, siteList), "opacity-80 ring-1 ring-inset ring-stone-900/40"),
              placePreview &&
                paintBrush.kind === "travel" &&
                "bg-stone-500/55 text-white ring-1 ring-inset ring-stone-700/50",
              returnPreview && "bg-[#FFD600]/80 text-stone-900 ring-1 ring-inset ring-amber-700/40",
              arrivalPreview &&
                (arrivalPreviewSite || prelimSite) &&
                cn(siteTone(arrivalPreviewSite || prelimSite!, siteList), "opacity-75"),
              extendPreview && "bg-primary/25 text-foreground ring-1 ring-inset ring-primary/50",
              trimPreview && "opacity-25",
            )}
          >
            {/* Coming in  -  bottom-left corner. Camp colour already shows the destination. */}
            {arriveCaption ? (
              <span
                className="pointer-events-none absolute bottom-0.5 left-0.5 z-[1] max-w-[72%] truncate text-left text-[7px] font-bold leading-none tracking-tight"
                title={arriveCaption}
              >
                {arriveCaption}
              </span>
            ) : null}
            {/* Going home  -  bottom-right corner. Camp colour already shows the origin. */}
            {leaveCaption ? (
              <span
                className="pointer-events-none absolute bottom-0.5 right-0.5 z-[1] max-w-[72%] truncate text-right text-[7px] font-bold leading-none tracking-tight"
                title={leaveCaption}
              >
                {leaveCaption}
              </span>
            ) : null}
            <span className="relative z-[1] max-w-full truncate px-0.5 text-center text-[0.625rem] font-bold leading-tight">
              {paintPreview
                ? (() => {
                    const dayNum = daysBetween(draftRange!.from, iso) + 1;
                    const last = iso === draftRange!.to;
                    if (dayNum === 1) return "IN";
                    if (last) return `OUT ${dayNum}`;
                    return dayNum % 7 === 0 ? String(dayNum) : "";
                  })()
                : stintStart
                  ? "IN"
                  : stintEnd
                    ? "OUT"
                    : dayCount
                      ? dayCount
                      : !arriveCaption && !leaveCaption && hub && !displaySite
                        ? travelBoxCode(hub)
                        : ""}
            </span>
          </div>
        );
      })}

      {stayNotes.map((row) => (
        <div
          key={row.key}
          className="pointer-events-none absolute inset-x-0 inset-y-0 z-[3] flex items-center"
          style={{
            left: `${padStartRem + row.start * dayColRem}rem`,
            width: `${row.span * dayColRem}rem`,
          }}
        >
          {/* Full-stay banner so the note reads across the coloured boxes, not one day. */}
          <span
            title={row.note}
            className="flex h-[1.15rem] w-full items-center overflow-hidden bg-white/90 px-1.5 text-[10px] font-semibold leading-tight text-stone-900"
          >
            <span className="block w-full truncate">{row.note}</span>
          </span>
        </div>
      ))}
      {dateNoteBars.map((row) => (
        <div
          key={row.id}
          className="pointer-events-none absolute top-0 z-[4] h-full"
          style={{
            left: `${padStartRem + row.start * dayColRem}rem`,
            width: `${row.span * dayColRem}rem`,
          }}
        >
          <div className="absolute inset-x-0.5 top-0 h-[3px] rounded-b bg-stone-900/80" />
          <span
            title={`${row.note} · ${formatMedium(row.from)}${row.to !== row.from ? ` to ${formatMedium(row.to)}` : ""}`}
            className="sticky left-1 top-[3px] mt-[3px] inline-block max-w-[calc(100%-0.25rem)] truncate rounded border border-stone-300 bg-white px-1 text-[9px] font-semibold leading-[13px] text-stone-900 shadow-sm"
          >
            {row.note}
          </span>
        </div>
      ))}
    </div>
  );
});

export const CrewMonthGrid = memo(function CrewMonthGrid({
  year,
  today,
  scrollToIso,
  rows,
  opsBook,
  flightBook,
  stopoverBook,
  roster,
  sites = DEFAULT_SITES,
  travelHubs = DEFAULT_TRAVEL_HUBS,
  onTravelHubsChange,
  onOpen,
  onOpenDay,
  onSetBookWindow,
  onToggleStopover,
  onPaintStopovers,
  onApplyJourney,
  onDeleteJourney,
  onAddRotation,
  onExtendStay,
  onMoveStayIn,
  onSetStayTentative,
  onConfirmStayArrival,
  onMoveSite,
  moveOnDay,
  onRemoveRotation,
  onClearStayBooking,
  onClearStay,
  onSetRotationNote,
  onSetStayNote,
  onSetDateNote,
  onHidePerson,
  hiddenPeople,
  onShowPerson,
  onShowAllHidden,
  interactionMode = "view",
  active = true,
  onInteractionModeChange,
  onTryPerson,
  onCommitProvisional,
  onDiscardProvisional,
  onAddUnderRole,
}: {
  /** Selected schedule year; strip runs Jan 1 through early next year so stays can cross New Year. */
  year: number;
  today: string;
  /** Optional day/month to land on when opening Month (e.g. from Year tape). */
  scrollToIso?: string | null;
  /** False while another tab is showing, skip viewport work until Month is visible again. */
  active?: boolean;
  /** displayRole = calendar section this row sits under (may differ from home role). */
  rows: { person: CrewPerson; displayRole?: string }[];
  opsBook: CrewOpsBook;
  flightBook?: FlightBook;
  stopoverBook?: CrewStopoverBook;
  /** Live roster so NAV-07/08 can resolve app-painted plans. */
  roster?: CrewRosterBook;
  sites?: CrewSite[];
  /** Editable travel places (short codes), Settings + right-click Add travel. */
  travelHubs?: TravelHub[];
  onTravelHubsChange?: (book: CrewTravelHubsBook) => void;
  onOpen: (personId: string) => void;
  /** Open the rotation covering this day (click, not drag). */
  onOpenDay?: (personId: string, iso: string) => void;
  onSetBookWindow: (
    personId: string,
    recipe: (current: CrewPersonOps) => CrewPersonOps,
  ) => void;
  /** Paint / clear a travel stopover hub on a day (short code). */
  onToggleStopover?: (personId: string, iso: string, hub: string) => void;
  /** Paint a travel hub across several days (legend Travel brush). */
  onPaintStopovers?: (personId: string, dates: string[], hub: string) => void;
  /** Travel editor: write legs + grey days onto the calendar. */
  onApplyJourney?: (personId: string, plan: JourneyPlannerApply) => void;
  /** Delete a saved journey (grey + flight record); camps stay. */
  onDeleteJourney?: (personId: string, bookingId: string) => void;
  /** Returns the new plan id when known (so Delete can target it immediately). */
  onAddRotation: (personId: string, input: PlaceRotationInput) => string | void;
  /** Extend or shorten a stay's exclusive OUT (sheet + app). */
  onExtendStay?: (personId: string, stintFrom: string, newOut: string) => void;
  /** Drag the first box of a stay: start it earlier or later. */
  onMoveStayIn?: (personId: string, stintFrom: string, newFrom: string) => void;
  /** Mark / clear preliminary arrival (Overview book-by reminder). */
  onSetStayTentative?: (
    personId: string,
    stintFrom: string,
    tentative: boolean | { through: string; start?: string },
  ) => void;
  /**
   * Confirm tentative arrival on this day: lock IN here and shift outbound journey
   * (if any) so travel lands on this day.
   */
  onConfirmStayArrival?: (personId: string, stintFrom: string, confirmedIn: string) => void;
  /** Move to another site from this day, during the stay (null = undo the move starting that day). */
  onMoveSite?: (personId: string, iso: string, toSite: string | null) => void;
  /** The move that starts on this day, if any. */
  moveOnDay?: (personId: string, iso: string) => { fromSite: string; toSite: string } | null;
  /** Open the stay on Travel → Site transfers to book the travel. */
  onBookMove?: (personId: string, iso: string) => void;
  /** Delete an app-painted placement (NAV-07). */
  onRemoveRotation?: (personId: string, planId: string) => void;
  /** One-shot clear: flights + hotels + stopovers for this stay. */
  onClearStayBooking?: (personId: string, stayFrom: string, stayOutExclusive: string | null) => void;
  /** Remove the stay (and its travel) in one step  -  app or sheet. */
  onClearStay?: (
    personId: string,
    stayFrom: string,
    stayOutExclusive: string | null,
    planId?: string | null,
  ) => void;
  /** Update stay note on an app plan (NAV-08). */
  onSetRotationNote?: (personId: string, planId: string, note: string) => void;
  /** Update stay note on sheet or app stays by date range (NAV-08). */
  onSetStayNote?: (personId: string, from: string, out: string, note: string) => void;
  /** Note on dates you pick (add when no id, change when id). Empty text removes it. */
  onSetDateNote?: (input: { id?: string; personId: string; from: string; to: string; note: string }) => void;
  /** Hide this person under the given section role (defaults to home role). */
  onHidePerson?: (personId: string, sectionRole?: string) => void;
  hiddenPeople?: { id: string; name: string; role?: string }[];
  onShowPerson?: (personId: string, sectionRole?: string) => void;
  onShowAllHidden?: () => void;
  /** view = browse/scroll only; edit = drag-place gestures. */
  interactionMode?: CalendarInteractionMode;
  onInteractionModeChange?: (mode: CalendarInteractionMode) => void;
  /** What-if hire: name + role → provisional row on the calendar. */
  onTryPerson?: (input: { name: string; role: string }) => string | void;
  onCommitProvisional?: (personId: string, name?: string) => void;
  onDiscardProvisional?: (personId: string) => void;
  /** Plus on role header, add someone under this section. */
  onAddUnderRole?: (sectionRole: string) => void;
}) {
  const canEdit = interactionMode === "edit";
  // Legend stays the four camps, sheet off-colours still map onto these.
  const siteList = useMemo(
    () =>
      sortSitesForDisplay(
        (sites.length ? sites : DEFAULT_SITES).filter((row) =>
          DEFAULT_SITES.some((camp) => camp.code === row.code),
        ),
      ),
    [sites],
  );
  const [tryOpen, setTryOpen] = useState(false);
  const [tryDraft, setTryDraft] = useState({ name: "", role: "Labourer" });
  const [multiOpen, setMultiOpen] = useState(false);
  const [confirmAsk, setConfirmAsk] = useState<{
    title: string;
    message?: string;
    confirmLabel?: string;
    onConfirm: () => void;
  } | null>(null);
  const peopleById = useMemo(() => new Map(rows.map((row) => [row.person.id, row.person])), [rows]);
  const peopleByIdRef = useRef(peopleById);
  peopleByIdRef.current = peopleById;
  const displayRoleByPersonId = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows) {
      map.set(row.person.id, normalizeRole(row.displayRole || row.person.role));
    }
    return map;
  }, [rows]);
  const displayRoleByPersonIdRef = useRef(displayRoleByPersonId);
  displayRoleByPersonIdRef.current = displayRoleByPersonId;
  const onAddRotationRef = useRef(onAddRotation);
  onAddRotationRef.current = onAddRotation;
  const hiddenIdSet = useMemo(
    () => new Set((hiddenPeople || []).map((row) => row.id)),
    [hiddenPeople],
  );
  const dragRef = useRef<{
    personId: string;
    /** Fixed day the drag started on, never moves during place. */
    anchor: string;
    start: string;
    end: string;
    mode: DragMode;
    moved: boolean;
    stayFrom?: string;
  } | null>(null);
  const [draft, setDraft] = useState<{
    personId: string;
    start: string;
    end: string;
    mode: DragMode;
    stayFrom?: string;
  } | null>(null);
  /** Keep the paint visible until roster rows catch up (avoids a flash of empty cells). */
  const [pendingPlace, setPendingPlace] = useState<{
    personId: string;
    start: string;
    end: string;
    siteCode: string;
  } | null>(null);
  const [staySelection, setStaySelection] = useState<StaySelection | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [dateNoteDraft, setDateNoteDraft] = useState<DateNoteDraft | null>(null);
  const [cellMenu, setCellMenu] = useState<CellMenu | null>(null);
  /** File-explorer style flyout: which parent row is expanded. */
  const [menuFlyout, setMenuFlyout] = useState<string | null>(null);
  /** Right-click Extend stay → click the new last day on site. */
  const [pickStayOut, setPickStayOut] = useState<{ personId: string; stintFrom: string } | null>(
    null,
  );

  function closeCellMenu() {
    setCellMenu(null);
    setMenuFlyout(null);
    setStaySelection(null);
  }

  // Leaving Edit cancels an in-progress drag so View stays scroll-only.
  useEffect(() => {
    if (canEdit) return;
    dragRef.current = null;
    setDraft(null);
    setPendingPlace(null);
    setPickStayOut(null);
    closeCellMenu();
  }, [canEdit]);
  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null);
  const [roleHiddenOpen, setRoleHiddenOpen] = useState<string | null>(null);
  const hiddenMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const hiddenMenuRef = useRef<HTMLDivElement | null>(null);
  const [hiddenMenuBox, setHiddenMenuBox] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);
  const [journeyPlanner, setJourneyPlanner] = useState<{
    personId: string;
    personName: string;
    iso: string;
    endIso: string;
    site: string | null;
    bookingId?: string;
    from?: string;
    to?: string;
    stops?: string[];
    direction?: "outbound" | "return";
    overnight?: boolean;
    overnightHub?: string;
    notes?: string;
    /** Mid-stay / any-day travel: after save, camp To also moves the stay colour. */
    applySiteMove?: boolean;
  } | null>(null);
  /** Legend chip → drag empty days. Sheet rule: every IN has an OUT (first / last day). */
  const [paintBrush, setPaintBrush] = useState<PaintBrush>(() => ({
    kind: "site",
    code: "IQA",
  }));
  const [flash, setFlash] = useState<string | null>(null);
  const paintBrushRef = useRef<PaintBrush>(paintBrush);
  paintBrushRef.current = paintBrush;

  function defaultSiteBrush(): PaintBrush {
    const iqa =
      siteList.find((site) => site.code === "IQA") ||
      DEFAULT_SITES.find((site) => site.code === "IQA");
    return { kind: "site", code: iqa?.code || siteList[0]?.code || "IQA" };
  }

  /** Place a stay immediately, no dialog. Inclusive last day is OUT (sheet rule). */
  function placeStayNow(personId: string, from: string, inclusiveTo: string, siteCode: string) {
    const person = peopleByIdRef.current.get(personId);
    if (!person) {
      showFlash("Could not place  -  person not on this calendar. Clear filters and try again.");
      return false;
    }
    const overlap = overlapMessage(person, from, inclusiveTo);
    if (overlap) {
      showFlash(overlap);
      return false;
    }
    const cappedTo =
      daysBetween(from, inclusiveTo) + 1 > MAX_ROTATION_DAYS
        ? addDays(from, MAX_ROTATION_DAYS - 1)
        : inclusiveTo;
    // Exclusive out = day after last on-site day (Excel OUT = last day on site).
    const out = addDays(cappedTo, 1);
    if (out <= from) {
      showFlash("Stay needs at least one day.");
      return false;
    }
    onAddRotationRef.current(personId, {
      site: siteCode,
      from,
      out,
      role: displayRoleByPersonIdRef.current.get(personId) || person.role,
    });
    setPendingPlace({ personId, start: from, end: cappedTo, siteCode });
    setStaySelection(null);
    setNoteDraft("");
    showFlash(`${siteCode}  ${formatMedium(from)} – ${formatMedium(cappedTo)}`);
    return true;
  }
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Where the pointer is while dragging a stay, for the live day count. */
  const [dragTip, setDragTip] = useState<{ x: number; y: number } | null>(null);
  const [travelHover, setTravelHover] = useState<{
    personId: string;
    iso: string;
    x: number;
    y: number;
    heading: string;
    plan: string;
  } | null>(null);
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const syncingVertical = useRef(false);
  const dayWindowRaf = useRef<number | null>(null);
  function showFlash(message: string) {
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setFlash(message);
    flashTimer.current = setTimeout(() => setFlash(null), 2000);
  }

  useEffect(() => {
    function onSaved(event: Event) {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail) showFlash(detail);
    }
    window.addEventListener("crew-flash", onSaved as EventListener);
    return () => window.removeEventListener("crew-flash", onSaved as EventListener);
  }, []);

  useEffect(() => {
    return () => {
      if (flashTimer.current) clearTimeout(flashTimer.current);
      if (dayWindowRaf.current != null) cancelAnimationFrame(dayWindowRaf.current);
    };
  }, []);
  const mainScrollRef = useRef<HTMLDivElement>(null);
  /** Short calendar: names and days scroll together; the sideways bar stays on this pane. */
  const pageBlockRef = useRef<HTMLDivElement>(null);
  const dayHeadScrollRef = useRef<HTMLDivElement>(null);
  const hScrollRef = useRef<HTMLDivElement>(null);
  const scrollLock = useRef<"main" | "left" | null>(null);
  useEffect(() => {
    const block = pageBlockRef.current;
    if (!block) return;
    const fit = () => {
      if (block.getClientRects().length === 0) return;
      const top = block.getBoundingClientRect().top;
      const phone = window.innerWidth < 640;
      const bottom = phone ? 96 : 16;
      const next = Math.max(280, Math.round(window.innerHeight - top - bottom));
      if (Math.abs(block.clientHeight - next) > 1) block.style.height = `${next}px`;
    };
    fit();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    if (block.parentElement) observer?.observe(block.parentElement);
    window.addEventListener("resize", fit);
    const raf = requestAnimationFrame(fit);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener("resize", fit);
      block.style.height = "";
    };
  }, [active]);
  const [vScrollbarPx, setVScrollbarPx] = useState(0);
  useEffect(() => {
    const main = mainScrollRef.current;
    if (!main || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      setVScrollbarPx(Math.max(0, main.offsetWidth - main.clientWidth));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    return () => observer.disconnect();
  }, []);
  const cellMenuRef = useRef<HTMLDivElement>(null);
  // Keep the right-click menu fully on screen: move it up / left when it would run off the edge.
  useLayoutEffect(() => {
    const menu = cellMenuRef.current;
    if (!menu || !cellMenu) return;
    const margin = 8;
    const rect = menu.getBoundingClientRect();
    const top = Math.max(margin, Math.min(cellMenu.y, window.innerHeight - rect.height - margin));
    const left = Math.max(margin, Math.min(cellMenu.x, window.innerWidth - rect.width - margin));
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
  }, [cellMenu]);
  const didScrollToToday = useRef(false);
  /**
   * Wide day window + hysteresis so horizontal scrubbing stays native-smooth.
   * React only remounts cells when the viewport nears the edge of the mounted range.
   */
  const DAY_WINDOW_BUFFER = 60;
  const DAY_WINDOW_MARGIN = 24;
  // Mount a strip of days (not the whole year) so year switches and first paint stay light.
  const [dayWindow, setDayWindow] = useState({ start: 0, end: 100 });
  const dayWindowRef = useRef(dayWindow);
  dayWindowRef.current = dayWindow;

  /**
   * Year strip: 1 Jan → Dec 31, then on into next year (up to max stay length)
   * so a drag from late November can reach the end of June without switching years.
   */
  const days = useMemo(() => {
    const start = `${year}-01-01`;
    const end = addDays(`${year}-12-31`, CALENDAR_SPILL_DAYS);
    const list: string[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) list.push(d);
    return list;
  }, [year]);

  /** Fixed rem widths so month bands line up exactly with day columns (1st → last). */
  // Phones: no Type column, a narrow name column and smaller day boxes, so you see a week or more.
  const phone = useIsPhone();
  const typeColRem = phone ? 0 : 4.5;
  const nameColRem = phone ? 7.5 : 13;
  const listColRem = typeColRem + nameColRem;
  // Day width snapped to whole pixels (root font size changes with the screen), so every
  // day and month line lands on the same pixel grid and looks the same thickness all year.
  const [rootPx, setRootPx] = useState(() =>
    typeof window === "undefined"
      ? 16
      : Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
  );
  useEffect(() => {
    const read = () =>
      setRootPx(Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  const baseDayRem = phone ? 2.5 : 2.85;
  const dayColRem = Math.round(baseDayRem * rootPx) / rootPx;
  const daysTrackWidth = `${days.length * dayColRem}rem`;
  const dayTracks = `repeat(${days.length}, ${dayColRem}rem)`;

  const dayStepRef = useRef(48);
  const dayColPx = useMemo(() => {
    if (typeof window === "undefined") return dayColRem * 16;
    const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return dayColRem * root;
  }, [dayColRem]);
  dayStepRef.current = dayColPx || 48;

  const dayMeta = useMemo(
    () =>
      days.map((iso) => {
        const d = Number(iso.slice(8, 10));
        const monthIndex = Number(iso.slice(5, 7)) - 1;
        const date = new Date(Number(iso.slice(0, 4)), monthIndex, d);
        return {
          iso,
          d,
          monthIndex,
          weekend: date.getDay() === 0 || date.getDay() === 6,
          monthStartDay: d === 1,
          isToday: iso === today,
          weekday: formatWeekdayNarrow(iso),
        };
      }),
    [days, today],
  );

  /** Head count per day: active people shown on the calendar who are on site that day. */
  const onSiteCounts = useMemo(() => {
    const counts = new Array<number>(days.length).fill(0);
    const seen = new Set<string>();
    for (const row of rows) {
      const person = row.person;
      if (person.active === false) continue;
      if (seen.has(person.id) || hiddenIdSet.has(person.id)) continue;
      seen.add(person.id);
      for (let index = 0; index < days.length; index += 1) {
        if (siteOnDay(person, days[index])) counts[index] += 1;
      }
    }
    return counts;
  }, [days, hiddenIdSet, rows]);

  const visibleDayMeta = useMemo(
    () => dayMeta.slice(dayWindow.start, dayWindow.end),
    [dayMeta, dayWindow.end, dayWindow.start],
  );

  const padStartRem = dayWindow.start * dayColRem;
  const padEndRem = Math.max(0, days.length - dayWindow.end) * dayColRem;
  // Same tracks as the header and the month line (one per day of the year), so rounding never
  // drifts the boxes off the blue line. Unmounted days are just empty tracks.
  const visibleDayColumns = dayTracks;

  const monthBands = useMemo(() => {
    const bands: { key: string; label: string; count: number; startIndex: number }[] = [];
    days.forEach((iso, index) => {
      const key = iso.slice(0, 7);
      const last = bands[bands.length - 1];
      if (last?.key === key) {
        last.count += 1;
        return;
      }
      const y = Number(iso.slice(0, 4));
      const label = formatDate(new Date(y, Number(iso.slice(5, 7)) - 1, 1), "en-US", {
        month: "long",
        ...(y !== year ? { year: "numeric" } : {}),
      });
      bands.push({ key, label, count: 1, startIndex: index });
    });
    return bands;
  }, [days, year]);

  function applyDayWindow(force = false) {
    const main = mainScrollRef.current;
    if (!main || days.length === 0) return;
    const col = dayColPx || 1;
    const left = main.scrollLeft || pinnedScrollLeft.current;
    const viewStart = Math.max(0, Math.floor(left / col));
    const viewEnd = Math.min(days.length, Math.ceil((left + main.clientWidth) / col) || viewStart + 30);
    const prev = dayWindowRef.current;
    // Stay on the current mounted strip until the viewport nears either edge.
    if (
      !force &&
      viewStart >= prev.start + DAY_WINDOW_MARGIN &&
      viewEnd <= prev.end - DAY_WINDOW_MARGIN
    ) {
      return;
    }
    const start = Math.max(0, viewStart - DAY_WINDOW_BUFFER);
    const end = Math.min(days.length, Math.max(start + 1, viewEnd + DAY_WINDOW_BUFFER));
    if (prev.start === start && prev.end === end) return;
    dayWindowRef.current = { start, end };
    if (force) {
      setDayWindow({ start, end });
    } else {
      // Don't block the scroll thread with cell remounts.
      startTransition(() => setDayWindow({ start, end }));
    }
  }

  function refreshDayWindow(force = false) {
    if (force) {
      if (dayWindowRaf.current != null) {
        cancelAnimationFrame(dayWindowRaf.current);
        dayWindowRaf.current = null;
      }
      applyDayWindow(true);
      return;
    }
    if (dayWindowRaf.current != null) return;
    dayWindowRaf.current = requestAnimationFrame(() => {
      dayWindowRaf.current = null;
      applyDayWindow(false);
    });
  }



  // Virtualized rows can reset scrollLeft on re-layout, pin it back.
  const pinnedScrollLeft = useRef(0);

  function syncDayHead(left: number) {
    const head = dayHeadScrollRef.current;
    if (head && Math.abs(head.scrollLeft - left) > 1) head.scrollLeft = left;
    const bar = hScrollRef.current;
    if (bar && Math.abs(bar.scrollLeft - left) > 1) bar.scrollLeft = left;
  }

  function setDaysScrollLeft(left: number) {
    const main = mainScrollRef.current;
    const next = Math.max(0, left);
    pinnedScrollLeft.current = next;
    if (main) main.scrollLeft = next;
    syncDayHead(next);
    refreshDayWindow(true);
  }

  useLayoutEffect(() => {
    const main = mainScrollRef.current;
    if (!main) return;
    if (Math.abs(main.scrollLeft - pinnedScrollLeft.current) > 1) {
      main.scrollLeft = pinnedScrollLeft.current;
    }
    syncDayHead(main.scrollLeft);
  }, [dayWindow.start, dayWindow.end]);

  // Mouse wheel and trackpad left/right move the days. The row pane itself only scrolls up and down.
  useEffect(() => {
    const nodes = [mainScrollRef.current, dayHeadScrollRef.current, hScrollRef.current].filter(
      (node): node is HTMLDivElement => Boolean(node),
    );
    function onWheel(event: WheelEvent) {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0;
      if (!delta) return;
      const main = mainScrollRef.current;
      if (!main) return;
      const next = Math.max(0, main.scrollLeft + delta);
      pinnedScrollLeft.current = next;
      main.scrollLeft = next;
      syncDayHead(next);
      refreshDayWindow();
      event.preventDefault();
    }
    nodes.forEach((node) => node.addEventListener("wheel", onWheel, { passive: false }));
    return () => nodes.forEach((node) => node.removeEventListener("wheel", onWheel));
  }, []);

  /** Latest handlers for the memoised rows; the object passed down never changes. */
  const rowActionsRef = useRef<MonthRowActions | null>(null);
  rowActionsRef.current = {
    click(personId, iso) {
      if (canEdit) return;
      setTravelHover(null);
      setStaySelection(null);
      openDay(personId, iso);
    },
    pointerDown(event, personId, iso, hasSite) {
      if (!canEdit || event.button !== 0) return;
      event.preventDefault();
      setTravelHover(null);
      if (event.shiftKey && onToggleStopover && !hasSite) {
        applyStopover(personId, iso, "YK");
        return;
      }
      // Do not setPointerCapture  -  draft re-renders replace the cell and drop capture,
      // which cancelled the place before it stuck. Window move/up tracks the drag instead.
      startDrag(personId, iso, event.button);
    },
    contextMenu(event, personId, iso) {
      if (!canEdit) return;
      event.preventDefault();
      setTravelHover(null);
      setRowMenu(null);
      openCellMenu(personId, iso, event.clientX, event.clientY);
    },
    pointerEnter(event, personId, iso, hasMark, hover) {
      if (canEdit) moveDrag(personId, iso);
      if (canEdit && dragRef.current) setDragTip({ x: event.clientX, y: event.clientY });
      if (!hasMark || !hover || cellMenu || dragRef.current) {
        setTravelHover(null);
        return;
      }
      setTravelHover({
        personId,
        iso,
        x: event.clientX,
        y: event.clientY,
        heading: hover.heading,
        plan: hover.plan,
      });
    },
    pointerMove(event, personId, iso, hasMark) {
      if (!hasMark || cellMenu || dragRef.current) return;
      setTravelHover((prev) =>
        prev && prev.personId === personId && prev.iso === iso
          ? { ...prev, x: event.clientX, y: event.clientY }
          : prev,
      );
    },
    pointerLeave(personId, iso) {
      setTravelHover((prev) => (prev && prev.personId === personId && prev.iso === iso ? null : prev));
    },
  };
  const rowActions = useMemo<MonthRowActions>(
    () => ({
      click: (...args) => rowActionsRef.current!.click(...args),
      pointerDown: (...args) => rowActionsRef.current!.pointerDown(...args),
      contextMenu: (...args) => rowActionsRef.current!.contextMenu(...args),
      pointerEnter: (...args) => rowActionsRef.current!.pointerEnter(...args),
      pointerMove: (...args) => rowActionsRef.current!.pointerMove(...args),
      pointerLeave: (...args) => rowActionsRef.current!.pointerLeave(...args),
    }),
    [],
  );

  const listHeader = (
    <div
      className="flex shrink-0 flex-col bg-card"
      style={{ width: `${listColRem}rem` }}
    >
      <div className="flex h-8 items-center justify-center border-b border-border bg-muted/40 px-3 text-sm font-medium tracking-wide text-foreground">
        {year}
      </div>
      <div className="flex min-h-14">
        <div
          className={cn("flex items-center border-r border-border px-1.5", phone && "hidden")}
          style={{ width: `${typeColRem}rem` }}
        >
          <span className="truncate text-sm font-medium tracking-wide text-muted-foreground uppercase">
            Type
          </span>
        </div>
        <div className="flex min-w-0 flex-1 items-center px-2">
          <span className="truncate text-sm font-medium tracking-wide text-muted-foreground uppercase">
            Name
          </span>
        </div>
      </div>
    </div>
  );

  // Full-year header (not virtualized) so the top scrubber always has real scroll range.
  const daysHeader = (
    <div className="flex min-w-max flex-col bg-card" style={{ width: daysTrackWidth }}>
      {/*
        Month labels are absolutely placed by day index (rem), not CSS grid spans -
        spanned tracks drift from per-day columns and throw the blue month rule off.
      */}
      <div
        className="grid h-8 border-b border-border bg-muted/40"
        style={{ width: daysTrackWidth, minWidth: daysTrackWidth, gridTemplateColumns: dayTracks }}
      >
        {monthBands.map((band) => (
          <div
            key={band.key}
            title={`${band.label}: 1–${band.count}`}
            // Grid columns (not rem maths) so the month edge sits exactly on the day boxes at any zoom.
            style={{ gridColumn: `${band.startIndex + 1} / span ${band.count}`, gridRow: 1 }}
            className={cn(
              "flex min-w-0 items-center justify-center overflow-hidden border-l border-l-primary px-1 text-center text-xs font-semibold tracking-wide text-foreground",
              Number(band.key.slice(5, 7)) % 2 === 0 && "bg-sky-50/80",
            )}
          >
            <span className="block truncate">{band.label}</span>
          </div>
        ))}
      </div>
      <div
        className="grid min-h-14"
        style={{
          gridTemplateColumns: `repeat(${days.length}, ${dayColRem}rem)`,
          width: daysTrackWidth,
          minWidth: daysTrackWidth,
        }}
      >
        {dayMeta.map((day, dayIndex) => (
          <div
            key={day.iso}
            title={`${formatMedium(day.iso)} · ${onSiteCounts[dayIndex]} on site`}
            className={cn(
              "flex min-w-0 flex-col justify-center overflow-hidden border-b border-l border-slate-300 px-0.5 py-1 text-center text-xs leading-tight tabular-nums",
              day.weekend && "bg-muted/60",
              day.monthIndex % 2 === 1 && !day.weekend && "bg-sky-50/50",
              day.monthStartDay && "border-l-primary",
              day.isToday && "bg-rose-50 font-bold text-rose-700",
            )}
          >
            <div className="truncate">{day.d}</div>
            <div className="truncate text-muted-foreground">{day.weekday}</div>
            <div
              className={cn(
                "mx-auto mt-0.5 min-w-[1.25rem] rounded-sm px-0.5 text-[0.6875rem] font-semibold leading-4",
                onSiteCounts[dayIndex] ? "bg-primary/10 text-primary" : "text-muted-foreground/60",
              )}
            >
              {onSiteCounts[dayIndex]}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  useLayoutEffect(() => {
    // Reset before the open-day scroll effect in the same commit  -  a useEffect reset
    // ran too late and left the previous year's December scroll pinned on 2027.
    didScrollToToday.current = false;
    pinnedScrollLeft.current = 0;
    const end = Math.min(days.length, 100);
    dayWindowRef.current = { start: 0, end };
    setDayWindow({ start: 0, end });
  }, [year, days.length, scrollToIso]);

  useLayoutEffect(() => {
    // Prefetch / KeepAlive mounts Month while hidden (Overview → Calendar). Don't
    // burn the "open on today" scroll until the pane is actually visible.
    if (!active || didScrollToToday.current || days.length === 0) return;

    function openIsoForYear() {
      const calendarYear = Number(today.slice(0, 4));
      // Current year → today. Future planning → 1 Jan. Past → late December.
      if (year === calendarYear) return days.includes(today) ? today : days[0]!;
      if (year > calendarYear) return days[0]!;
      const late = `${year}-12-01`;
      return days.includes(late) ? late : days[Math.max(0, days.length - 31)]!;
    }

    function applyScrollToOpenDay() {
      if (didScrollToToday.current) return true;
      const main = mainScrollRef.current;
      if (!main || main.clientWidth < 40) return false;
      // Year-tape / ?month= deep link wins when it belongs to this grid year.
      const explicitMonth =
        scrollToIso &&
        Number(scrollToIso.slice(0, 4)) === year &&
        (days.includes(scrollToIso) || days.some((iso) => iso.startsWith(scrollToIso.slice(0, 7))));
      const preferred = explicitMonth
        ? days.includes(scrollToIso!)
          ? scrollToIso!
          : days.find((iso) => iso.startsWith(scrollToIso!.slice(0, 7)))!
        : openIsoForYear();
      const idx = Math.max(0, days.indexOf(preferred));
      setDaysScrollLeft(idx * dayColPx);
      didScrollToToday.current = true;
      refreshDayWindow(true);
      return true;
    }

    if (applyScrollToOpenDay()) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      if (applyScrollToOpenDay()) return;
      raf2 = requestAnimationFrame(() => {
        applyScrollToOpenDay();
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [active, days, scrollToIso, dayColPx, today, year]);

  useEffect(() => {
    if (!active) return;
    refreshDayWindow();
    const main = mainScrollRef.current;
    if (!main || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => refreshDayWindow());
    observer.observe(main);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- measure viewport once days/col size settle
  }, [active, days.length, dayColPx]);

  function autoScrollToward(iso: string) {
    const main = mainScrollRef.current;
    if (!main) return;
    const idx = days.indexOf(iso);
    if (idx < 0) return;
    const cellLeft = idx * dayColPx;
    const cellRight = cellLeft + dayColPx;
    const viewLeft = main.scrollLeft;
    const viewRight = viewLeft + main.clientWidth;
    const maxLeft = Math.max(0, days.length * dayColPx - main.clientWidth);
    if (cellRight > viewRight - 48) {
      setDaysScrollLeft(Math.min(maxLeft, cellRight - main.clientWidth + 80));
    } else if (cellLeft < viewLeft + 48) {
      setDaysScrollLeft(Math.max(0, cellLeft - 80));
    }
  }

  const groups = useMemo(() => {
    const roleRank = (value: string) => {
      const key = normalizeRole(value);
      const index = (CREW_ROLE_ORDER as readonly string[]).indexOf(key as (typeof CREW_ROLE_ORDER)[number]);
      return index === -1 ? CREW_ROLE_ORDER.length : index;
    };
    const categoryRank = (value: CrewCategory) => {
      const index = CREW_CATEGORY_ORDER.indexOf(value);
      return index === -1 ? CREW_CATEGORY_ORDER.length : index;
    };
    const sorted = [...rows]
      .filter((row) => row.person.active !== false)
      .sort(
        (a, b) =>
          roleRank(a.displayRole || a.person.role) - roleRank(b.displayRole || b.person.role) ||
          categoryRank(crewCategoryFor(a.person)) - categoryRank(crewCategoryFor(b.person)) ||
          a.person.name.localeCompare(b.person.name),
      );
    const out: { role: string; people: CrewPerson[] }[] = [];
    for (const row of sorted) {
      const role = normalizeRole(row.displayRole || row.person.role);
      const last = out[out.length - 1];
      if (!last || last.role !== role) {
        out.push({ role, people: [row.person] });
      } else {
        last.people.push(row.person);
      }
    }
    return out;
  }, [rows]);

  /** Pause / terminated / resignation / retirement  -  under See more, not in the main list. */
  const seeMoreGroups = useMemo(() => {
    const roleRank = (value: string) => {
      const key = normalizeRole(value);
      const index = (CREW_ROLE_ORDER as readonly string[]).indexOf(key as (typeof CREW_ROLE_ORDER)[number]);
      return index === -1 ? CREW_ROLE_ORDER.length : index;
    };
    const sorted = [...rows]
      .filter((row) => row.person.active === false && !hiddenIdSet.has(row.person.id))
      .sort(
        (a, b) =>
          roleRank(a.displayRole || a.person.role) - roleRank(b.displayRole || b.person.role) ||
          a.person.name.localeCompare(b.person.name),
      );
    const seen = new Set<string>();
    const out: { role: string; people: CrewPerson[] }[] = [];
    for (const row of sorted) {
      if (seen.has(row.person.id)) continue;
      seen.add(row.person.id);
      const role = normalizeRole(row.displayRole || row.person.role);
      const last = out[out.length - 1];
      if (!last || last.role !== role) out.push({ role, people: [row.person] });
      else last.people.push(row.person);
    }
    return out;
  }, [hiddenIdSet, rows]);
  const seeMoreCount = useMemo(
    () => seeMoreGroups.reduce((sum, group) => sum + group.people.length, 0),
    [seeMoreGroups],
  );
  const [seeMoreOpen, setSeeMoreOpen] = useState(false);
  const openHiddenPeople = useMemo(() => {
    if (!roleHiddenOpen) return [];
    const group = groups.find((item) => item.role === roleHiddenOpen);
    return (hiddenPeople || []).filter(
      (row) =>
        normalizeRole(row.role || "") === roleHiddenOpen ||
        (!row.role && Boolean(group?.people.some((person) => person.id === row.id && hiddenIdSet.has(row.id)))),
    );
  }, [groups, hiddenIdSet, hiddenPeople, roleHiddenOpen]);

  // The hidden list sits in a sticky role bar. Portal it to the page so the next
  // role banner cannot paint over it, and flip it up when the bar is near the bottom.
  useLayoutEffect(() => {
    if (!roleHiddenOpen) {
      setHiddenMenuBox(null);
      return;
    }
    const place = () => {
      const btn = hiddenMenuBtnRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      if (rect.bottom < 8 || rect.top > window.innerHeight - 8) {
        setRoleHiddenOpen(null);
        return;
      }
      const pad = 8;
      const gap = 4;
      const width = Math.min(224, window.innerWidth - pad * 2);
      const natural = hiddenMenuRef.current?.scrollHeight || 240;
      const spaceBelow = window.innerHeight - pad - (rect.bottom + gap);
      const spaceAbove = rect.top - gap - pad;
      const openUp = spaceBelow < Math.min(natural, 180) && spaceAbove > spaceBelow;
      const room = Math.max(120, openUp ? spaceAbove : spaceBelow);
      const maxHeight = Math.min(natural, room, window.innerHeight - pad * 2);
      const height = Math.min(natural, maxHeight);
      let top = openUp ? rect.top - gap - height : rect.bottom + gap;
      top = Math.max(pad, Math.min(top, window.innerHeight - pad - height));
      let left = rect.right - width;
      left = Math.max(pad, Math.min(left, window.innerWidth - pad - width));
      setHiddenMenuBox((prev) => {
        if (prev && prev.top === top && prev.left === left && prev.maxHeight === maxHeight) return prev;
        return { top, left, maxHeight };
      });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRoleHiddenOpen(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [roleHiddenOpen, openHiddenPeople.length]);

  function openDay(personId: string, iso: string) {
    if (onOpenDay) onOpenDay(personId, iso);
    else onOpen(personId);
  }

  function selectPlan(plan: RosterRotationPlan, personId: string) {
    const note = getStayNote(roster, personId, plan.from, plan.out) || plan.note || "";
    setStaySelection({
      personId,
      planId: plan.id,
      from: plan.from,
      out: plan.out,
      note,
    });
    setNoteDraft(note);
  }

  function selectStay(personId: string, from: string, out: string, planId = "") {
    const note = getStayNote(roster, personId, from, out);
    setStaySelection({ personId, planId, from, out, note });
    setNoteDraft(note);
  }

  function planOnDay(personId: string, iso: string) {
    if (!roster) return null;
    return findRotationPlanAt(roster, personId, iso);
  }

  function clearSelectedPlacement() {
    if (!staySelection) return;
    const run = () => {
      if (onClearStay) {
        onClearStay(
          staySelection.personId,
          staySelection.from,
          staySelection.out,
          staySelection.planId || null,
        );
      } else if (staySelection.planId && onRemoveRotation) {
        onRemoveRotation(staySelection.personId, staySelection.planId);
      } else {
        return;
      }
      closeCellMenu();
      showFlash("Cleared stay dates");
    };
    const ops = opsFor(opsBook, staySelection.personId);
    if (placementHasBookedFlights(ops)) {
      setConfirmAsk({
        title: "Clear stay dates?",
        message: "This person already has booked or confirmed flights.",
        confirmLabel: "Clear stay dates",
        onConfirm: run,
      });
      return;
    }
    run();
  }

  /** Whole-stay note for the selected stay (empty text clears it). */
  function saveWholeStayNote(
    text: string,
    target?: { personId: string; from: string; out: string; planId?: string },
  ) {
    const stay = target || staySelection;
    if (!stay) return;
    const next = text.slice(0, MAX_STAY_NOTE_CHARS).trim();
    if (onSetStayNote) onSetStayNote(stay.personId, stay.from, stay.out, next);
    else if (stay.planId && onSetRotationNote) onSetRotationNote(stay.personId, stay.planId, next);
    else return;
    if (staySelection && staySelection.personId === stay.personId && staySelection.from === stay.from) {
      setStaySelection({ ...staySelection, note: next, out: stay.out, planId: stay.planId || staySelection.planId });
    }
    setNoteDraft(next);
    showFlash(next ? `Note saved for the whole stay · ${next}` : "Note removed");
  }

  /** Stay under the open cell menu (so Add note can default to whole-stay). */
  function stayUnderCellMenu() {
    if (!cellMenu) return null;
    const person = peopleById.get(cellMenu.personId);
    const stint = person ? stayForCellMenu(person, cellMenu.iso) : null;
    if (!stint) return null;
    const out = exclusiveOutForStint(stint, year);
    const onStay =
      cellMenu.hasSite ||
      (cellMenu.iso >= stint.from && cellMenu.iso <= stayLastInclusiveDay(stint, year));
    if (!onStay) return null;
    const plan = roster ? findRotationPlanAt(roster, cellMenu.personId, stint.from) : null;
    const note = getStayNote(roster, cellMenu.personId, stint.from, out) || plan?.note || "";
    return {
      personId: cellMenu.personId,
      from: stint.from,
      out,
      last: stayLastInclusiveDay(stint, year),
      planId: plan?.id || "",
      note,
    };
  }

  // Resolve real plan id / note after roster catches up from place or note save.
  useEffect(() => {
    if (!staySelection || !roster) return;
    const plans = roster.rotationPlans?.[staySelection.personId] ?? [];
    const plan =
      plans.find((row) => row.id === staySelection.planId) ||
      plans.find((row) => row.from === staySelection.from && row.out === staySelection.out);
    if (!plan) return;
    if (
      plan.id === staySelection.planId &&
      (plan.note || "") === staySelection.note &&
      plan.out === staySelection.out
    ) {
      return;
    }
    setStaySelection({
      personId: staySelection.personId,
      planId: plan.id,
      from: plan.from,
      out: plan.out,
      note: plan.note || "",
    });
    setNoteDraft(plan.note || "");
  }, [roster, staySelection]);

  // NAV-07: Delete / Backspace clears the selected app placement.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // Month stays mounted behind other tabs; only react while it is on screen.
      if (mainScrollRef.current && mainScrollRef.current.offsetParent === null) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return;
      }
      if (event.key === "Escape") {
        closeCellMenu();
        setRowMenu(null);
        setRoleHiddenOpen(null);
        setPickStayOut(null);
        setPaintBrush(defaultSiteBrush());
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (target?.closest("[role='menu'], [role='dialog']")) return;
        const main = mainScrollRef.current;
        if (!main) return;
        const step = dayStepRef.current || 48;
        const next = Math.max(0, main.scrollLeft + (event.key === "ArrowRight" ? step : -step));
        pinnedScrollLeft.current = next;
        main.scrollLeft = next;
        syncDayHead(next);
        refreshDayWindow();
        event.preventDefault();
        return;
      }
      if (!staySelection || !(onClearStay || onRemoveRotation)) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        clearSelectedPlacement();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // clearSelectedPlacement closes over latest selection/ops
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staySelection, onClearStay, onRemoveRotation, opsBook]);

  function commitDrag() {
    const active = dragRef.current;
    if (!active) return;
    dragRef.current = null;
    setDragTip(null);

    if (active.mode === "open") {
      setDraft(null);
      setStaySelection(null);
      // Click a 1-day placement → clear it. Multi-day (drag) stay → leave it; drag edges still work.
      if (active.moved) return;
      const person = peopleByIdRef.current.get(active.personId);
      const stint = person ? stintCovering(person, active.anchor) : null;
      if (!stint) return;
      const last = stint.out ? addDays(stint.out, -1) : scheduleYearLastDay(year);
      const length = daysBetween(stint.from, last) + 1;
      if (length > 1) return;
      const plan = roster ? findRotationPlanAt(roster, active.personId, stint.from) : null;
      if (onClearStay) {
        onClearStay(active.personId, stint.from, stint.out, plan?.id);
      } else if (plan?.id && onRemoveRotation) {
        onRemoveRotation(active.personId, plan.id);
      } else {
        return;
      }
      showFlash("Cleared stay dates");
      return;
    }

    if (active.mode === "clear") {
      setDraft(null);
      onSetBookWindow(active.personId, (current) => ({
        ...current,
        returnBookFrom: null,
        returnBookTo: null,
        returnWindowPainted: false,
        returnWindowCleared: true,
        returnFlight:
          current.returnFlight === "booked" || current.returnFlight === "confirmed"
            ? current.returnFlight
            : "not_started",
      }));
      setStaySelection(null);
      showFlash("Cleared expected departure");
      return;
    }

    if (active.mode === "return") {
      setDraft(null);
      const person = peopleByIdRef.current.get(active.personId);
      if (!person) return;
      // Click (no drag): from that day through OUT. Drag: paint exactly the days you cover.
      if (!active.moved) {
        addReturnWindowAt(active.personId, active.anchor);
        setStaySelection(null);
        return;
      }
      const range = orderedRange(active.start, active.end);
      setReturnWindow(active.personId, range.from, range.to);
      setStaySelection(null);
      showFlash(
        `Expected departure · ${formatMedium(range.from)} – ${formatMedium(range.to)}`,
      );
      return;
    }

    if (active.mode === "arrival") {
      setDraft(null);
      if (!onSetStayTentative) return;
      const person = peopleByIdRef.current.get(active.personId);
      if (!person) return;
      const stint =
        (active.stayFrom
          ? (person.stints || []).find((row) => row.from === active.stayFrom) || null
          : null) || stayForArrivalGesture(person, active.anchor);
      if (!stint) {
        showFlash("* Paint near a stay Arrival (up to 3 weeks before).");
        setStaySelection(null);
        return;
      }
      // Click (no drag): window from that day through Arrival (or Arrival → click if later).
      // Drag: paint exactly the days you cover  -  including days before Arrival.
      const range = active.moved
        ? orderedRange(active.start, active.end)
        : arrivalWindowFromStayDay({
            clickIso: active.anchor,
            stayFrom: stint.from,
            stayOutExclusive: stint.out || null,
            seasonEnd: scheduleYearLastDay(year),
            leadDays: PLANNED_ARRIVAL_LEAD_DAYS,
          });
      if (!range) {
        showFlash("* Paint near a stay Arrival (up to 3 weeks before).");
        setStaySelection(null);
        return;
      }
      const window = clampArrivalWindow(stint, range.from, range.to);
      onSetStayTentative(active.personId, stint.from, {
        start: window.start,
        through: window.through,
      });
      showFlash(
        window.start !== window.through
          ? `Planned arrival · ${formatMedium(window.start)} – ${formatMedium(window.through)}`
          : `Planned arrival · ${formatMedium(window.start)}`,
      );
      setStaySelection(null);
      return;
    }

    if (active.mode === "extend") {
      setDraft(null);
      const person = peopleByIdRef.current.get(active.personId);
      const stayFrom = active.stayFrom || (person ? stintCovering(person, active.anchor)?.from : null);
      const stint = person && stayFrom ? stintCovering(person, stayFrom) : null;
      if (!stayFrom || !stint || !onExtendStay) return;
      const newOut = addDays(active.end, 1);
      const oldOut = stint.out || addDays(scheduleYearLastDay(year), 1);
      if (newOut !== oldOut) {
        // Same placement: only the OUT edge moves.
        onExtendStay(active.personId, stayFrom, newOut);
        showFlash(`${newOut > oldOut ? "Longer" : "Shorter"} stay · last day ${formatMedium(active.end)}`);
      }
      // Don't leave the black selection ring on after a drag change.
      setStaySelection(null);
      return;
    }

    if (active.mode === "moveIn") {
      setDraft(null);
      const person = peopleByIdRef.current.get(active.personId);
      const stayFrom = active.stayFrom || (person ? stintCovering(person, active.anchor)?.from : null);
      if (!stayFrom || !onMoveStayIn) return;
      if (active.start !== stayFrom) {
        // Same placement: only the IN edge moves (booking identity stays put).
        onMoveStayIn(active.personId, stayFrom, active.start);
        showFlash(`Stay starts ${formatMedium(active.start)}`);
      }
      setStaySelection(null);
      return;
    }

    if (active.mode !== "place") {
      setDraft(null);
      return;
    }
    const painted = orderedRange(active.start, active.end);
    const finalRange = clampPlaceRange(painted.from, painted.to);
    const brush = paintBrushRef.current;
    const person = peopleByIdRef.current.get(active.personId);

    // Travel brush → open compact journey editor (empty days, or OUT day when leaving).
    if (brush.kind === "travel") {
      setDraft(null);
      if (!onApplyJourney) return;
      const dates: string[] = [];
      for (let d = finalRange.from; d <= finalRange.to; d = addDays(d, 1)) {
        if (person && siteOnDay(person, d)) {
          if (isInclusiveOutDay(person, d)) {
            dates.push(d);
            continue;
          }
          break;
        }
        dates.push(d);
      }
      if (!dates.length) {
        showFlash("* Choose empty days or the OUT day.");
        setStaySelection(null);
        return;
      }
      const leaveFromOut = Boolean(person && isInclusiveOutDay(person, dates[0]!));
      const camp = person
        ? leaveFromOut
          ? siteOnDay(person, dates[0]!)
          : campAhead(person, dates[dates.length - 1]!)
        : null;
      const siteBefore = person ? siteOnDay(person, addDays(dates[0]!, -1)) : null;
      setJourneyPlanner({
        personId: active.personId,
        personName: person?.name || active.personId,
        iso: dates[0]!,
        endIso: dates[dates.length - 1]!,
        site: camp,
        from: leaveFromOut
          ? camp || undefined
          : siteBefore || undefined,
        to: leaveFromOut ? undefined : camp || undefined,
        direction: leaveFromOut ? "return" : "outbound",
      });
      setStaySelection(null);
      return;
    }

    if (brush.kind !== "site") {
      setDraft(null);
      return;
    }

    // Keep the draft painted until placeStayNow sets pendingPlace (or fails).
    const ok = placeStayNow(active.personId, finalRange.from, finalRange.to, brush.code);
    setDraft(null);
    if (!ok) setPendingPlace(null);
    setStaySelection(null);
  }

  // Always call the latest commit / move  -  mount-only listeners used to keep stale closures.
  const commitDragRef = useRef(commitDrag);
  commitDragRef.current = commitDrag;
  const moveDragRef = useRef<(personId: string, iso: string) => void>(() => {});
  const finishDrag = () => {
    if (dragRef.current) commitDragRef.current();
  };

  // Drop pending paint once the roster row shows the stay (or after a short fallback).
  useEffect(() => {
    if (!pendingPlace) return;
    const person = peopleById.get(pendingPlace.personId);
    if (person && siteOnDay(person, pendingPlace.start)) {
      setPendingPlace(null);
      return;
    }
    const timer = setTimeout(() => setPendingPlace(null), 2500);
    return () => clearTimeout(timer);
  }, [pendingPlace, peopleById]);

  // Track paint across cells even when the pointer leaves the start box (no pointer capture).
  useEffect(() => {
    if (!canEdit) return;
    function onMove(event: PointerEvent) {
      if (!dragRef.current) return;
      setDragTip({ x: event.clientX, y: event.clientY });
      const hit = document.elementFromPoint(event.clientX, event.clientY);
      const cell =
        hit instanceof Element ? hit.closest<HTMLElement>("[data-iso][data-person-id]") : null;
      if (!cell) return;
      const personId = cell.getAttribute("data-person-id");
      const iso = cell.getAttribute("data-iso");
      if (personId && iso) moveDragRef.current(personId, iso);
    }
    function onUp() {
      finishDrag();
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [canEdit]);

  function setReturnWindow(personId: string, from: string, to: string) {
    onSetBookWindow(personId, (current) => ({
      ...current,
      returnBookFrom: from,
      returnBookTo: to,
      returnWindowPainted: true,
      returnWindowCleared: false,
      returnFlight:
        current.returnFlight === "booked" || current.returnFlight === "confirmed"
          ? current.returnFlight
          : "needed",
    }));
  }

  /** Right-click stay day → yellow return window from that day through OUT. */
  function addReturnWindowAt(personId: string, iso: string) {
    const person = peopleById.get(personId);
    if (!person || !siteOnDay(person, iso)) return;
    const stint = stintCovering(person, iso);
    if (!stint) return;
    const range = returnWindowFromStayDay({
      clickIso: iso,
      stayFrom: stint.from,
      stayOutExclusive: stint.out,
      seasonEnd: scheduleYearLastDay(year),
    });
    if (!range) return;
    setReturnWindow(personId, range.from, range.to);
    showFlash(
      `Expected departure · ${formatMedium(range.from)} – ${formatMedium(range.to)}`,
    );
  }

  function openCellMenu(personId: string, iso: string, clientX: number, clientY: number) {
    const person = peopleById.get(personId);
    if (!person) return;
    const hasSite = Boolean(siteOnDay(person, iso));
    const stint = stayForCellMenu(person, iso);
    const plan = hasSite || stint ? planOnDay(personId, iso) : null;
    if (plan) selectPlan(plan, personId);
    else if (stint) selectStay(personId, stint.from, stint.out || scheduleYearOutExclusive(year));
    else setNoteDraft("");
    setDateNoteDraft(null);
    setMenuFlyout(null);
    setPickStayOut(null);
    setCellMenu({
      personId,
      iso,
      x: clientX,
      y: clientY,
      hasSite,
      plan,
      noteOpen: false,
    });
  }

  /** Set exclusive OUT so `iso` is the last inclusive day on site (extend or end early). */
  function setStayLastInclusiveDay(personId: string, iso: string, stintFrom?: string) {
    if (!onExtendStay) return false;
    const person = peopleById.get(personId);
    if (!person) return false;
    const stint =
      (stintFrom
        ? (person.stints || []).find((row) => row.from === stintFrom) || null
        : null) || stintCovering(person, iso);
    if (!stint) return false;
    let end = iso < stint.from ? stint.from : iso;
    const effectiveOut = exclusiveOutForStint(stint, year);
    const currentLast = addDays(effectiveOut, -1);
    const openStay = !stint.out || stint.out.length < 10;
    if (end > currentLast) {
      let ok = currentLast;
      for (let d = addDays(currentLast, 1); d <= end; d = addDays(d, 1)) {
        if (siteOnDay(person, d) && !(stint.from <= d && d < exclusiveOutForStint(stint, year))) {
          break;
        }
        ok = d;
      }
      end = ok;
    }
    end = clampPlaceRange(stint.from, end).to;
    const newOut = addDays(end, 1);
    // Open sheet stays (OUT not set) must still get an explicit OUT  -  otherwise
    // "End stay" on Dec 31 looks like a no-op and the stay never shows OUT.
    if (newOut === effectiveOut && !openStay) {
      showFlash(`Stay already ends ${formatMedium(end)}`);
      return true;
    }
    onExtendStay(personId, stint.from, newOut);
    showFlash(
      openStay && newOut === effectiveOut
        ? `Ended stay · last day ${formatMedium(end)}`
        : `${newOut > effectiveOut ? "Longer" : "Shorter"} stay · last day ${formatMedium(end)}`,
    );
    return true;
  }

  function applyStopover(personId: string, iso: string, hub: string) {
    if (!onToggleStopover) return;
    const had = stopoverBook ? stopoverOnDay(stopoverBook, personId, iso) : null;
    onToggleStopover(personId, iso, hub);
    closeCellMenu();
    showFlash(
      had === hub
        ? `Removed travel ${hub} · ${formatMedium(iso)}`
        : `Travel ${hub} · ${formatMedium(iso)}`,
    );
  }

  /** Next camp colour on/after this day  -  sensible To default. */
  function campAhead(person: CrewPerson, iso: string) {
    const here = siteOnDay(person, iso);
    if (here) return here;
    for (let i = 1; i <= 21; i += 1) {
      const site = siteOnDay(person, addDays(iso, i));
      if (site) return site;
    }
    return null;
  }

  /** Click grey travel → reopen the journey editor for that booking. */
  function openTravelEditor(personId: string, iso: string) {
    if (!onApplyJourney) return;
    const person = peopleById.get(personId);
    const booking = flightBook ? bookingCoveringDay(flightBook, personId, iso) : null;
    const span = booking ? journeyDateSpan(booking.segments) : null;
    const segs = booking?.segments || [];
    const codes: string[] = [];
    for (const leg of segs) {
      if (leg.fromAirport) codes.push(leg.fromAirport);
      if (leg.toAirport) codes.push(leg.toAirport);
    }
    const path = codes.filter((code, i) => code && code !== codes[i - 1]);
    const overnight =
      Boolean(span && span.from !== span.to) ||
      segs.some((leg) => leg.departDate !== leg.arriveDate);
    setJourneyPlanner({
      personId,
      personName: person?.name || personId,
      iso: span?.from || iso,
      endIso: span?.to || iso,
      site: person ? campAhead(person, iso) : null,
      bookingId: booking?.id,
      from: path[0],
      to: path[path.length - 1],
      stops: path.length > 2 ? path.slice(1, -1) : [],
      direction: booking?.direction,
      overnight,
      overnightHub: path.length > 2 ? path[1] : "",
      notes: booking?.notes || "",
    });
  }

  /** Right-click IN / OUT → open route editor (Home→Site or Site→Home). */
  function openRouteFromStayEdge(personId: string, iso: string, edge: "in" | "out") {
    if (!onApplyJourney) return;
    const person = peopleById.get(personId);
    if (!person) return;
    const existing = flightBook ? bookingCoveringDay(flightBook, personId, iso) : null;
    if (existing) {
      openTravelEditor(personId, iso);
      return;
    }
    const camp = siteOnDay(person, iso) || campAhead(person, iso);
    if (edge === "out") {
      setJourneyPlanner({
        personId,
        personName: person.name,
        iso,
        endIso: iso,
        site: camp,
        from: camp || undefined,
        to: undefined,
        direction: "return",
      });
      return;
    }
    setJourneyPlanner({
      personId,
      personName: person.name,
      iso,
      endIso: iso,
      site: camp,
      from: undefined,
      to: camp || undefined,
      direction: "outbound",
    });
  }

  /** Departure location pick: From = place (coming in) or To = place (leaving). */
  function openDepartureFromPlace(personId: string, iso: string, place: string) {
    if (!onApplyJourney) return;
    const person = peopleById.get(personId);
    if (!person) return;
    const existing = flightBook ? bookingCoveringDay(flightBook, personId, iso) : null;
    if (existing) {
      openTravelEditor(personId, iso);
      return;
    }
    const stint = stintCovering(person, iso) || stayForCellMenu(person, iso);
    const last = stint ? stayLastInclusiveDay(stint, year) : null;
    const leaving = Boolean(last && iso >= last);
    const leaveCamp =
      leaving && last
        ? siteOnDay(person, last) ||
          worksiteFromMark(stint?.site) ||
          stint?.site ||
          null
        : null;
    const camp =
      siteOnDay(person, iso) || leaveCamp || campAhead(person, iso);
    if (leaving) {
      setJourneyPlanner({
        personId,
        personName: person.name,
        iso,
        endIso: iso,
        site: camp,
        from: camp || undefined,
        to: place,
        direction: "return",
      });
      return;
    }
    setJourneyPlanner({
      personId,
      personName: person.name,
      iso,
      endIso: iso,
      site: camp,
      from: place,
      to: camp || undefined,
      direction: "outbound",
    });
  }

  /** Right-click any stay day → travel from here (From = camp that day, optional stop). */
  function openTravelFromHere(personId: string, iso: string) {
    if (!onApplyJourney) return;
    const person = peopleById.get(personId);
    if (!person) return;
    const existing = flightBook ? bookingCoveringDay(flightBook, personId, iso) : null;
    if (existing) {
      openTravelEditor(personId, iso);
      return;
    }
    const here = siteOnDay(person, iso) || campAhead(person, iso);
    setJourneyPlanner({
      personId,
      personName: person.name,
      iso,
      endIso: iso,
      site: here,
      from: here || undefined,
      to: undefined,
      direction: "outbound",
      applySiteMove: true,
    });
  }

  function startDrag(personId: string, iso: string, button = 0) {
    // Only left button starts place / open / clear / extend.
    if (button !== 0) return;
    closeCellMenu();
    const person = peopleById.get(personId);
    if (!person) return;

    // View mode uses onClick, never start a drag (stops phone scroll wobble).
    if (!canEdit) return;

    // Right-click → Extend stay: next click picks the new last day.
    if (pickStayOut && pickStayOut.personId === personId) {
      setStayLastInclusiveDay(personId, iso, pickStayOut.stintFrom);
      setPickStayOut(null);
      return;
    }
    if (pickStayOut) {
      setPickStayOut(null);
    }

    // Planned arrival brush only (IQA / other camps stay the default place tool).
    if (paintBrushRef.current.kind === "arrival") {
      const stint = stayForArrivalGesture(person, iso);
      if (!stint || !onSetStayTentative) {
        showFlash("* Paint near a stay Arrival (up to 3 weeks before).");
        return;
      }
      const curStart = tentativeArrivalFrom(stint) || iso;
      const curEnd = tentativeArrivalThrough(stint) || iso;
      const seed =
        stint.tentative || stint.unsure
          ? orderedRange(
              iso < curStart ? iso : curStart,
              iso > curEnd ? iso : curEnd,
            )
          : { from: iso, to: iso };
      dragRef.current = {
        personId,
        anchor: iso,
        start: seed.from,
        end: seed.to,
        mode: "arrival",
        moved: false,
        stayFrom: stint.from,
      };
      setDraft({
        personId,
        start: seed.from,
        end: seed.to,
        mode: "arrival",
        stayFrom: stint.from,
      });
      return;
    }

    if (siteOnDay(person, iso)) {
      if (paintBrushRef.current.kind === "travel") {
        // OUT day = leave day  -  paint Site → Home travel from here.
        if (isInclusiveOutDay(person, iso)) {
          dragRef.current = { personId, anchor: iso, start: iso, end: iso, mode: "place", moved: false };
          setDraft({ personId, start: iso, end: iso, mode: "place" });
          return;
        }
        showFlash("* Choose empty days or the Departure day.");
        return;
      }
      // OUT day that already has leave travel → edit the journey.
      if (
        isInclusiveOutDay(person, iso) &&
        stopoverBook &&
        stopoverOnDay(stopoverBook, personId, iso)
      ) {
        openTravelEditor(personId, iso);
        return;
      }
      // Return brush: paint yellow booking window on stay days (click = that day → OUT).
      if (paintBrushRef.current.kind === "return") {
        dragRef.current = { personId, anchor: iso, start: iso, end: iso, mode: "return", moved: false };
        setDraft({ personId, start: iso, end: iso, mode: "return" });
        return;
      }
      // Click opens; drag extends the stay (yellow return is Return brush or right-click).
      dragRef.current = { personId, anchor: iso, start: iso, end: iso, mode: "open", moved: false };
      setDraft(null);
      return;
    }

    // Click grey travel → edit journey (Excel-simple; no right-click required).
    const paintedHub = stopoverBook ? stopoverOnDay(stopoverBook, personId, iso) : null;
    if (paintedHub) {
      openTravelEditor(personId, iso);
      return;
    }

    if (paintBrushRef.current.kind === "return") {
      showFlash("* Choose camp days on a stay.");
      return;
    }

    dragRef.current = { personId, anchor: iso, start: iso, end: iso, mode: "place", moved: false };
    setDraft({ personId, start: iso, end: iso, mode: "place" });
  }

  function moveDrag(personId: string, iso: string) {
    const active = dragRef.current;
    if (!active || active.personId !== personId || active.mode === "clear") return;

    // Return brush: yellow only on days that are still on this stay.
    if (active.mode === "return") {
      const person = peopleById.get(personId);
      const stint = person ? stintCovering(person, active.anchor) : null;
      if (!stint) return;
      const lastInclusive = stint.out ? addDays(stint.out, -1) : scheduleYearLastDay(year);
      let from = active.anchor <= iso ? active.anchor : iso;
      let to = active.anchor <= iso ? iso : active.anchor;
      if (from < stint.from) from = stint.from;
      if (to > lastInclusive) to = lastInclusive;
      if (to < from) to = from;
      dragRef.current = { ...active, start: from, end: to, moved: true };
      setDraft({ personId, start: from, end: to, mode: "return" });
      autoScrollToward(iso);
      return;
    }

    // Planned arrival: drag either edge  -  grow the current window (before Arrival and into stay).
    if (active.mode === "arrival") {
      const person = peopleById.get(personId);
      const stint =
        person && active.stayFrom
          ? (person.stints || []).find((row) => row.from === active.stayFrom) || null
          : person
            ? stayForArrivalGesture(person, active.anchor)
            : null;
      if (!stint) return;
      const lo = active.start <= active.end ? active.start : active.end;
      const hi = active.start <= active.end ? active.end : active.start;
      const expanded = orderedRange(iso < lo ? iso : lo, iso > hi ? iso : hi);
      const window = clampArrivalWindow(stint, expanded.from, expanded.to);
      dragRef.current = {
        ...active,
        start: window.start,
        end: window.through,
        moved: true,
        stayFrom: stint.from,
      };
      setDraft({
        personId,
        start: window.start,
        end: window.through,
        mode: "arrival",
        stayFrom: stint.from,
      });
      autoScrollToward(iso);
      return;
    }

    // Stay drag: grab the first box to move the IN, anywhere else to move the OUT.
    // Both go either way (earlier or later).
    if (active.mode === "open" || active.mode === "extend" || active.mode === "moveIn") {
      const person = peopleById.get(personId);
      const stint = person ? stintCovering(person, active.anchor) : null;
      if (iso === active.anchor && active.mode === "open") return;
      const currentLast = stint ? (stint.out ? addDays(stint.out, -1) : scheduleYearLastDay(year)) : "";
      const grabIn =
        active.mode === "moveIn" || (active.mode === "open" && Boolean(stint) && active.anchor === stint!.from && currentLast !== stint!.from);
      if (!stint || (grabIn ? !onMoveStayIn : !onExtendStay)) {
        dragRef.current = { ...active, moved: true };
        return;
      }
      if (grabIn) {
        let start = iso > currentLast ? currentLast : iso;
        if (start < stint.from) {
          // Earlier: stop at the day after the previous stay.
          let ok = stint.from;
          for (let d = addDays(stint.from, -1); d >= start; d = addDays(d, -1)) {
            if (siteOnDay(person!, d)) break;
            ok = d;
          }
          start = ok;
        }
        dragRef.current = { personId, anchor: active.anchor, start, end: currentLast, mode: "moveIn", moved: true, stayFrom: stint.from };
        setDraft({ personId, start, end: currentLast, mode: "moveIn", stayFrom: stint.from });
        autoScrollToward(iso);
        return;
      }
      let end = iso < stint.from ? stint.from : iso;
      if (end > currentLast) {
        // Later: stop before the next stay.
        let ok = currentLast;
        for (let d = addDays(currentLast, 1); d <= end; d = addDays(d, 1)) {
          if (siteOnDay(person!, d) && !(stint.from <= d && (!stint.out || d < stint.out))) break;
          ok = d;
        }
        end = ok;
      }
      end = clampPlaceRange(stint.from, end).to;
      dragRef.current = {
        personId,
        anchor: active.anchor,
        start: stint.from,
        end,
        mode: "extend",
        moved: true,
        stayFrom: stint.from,
      };
      setDraft({ personId, start: stint.from, end, mode: "extend", stayFrom: stint.from });
      autoScrollToward(iso);
      return;
    }

    const person = peopleById.get(personId);
    if (!person) return;
    let range = clampPlaceRange(active.anchor, iso);
    const travelBrush = paintBrushRef.current.kind === "travel";
    const outAnchor = travelBrush && isInclusiveOutDay(person, active.anchor);
    // Don't paint through an existing stay, stop before the conflict.
    // Travel from OUT may include that OUT day, then empty days after.
    if (overlapMessage(person, range.from, range.to)) {
      const forward = iso >= active.anchor;
      if (forward) {
        let end = active.anchor;
        for (let d = active.anchor; d <= range.to; d = addDays(d, 1)) {
          if (siteOnDay(person, d)) {
            if (outAnchor && d === active.anchor) {
              end = d;
              continue;
            }
            break;
          }
          end = d;
        }
        range = { from: active.anchor, to: end };
      } else {
        let start = active.anchor;
        for (let d = active.anchor; d >= range.from; d = addDays(d, -1)) {
          if (siteOnDay(person, d)) {
            if (outAnchor && d === active.anchor) {
              start = d;
              continue;
            }
            break;
          }
          start = d;
        }
        range = { from: start, to: active.anchor };
      }
    }
    dragRef.current = { ...active, start: range.from, end: range.to, moved: true };
    setDraft({ personId, start: range.from, end: range.to, mode: "place" });
    autoScrollToward(iso);
  }
  moveDragRef.current = moveDrag;

  const paintOverlay =
    draft && (draft.mode === "place" || draft.mode === "extend" || draft.mode === "moveIn")
      ? draft
      : pendingPlace
        ? {
            personId: pendingPlace.personId,
            start: pendingPlace.start,
            end: pendingPlace.end,
            mode: "place" as const,
          }
        : null;
  const draftDays =
    paintOverlay && (paintOverlay.mode === "place" || paintOverlay.mode === "extend" || paintOverlay.mode === "moveIn")
      ? daysBetween(
          orderedRange(paintOverlay.start, paintOverlay.end).from,
          orderedRange(paintOverlay.start, paintOverlay.end).to,
        ) + 1
      : null;

  const menuOps = cellMenu ? opsFor(opsBook, cellMenu.personId) : null;
  const menuHasReturn =
    Boolean(cellMenu && menuOps && showReturnWindow(menuOps, cellMenu.iso));

  return (
    <section className="min-w-0 overflow-clip rounded-2xl border border-border bg-card">
      <div className="border-b border-border px-2 py-2 sm:px-4 sm:py-3">
        {flash || pickStayOut ? (
          // Floating, so the rows never jump under the mouse after an action.
          <p
            role="status"
            className="pointer-events-none fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-1/2 z-50 max-w-[calc(100vw-2rem)] -translate-x-1/2 truncate rounded-full bg-stone-900 px-4 py-2 text-sm font-medium text-white shadow-lg tabular-nums sm:bottom-6"
          >
            {flash || "Click the new last day on site · Esc to cancel"}
          </p>
        ) : null}
        {/* Phones: colour key scrolls sideways on one line, View / Edit stays on the right. */}
        <div className="flex flex-nowrap items-center gap-2 text-xs sm:flex-wrap sm:text-[0.8125rem]">
          <div
            className={cn(
              "flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto [scrollbar-width:none] sm:flex-none sm:flex-wrap sm:gap-2 sm:overflow-visible [&::-webkit-scrollbar]:hidden",
              !canEdit && "pointer-events-none opacity-50",
            )}
          >
            {siteList.map((site) => {
              const active = paintBrush.kind === "site" && paintBrush.code === site.code;
              const tone = siteColour(site);
              return (
                <button
                  key={site.code}
                  type="button"
                  disabled={!canEdit}
                  title={site.code}
                  onClick={() => setPaintBrush({ kind: "site", code: site.code })}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 font-semibold transition-colors sm:px-2.5",
                    active
                      ? cn(tone.chip, "border-transparent ring-2 ring-inset ring-black/10")
                      : "border-border bg-card text-muted-foreground hover:bg-muted",
                  )}
                >
                  <span className={cn("size-2.5 rounded-sm", tone.swatch)} aria-hidden />
                  {site.code}
                </button>
              );
            })}
            <button
              type="button"
              disabled={!canEdit}
              title="Planned arrival  -  paint a window before and/or after Arrival (drag either way); Confirm locks the day"
              onClick={() => setPaintBrush({ kind: "arrival" })}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 font-semibold transition-colors sm:px-2.5",
                paintBrush.kind === "arrival"
                  ? "border-stone-500 bg-stone-100 text-stone-900 ring-2 ring-inset ring-stone-500/40"
                  : "border-border bg-card text-muted-foreground hover:bg-muted",
              )}
            >
              <span
                className="size-2.5 rounded-sm border border-dashed border-stone-700 bg-[repeating-linear-gradient(-45deg,transparent,transparent_1px,rgba(0,0,0,0.25)_1px,rgba(0,0,0,0.25)_2px)]"
                aria-hidden
              />
              Arrival
            </button>
            <button
              type="button"
              disabled={!canEdit}
              title="Return  -  paint yellow booking window on stay days"
              onClick={() => setPaintBrush({ kind: "return" })}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 font-semibold transition-colors sm:px-2.5",
                paintBrush.kind === "return"
                  ? "border-amber-400 bg-amber-100 text-amber-950 ring-2 ring-inset ring-amber-500/40"
                  : "border-border bg-card text-muted-foreground hover:bg-muted",
              )}
            >
              <span className="size-2.5 rounded-sm bg-[#FFD600]" aria-hidden />
              Return
            </button>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <div
              className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5"
              role="group"
              aria-label="Calendar mode"
            >
              <button
                type="button"
                title="Browse the schedule. Editing is off." aria-label="View"
                onClick={() => onInteractionModeChange?.("view")}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors",
                  !canEdit ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Eye className="size-3.5" aria-hidden />
                <span className="hidden min-[400px]:inline">View</span>
              </button>
              <button
                type="button"
                title="Edit stays and plan travel from the coloured days" aria-label="Edit"
                onClick={() => {
                  setPaintBrush(defaultSiteBrush());
                  onInteractionModeChange?.("edit");
                }}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors",
                  canEdit ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Pencil className="size-3.5" aria-hidden />
                <span className="hidden min-[400px]:inline">Edit</span>
              </button>
            </div>
            {canEdit ? (
              <button
                type="button"
                title="Schedule several people at once"
                onClick={() => setMultiOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input bg-card px-2.5 text-xs font-semibold hover:bg-muted"
              >
                <Users className="size-3.5" aria-hidden />
                <span className="hidden min-[400px]:inline">Add multiple</span>
              </button>
            ) : null}
            {canEdit && onTryPerson ? (
              <button
                type="button"
                title="Add a draft person to the schedule"
                onClick={() => {
                  setTryOpen((open) => !open);
                  setTryDraft({ name: "", role: "Labourer" });
                }}
                className="hidden h-8 sm:inline-flex items-center rounded-lg border border-input bg-card px-2.5 text-xs font-semibold hover:bg-muted"
              >
                Add draft
              </button>
            ) : null}
            {canEdit ? <CrewUndoButton className="h-8" /> : null}
          </div>
        </div>
        {canEdit && tryOpen && onTryPerson ? (
          <div className="mt-2 flex flex-wrap items-end gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-3 py-2.5">
            <label className="grid gap-1 text-xs text-muted-foreground">
              <span>Name</span>
              <input
                value={tryDraft.name}
                onChange={(event) => setTryDraft((current) => ({ ...current, name: event.target.value }))}
                placeholder="John"
                className="h-8 w-44 rounded-lg border border-input bg-card px-2 text-sm text-foreground"
                autoFocus
              />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              <span>Role</span>
              <input
                value={tryDraft.role}
                onChange={(event) => setTryDraft((current) => ({ ...current, role: event.target.value }))}
                list="crew-try-roles"
                className="h-8 w-36 rounded-lg border border-input bg-card px-2 text-sm text-foreground"
              />
              <datalist id="crew-try-roles">
                {(CREW_ROLE_ORDER as readonly string[]).map((role) => (
                  <option key={role} value={role} />
                ))}
              </datalist>
            </label>
            <button
              type="button"
              onClick={() => {
                const name = tryDraft.name.trim();
                if (!name) return;
                const id = onTryPerson({ name, role: tryDraft.role.trim() || "Labourer" });
                setTryOpen(false);
                setTryDraft({ name: "", role: "Labourer" });
                showFlash(id ? `Draft · ${name}` : `Draft · ${name}`);
              }}
              className="h-8 rounded-lg bg-stone-900 px-3 text-xs font-semibold text-white hover:opacity-90"
            >
              Add draft
            </button>
            <button
              type="button"
              onClick={() => setTryOpen(false)}
              className="h-8 rounded-lg border border-input px-3 text-xs font-medium hover:bg-muted"
            >
              Cancel
            </button>
          </div>
        ) : null}
      </div>

      {/* Short pane: headers stay put, crew scrolls up and down, days scroll left and right on this pane. */}
      <div ref={pageBlockRef} className="crew-calendar-pane flex min-h-[36rem] min-w-0">
        <div className="flex min-h-0 w-full">
          <div
            className="flex min-h-0 shrink-0 flex-col overflow-hidden border-r border-border"
            style={{ width: `${listColRem}rem` }}
          >
            <div className="relative z-30 shrink-0 border-b border-border bg-card">
              {listHeader}
            </div>
            <div
              ref={leftScrollRef}
              className="crew-names-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
              onScroll={() => {
                const left = leftScrollRef.current;
                const main = mainScrollRef.current;
                if (!left || !main || scrollLock.current === "main") return;
                if (Math.abs(main.scrollTop - left.scrollTop) <= 1) return;
                scrollLock.current = "left";
                main.scrollTop = left.scrollTop;
                scrollLock.current = null;
              }}
            >
            {groups.length === 0 ? (
              <p className="px-3 py-8 text-sm text-muted-foreground">No crew.</p>
            ) : (
              groups.map((group, groupIndex) => {
                const visiblePeople = group.people.filter((person) => !hiddenIdSet.has(person.id));
                const hiddenInRole = (hiddenPeople || []).filter(
                  (row) =>
                    normalizeRole(row.role || "") === group.role ||
                    (!row.role && group.people.some((person) => person.id === row.id && hiddenIdSet.has(row.id))),
                );
                return (
                  <div key={`list-${group.role}`}>
                    <div className="sticky top-0 z-20 h-10">
                      <CrewRoleHeader
                        role={roleSectionTitle(group.role)}
                        count={visiblePeople.length}
                        spaced={false}
                        className={cn(
                          "h-10 border-y border-slate-300 bg-slate-200 px-3 py-0 shadow-sm",
                          groupIndex > 0 && "border-t-2",
                        )}
                        onContextMenu={
                          onHidePerson || (hiddenInRole.length && onShowPerson)
                            ? (event) => {
                                event.preventDefault();
                                closeCellMenu();
                                setRoleHiddenOpen(null);
                                setRowMenu({
                                  kind: "role",
                                  role: group.role,
                                  x: event.clientX,
                                  y: event.clientY,
                                  canHide: Boolean(onHidePerson && visiblePeople.length),
                                  canUnhide: Boolean(onShowPerson && hiddenInRole.length),
                                  personIds: visiblePeople.map((p) => p.id),
                                  hiddenPeople: hiddenInRole.map((p) => ({ id: p.id, name: p.name })),
                                });
                              }
                            : undefined
                        }
                        trailing={
                          <div className="flex items-center gap-1.5">
                            {canEdit && onAddUnderRole ? (
                              <button
                                type="button"
                                title={`Add someone under ${roleSectionTitle(group.role)}`}
                                aria-label={`Add under ${roleSectionTitle(group.role)}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onAddUnderRole(group.role);
                                }}
                                className="inline-flex size-7 items-center justify-center rounded-md bg-slate-300/70 text-slate-800 hover:bg-slate-300"
                              >
                                <Plus className="size-3.5" aria-hidden />
                              </button>
                            ) : null}
                            {hiddenInRole.length && onShowPerson ? (
                              <div className="relative">
                                <button
                                  type="button"
                                  title={`${hiddenInRole.length} hidden in ${roleSectionTitle(group.role)}`}
                                  aria-expanded={roleHiddenOpen === group.role}
                                  aria-haspopup="menu"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setRowMenu(null);
                                    closeCellMenu();
                                    hiddenMenuBtnRef.current = event.currentTarget;
                                    setRoleHiddenOpen((open) => (open === group.role ? null : group.role));
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md bg-slate-300/70 px-1.5 py-0.5 text-xs font-semibold text-slate-800 hover:bg-slate-300"
                                >
                                  <Eye className="size-3" aria-hidden />
                                  {hiddenInRole.length} hidden
                                  <ChevronDown
                                    className={cn(
                                      "size-3 transition-transform",
                                      roleHiddenOpen === group.role && "rotate-180",
                                    )}
                                    aria-hidden
                                  />
                                </button>
                              </div>
                            ) : null}
                          </div>
                        }
                      />
                    </div>
                    {visiblePeople.map((person) => {
                      const category = crewCategoryFor(person);
                      return (
                        <div
                          key={`${person.id}::${group.role}`}
                          className="flex h-11 items-stretch bg-card"
                        >
                          <div
                            className={cn("flex items-center overflow-hidden border-r border-border px-1.5", phone && "hidden")}
                            style={{ width: `${typeColRem}rem` }}
                            title={
                              category === "Subcontractor"
                                ? "Subcontractor (Gemtec)"
                                : category === "Local"
                                  ? "Local"
                                  : category === "Temporary"
                                    ? "Temporary"
                                    : "Regular"
                            }
                          >
                            <span
                              className={cn(
                                "block w-full truncate text-sm font-medium leading-tight tracking-wide uppercase",
                                category === "Local"
                                  ? "text-teal-800"
                                  : category === "Subcontractor"
                                    ? "text-amber-800"
                                    : category === "Temporary"
                                      ? "text-stone-700"
                                      : "text-blue-700",
                              )}
                            >
                              {crewCategoryLabel(category)}
                            </span>
                          </div>
                          <div
                            className="flex min-w-0 flex-1 items-center py-1 pr-1 pl-1"
                            onContextMenu={(event) => {
                              if (!onHidePerson) return;
                              event.preventDefault();
                              closeCellMenu();
                              setRoleHiddenOpen(null);
                              setRowMenu({
                                kind: "person",
                                personId: person.id,
                                personName: person.name,
                                sectionRole: group.role,
                                x: event.clientX,
                                y: event.clientY,
                              });
                            }}
                          >
                            <button
                              type="button"
                              onClick={() => onOpen(person.id)}
                              className="min-w-0 flex-1 px-1.5 py-1 text-left hover:bg-muted/40"
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate text-sm font-medium">{person.name}</span>
                                {person.provisional ? (
                                  <span className="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 text-[0.625rem] font-semibold tracking-wide text-muted-foreground uppercase">
                                    Draft
                                  </span>
                                ) : null}
                              </span>
                              {(person.roles?.length ?? 0) > 1 ? (
                                <span className="block truncate text-xs text-muted-foreground">
                                  {roleLabel(person)}
                                </span>
                              ) : null}
                            </button>
                            {person.provisional && (onCommitProvisional || onDiscardProvisional) ? (
                              <div className="flex shrink-0 items-center gap-1 pr-1">
                                {onCommitProvisional ? (
                                  <button
                                    type="button"
                                    title="Keep this person on the roster"
                                    onClick={() => {
                                      onCommitProvisional(person.id);
                                      showFlash(`Saved · ${person.name}`);
                                    }}
                                    className="h-7 rounded-md border border-input bg-card px-2 text-xs font-semibold hover:bg-muted"
                                  >
                                    Save
                                  </button>
                                ) : null}
                                {onDiscardProvisional ? (
                                  <button
                                    type="button"
                                    title="Remove draft and placements"
                                    onClick={() => {
                                      const hasPlans = Boolean(
                                        roster?.rotationPlans?.[person.id]?.length,
                                      );
                                      setConfirmAsk({
                                        title: `Discard ${person.name}?`,
                                        message: hasPlans
                                          ? "This removes the draft and their placements."
                                          : undefined,
                                        confirmLabel: "Discard",
                                        onConfirm: () => {
                                          onDiscardProvisional(person.id);
                                          showFlash(`Discarded · ${person.name}`);
                                        },
                                      });
                                    }}
                                    className="h-7 rounded-md border border-rose-200 bg-rose-50 px-2 text-xs font-semibold text-rose-900 hover:bg-rose-100"
                                  >
                                    Discard
                                  </button>
                                ) : null}
                              </div>
                            ) : onHidePerson ? (
                              <button
                                type="button"
                                title={`Hide ${person.name}`}
                                aria-label={`Hide ${person.name}`}
                                onClick={() => {
                                  onHidePerson(person.id, group.role);
                                  showFlash(`Hidden · ${person.name}`);
                                }}
                                className="hidden shrink-0 rounded-md sm:block p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                <EyeOff className="size-3.5" />
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
            {seeMoreCount ? (
              <div className="border-t border-border">
                <button
                  type="button"
                  aria-expanded={seeMoreOpen}
                  onClick={() => setSeeMoreOpen((open) => !open)}
                  className="flex h-10 w-full items-center gap-2 px-3 text-left text-sm font-semibold text-foreground hover:bg-muted/50"
                >
                  {seeMoreOpen ? (
                    <ChevronDown className="size-3.5 shrink-0" aria-hidden />
                  ) : (
                    <ChevronRight className="size-3.5 shrink-0" aria-hidden />
                  )}
                  See more
                  <span className="font-medium text-muted-foreground">({seeMoreCount})</span>
                </button>
                {seeMoreOpen
                  ? seeMoreGroups.map((group, groupIndex) => (
                      <div key={`see-more-list-${group.role}`}>
                        <div className="sticky top-0 z-10 h-10">
                          <CrewRoleHeader
                            role={roleSectionTitle(group.role)}
                            count={group.people.length}
                            spaced={false}
                            className={cn(
                              "h-10 border-y border-slate-300 bg-slate-200 px-3 py-0 shadow-sm",
                              groupIndex > 0 && "border-t-2",
                            )}
                          />
                        </div>
                        {group.people.map((person) => {
                          const category = crewCategoryFor(person);
                          const status = roster
                            ? employmentStatusLabel(employmentStatusFor(roster, person.id))
                            : "Inactive";
                          return (
                            <div
                              key={`see-more-${person.id}`}
                              className="flex h-11 items-stretch bg-card"
                            >
                              <div
                                className={cn(
                                  "flex items-center overflow-hidden border-r border-border px-1.5",
                                  phone && "hidden",
                                )}
                                style={{ width: `${typeColRem}rem` }}
                              >
                                <span
                                  className={cn(
                                    "block w-full truncate text-sm font-medium leading-tight tracking-wide uppercase",
                                    category === "Local"
                                      ? "text-teal-800"
                                      : category === "Subcontractor"
                                        ? "text-amber-800"
                                        : category === "Temporary"
                                          ? "text-stone-700"
                                          : "text-blue-700",
                                  )}
                                >
                                  {crewCategoryLabel(category)}
                                </span>
                              </div>
                              <div className="flex min-w-0 flex-1 items-center py-1 pr-1 pl-1">
                                <button
                                  type="button"
                                  onClick={() => onOpen(person.id)}
                                  className="min-w-0 flex-1 px-1.5 py-1 text-left hover:bg-muted/40"
                                >
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    <span className="truncate text-sm font-medium">{person.name}</span>
                                    <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[0.625rem] font-semibold text-muted-foreground">
                                      {status}
                                    </span>
                                  </span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ))
                  : null}
              </div>
            ) : null}
            </div>
            {/* Matches the sideways bar under the days, so the last name lines up with the last row. */}
            <div aria-hidden className="h-3 shrink-0" />
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            ref={dayHeadScrollRef}
            className="crew-days-head relative z-30 shrink-0 border-b border-border bg-card"
            style={{ paddingRight: vScrollbarPx }}
          >
            {daysHeader}
          </div>
          <div
            ref={mainScrollRef}
            className="crew-days-body min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto"
            onScroll={() => {
              const main = mainScrollRef.current;
              if (!main) return;
              pinnedScrollLeft.current = main.scrollLeft;
              syncDayHead(main.scrollLeft);
              const bar = hScrollRef.current;
              if (bar && Math.abs(bar.scrollLeft - main.scrollLeft) > 1) bar.scrollLeft = main.scrollLeft;
              const left = leftScrollRef.current;
              if (left && scrollLock.current !== "left" && Math.abs(left.scrollTop - main.scrollTop) > 1) {
                scrollLock.current = "main";
                left.scrollTop = main.scrollTop;
                scrollLock.current = null;
              }
              refreshDayWindow();
            }}
          >
          <div className="relative">
          {/* Month rule: one straight blue line from the header to the bottom, over rows and role bars.
              Laid out on the same grid columns as the day boxes so it lines up at any zoom. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 z-[25] grid"
            style={{ width: daysTrackWidth, gridTemplateColumns: dayTracks }}
          >
            {monthBands.map((band) =>
              band.startIndex > 0 ? (
                <div
                  key={`rule-${band.key}`}
                  data-month-rule
                  className="h-full w-px bg-primary"
                  style={{ gridColumn: band.startIndex + 1, gridRow: 1 }}
                />
              ) : null,
            )}
          </div>
          {groups.length === 0 ? (
            <p className="px-4 py-8 text-sm text-muted-foreground">No crew match these filters.</p>
          ) : (
            groups.map((group, groupIndex) => {
              const visiblePeople = group.people.filter((person) => !hiddenIdSet.has(person.id));
              return (
              <div key={`days-${group.role}`}>
                <div
                  className={cn(
                    "sticky top-0 z-20 h-10 border-y border-slate-300 bg-slate-200",
                    groupIndex > 0 && "border-t-2",
                  )}
                  style={{ width: daysTrackWidth, minWidth: daysTrackWidth }}
                  aria-hidden
                />
                {visiblePeople.map((person) => (
                  <MonthRow
                    key={`${person.id}::${group.role}`}
                    person={person}
                    opsEntry={opsBook[person.id]}
                    draft={paintOverlay?.personId === person.id ? paintOverlay : null}
                    stopoverBook={stopoverBook}
                    flightBook={flightBook}
                    roster={roster}
                    travelHubs={travelHubs}
                    siteList={siteList}
                    paintBrush={
                      pendingPlace && pendingPlace.personId === person.id && !draft
                        ? { kind: "site", code: pendingPlace.siteCode }
                        : paintBrush
                    }
                    canEdit={canEdit}
                    year={year}
                    dayMeta={visibleDayMeta}
                    gridColumns={visibleDayColumns}
                    daysTrackWidth={daysTrackWidth}
                    dayColRem={dayColRem}
                    padStartRem={padStartRem}
                    padEndRem={padEndRem}
                    actions={rowActions}
                  />
                ))}
              </div>
              );
            })
          )}
          {seeMoreCount ? (
            <div>
              <div
                className="h-10 border-y border-border bg-card"
                style={{ width: daysTrackWidth, minWidth: daysTrackWidth }}
                aria-hidden
              />
              {seeMoreOpen
                ? seeMoreGroups.map((group, groupIndex) => (
                    <div key={`see-more-days-${group.role}`}>
                      <div
                        className={cn(
                          "h-10 border-y border-slate-300 bg-slate-200",
                          groupIndex > 0 && "border-t-2",
                        )}
                        style={{ width: daysTrackWidth, minWidth: daysTrackWidth }}
                        aria-hidden
                      />
                      {group.people.map((person) => (
                        <MonthRow
                          key={`see-more-days-${person.id}`}
                          person={person}
                          opsEntry={opsBook[person.id]}
                          draft={paintOverlay?.personId === person.id ? paintOverlay : null}
                          stopoverBook={stopoverBook}
                          flightBook={flightBook}
                          roster={roster}
                          travelHubs={travelHubs}
                          siteList={siteList}
                          paintBrush={
                            pendingPlace && pendingPlace.personId === person.id && !draft
                              ? { kind: "site", code: pendingPlace.siteCode }
                              : paintBrush
                          }
                          canEdit={canEdit}
                          year={year}
                          dayMeta={visibleDayMeta}
                          gridColumns={visibleDayColumns}
                          daysTrackWidth={daysTrackWidth}
                          dayColRem={dayColRem}
                          padStartRem={padStartRem}
                          padEndRem={padEndRem}
                          actions={rowActions}
                        />
                      ))}
                    </div>
                  ))
                : null}
            </div>
          ) : null}
          </div>
          </div>
          <div
            ref={hScrollRef}
            className="crew-days-xbar h-3 shrink-0 overflow-x-auto overflow-y-hidden"
            onScroll={() => {
              const bar = hScrollRef.current;
              const main = mainScrollRef.current;
              if (!bar || !main || Math.abs(main.scrollLeft - bar.scrollLeft) <= 1) return;
              pinnedScrollLeft.current = bar.scrollLeft;
              main.scrollLeft = bar.scrollLeft;
              syncDayHead(bar.scrollLeft);
              refreshDayWindow();
            }}
          >
            <div aria-hidden style={{ width: daysTrackWidth, height: 1 }} />
          </div>
          </div>
        </div>
      </div>

      {roleHiddenOpen && onShowPerson && openHiddenPeople.length
        ? createPortal(
            <>
              <button
                type="button"
                aria-label="Close hidden list"
                className="fixed inset-0 z-[79] cursor-default"
                onClick={() => setRoleHiddenOpen(null)}
              />
              <div
                ref={hiddenMenuRef}
                role="menu"
                className="fixed z-[80] flex w-56 flex-col overflow-hidden rounded-xl border border-border bg-card p-1 shadow-xl"
                style={{
                  top: hiddenMenuBox?.top ?? -9999,
                  left: hiddenMenuBox?.left ?? -9999,
                  maxHeight: hiddenMenuBox?.maxHeight,
                  visibility: hiddenMenuBox ? "visible" : "hidden",
                }}
              >
                <p className="shrink-0 px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Hidden · {roleSectionTitle(roleHiddenOpen)}
                </p>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {openHiddenPeople.map((person) => (
                    <button
                      key={person.id}
                      type="button"
                      role="menuitem"
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium hover:bg-muted"
                      onClick={() => {
                        onShowPerson(person.id, roleHiddenOpen);
                        showFlash(`Shown · ${person.name}`);
                        if (openHiddenPeople.length <= 1) setRoleHiddenOpen(null);
                      }}
                    >
                      <Eye className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 truncate">{person.name}</span>
                    </button>
                  ))}
                </div>
                {openHiddenPeople.length > 1 ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="mt-0.5 flex w-full shrink-0 items-center rounded-lg px-2.5 py-2 text-left text-sm font-medium text-primary hover:bg-muted"
                    onClick={() => {
                      openHiddenPeople.forEach((person) => onShowPerson(person.id, roleHiddenOpen));
                      setRoleHiddenOpen(null);
                      showFlash(
                        `Unhidden · ${openHiddenPeople.length} ${roleSectionTitle(roleHiddenOpen)}`,
                      );
                    }}
                  >
                    Show all {openHiddenPeople.length}
                  </button>
                ) : null}
              </div>
            </>,
            document.body,
          )
        : null}

      {rowMenu ? (
        <div
          className="fixed inset-0 z-50"
          onClick={() => setRowMenu(null)}
          onContextMenu={(event) => {
            event.preventDefault();
            setRowMenu(null);
          }}
        >
          <div
            role="menu"
            className="absolute w-[min(16rem,calc(100vw-1rem))] overflow-hidden rounded-2xl border border-stone-300/90 bg-stone-50 p-1.5 shadow-[0_18px_40px_-12px_rgba(28,25,23,0.35)] ring-1 ring-black/5"
            style={{
              left: Math.min(rowMenu.x, typeof window !== "undefined" ? window.innerWidth - 280 : rowMenu.x),
              top: Math.min(
                rowMenu.y,
                typeof window !== "undefined"
                  ? window.innerHeight - (rowMenu.kind === "role" ? 320 : 120)
                  : rowMenu.y,
              ),
            }}
            onClick={(event) => event.stopPropagation()}
          >
            {rowMenu.kind === "person" ? (
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium text-stone-800 transition hover:bg-white hover:shadow-sm"
                onClick={() => {
                  onHidePerson?.(rowMenu.personId, rowMenu.sectionRole);
                  setRowMenu(null);
                  showFlash(`Hidden · ${rowMenu.personName}`);
                }}
              >
                Hide row
              </button>
            ) : (
              <>
                {rowMenu.canHide ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                    onClick={() => {
                      rowMenu.personIds.forEach((id) => onHidePerson?.(id, rowMenu.role));
                      setRowMenu(null);
                      showFlash(`Hidden · ${roleSectionTitle(rowMenu.role)}`);
                    }}
                  >
                    Hide {roleSectionTitle(rowMenu.role)}
                  </button>
                ) : null}
                {rowMenu.canUnhide ? (
                  <>
                    <div className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Unhide one
                    </div>
                    <div className="max-h-48 overflow-y-auto">
                      {rowMenu.hiddenPeople.map((person) => (
                        <button
                          key={person.id}
                          type="button"
                          role="menuitem"
                          className="flex w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted"
                          onClick={() => {
                            onShowPerson?.(person.id, rowMenu.role);
                            setRowMenu(null);
                            showFlash(`Shown · ${person.name}`);
                          }}
                        >
                          {person.name}
                        </button>
                      ))}
                    </div>
                    {rowMenu.hiddenPeople.length > 1 ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="flex w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium text-primary hover:bg-muted"
                        onClick={() => {
                          rowMenu.hiddenPeople.forEach((person) =>
                            onShowPerson?.(person.id, rowMenu.role),
                          );
                          setRowMenu(null);
                          showFlash(`Unhidden · ${rowMenu.hiddenPeople.length} ${roleSectionTitle(rowMenu.role)}`);
                        }}
                      >
                        Unhide all {rowMenu.hiddenPeople.length}
                      </button>
                    ) : null}
                  </>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}

      {cellMenu ? (
        <div
          className="fixed inset-0 z-50"
          onClick={() => closeCellMenu()}
          onContextMenu={(event) => {
            event.preventDefault();
            closeCellMenu();
          }}
        >
          <div
            ref={cellMenuRef}
            role="menu"
            className="absolute w-[16rem] overflow-visible rounded-xl border border-border bg-card shadow-md"
            style={{
              left: Math.min(cellMenu.x, typeof window !== "undefined" ? window.innerWidth - 280 : cellMenu.x),
              top: Math.min(cellMenu.y, typeof window !== "undefined" ? window.innerHeight - 300 : cellMenu.y),
            }}
            onClick={(event) => event.stopPropagation()}
          >
            {(() => {
              // Explorer-style: icon + label, chevron for folders.
              const row =
                "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] text-foreground transition hover:bg-muted/60";
              const person = peopleById.get(cellMenu.personId);
              const stint = person ? stayForCellMenu(person, cellMenu.iso) : null;
              const stayLast = stint ? stayLastInclusiveDay(stint, year) : null;
              const onStayDay = Boolean(
                stint && stayLast && cellMenu.iso >= stint.from && cellMenu.iso <= stayLast,
              );
              const isTentative = Boolean(stint && (stint.tentative || stint.unsure));
              const click = cellMenu.iso;
              const curStart =
                (stint && isTentative && tentativeArrivalFrom(stint)) || stint?.from || click;
              const curEnd =
                (stint && isTentative && tentativeArrivalThrough(stint)) || stint?.from || click;
              // Expand existing window, or seed from click ↔ Arrival  -  may start before Arrival.
              let applyStart = click < curStart ? click : curStart;
              let applyEnd = click > curEnd ? click : curEnd;
              if (stint && !isTentative) {
                applyStart = click < stint.from ? click : stint.from;
                applyEnd = click > stint.from ? click : stint.from;
              }
              if (stint) {
                const clamped = clampArrivalWindow(stint, applyStart, applyEnd);
                applyStart = clamped.start;
                applyEnd = clamped.through;
              }

              const lastInclusive = stayLast;
              const isIn = Boolean(stint && cellMenu.iso === stint.from);
              const isOut = Boolean(lastInclusive && cellMenu.iso === lastInclusive);
              const hasTravel =
                Boolean(stopoverBook && stopoverOnDay(stopoverBook, cellMenu.personId, cellMenu.iso)) ||
                Boolean(flightBook && bookingCoveringDay(flightBook, cellMenu.personId, cellMenu.iso));
              const startsHere = moveOnDay?.(cellMenu.personId, cellMenu.iso) ?? null;
              const menuStay = stayUnderCellMenu();
              const canWholeStay = Boolean(menuStay && (onSetStayNote || onSetRotationNote));
              const stayNoteText = menuStay?.note || "";
              const dayNotes = onSetDateNote
                ? dateNotesOn(roster, cellMenu.personId, cellMenu.iso)
                : [];

              const toggle = (id: string) => setMenuFlyout((cur) => (cur === id ? null : id));

              const Branch = ({
                id,
                label,
                icon,
                children,
              }: {
                id: string;
                label: string;
                icon: LucideIcon;
                children: ReactNode;
              }) => (
                <CellMenuFlyoutBranch
                  id={id}
                  label={label}
                  icon={icon}
                  open={menuFlyout === id}
                  rowClass={row}
                  onOpen={() => setMenuFlyout(id)}
                  onToggle={() => toggle(id)}
                >
                  {children}
                </CellMenuFlyoutBranch>
              );

              const Sub = ({
                label,
                onPick,
                icon: Icon,
                danger,
              }: {
                label: string;
                onPick: () => void;
                icon?: LucideIcon;
                danger?: boolean;
              }) => (
                <button
                  type="button"
                  role="menuitem"
                  className={cn(row, danger && "text-rose-800 hover:bg-rose-50")}
                  onClick={() => {
                    onPick();
                    closeCellMenu();
                  }}
                >
                  {Icon ? (
                    <Icon
                      className={cn(
                        "size-4 shrink-0",
                        danger ? "text-rose-700" : "text-muted-foreground",
                      )}
                      aria-hidden
                    />
                  ) : (
                    <span className="size-4 shrink-0" aria-hidden />
                  )}
                  <span className={cn("min-w-0 flex-1 truncate", danger && "font-medium")}>
                    {label}
                  </span>
                </button>
              );

              const Action = ({
                label,
                onPick,
                icon: Icon,
                danger,
              }: {
                label: string;
                onPick: () => void;
                icon: LucideIcon;
                danger?: boolean;
              }) => (
                <button
                  type="button"
                  role="menuitem"
                  className={cn(row, danger && "text-rose-800 hover:bg-rose-50")}
                  onMouseEnter={() => setMenuFlyout(null)}
                  onClick={onPick}
                >
                  <Icon
                    className={cn(
                      "size-4 shrink-0",
                      danger ? "text-rose-700" : "text-muted-foreground",
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
                </button>
              );

              if (dateNoteDraft && onSetDateNote) {
                return (
                  <div className="w-[16rem] p-2.5">
                    <DateNoteEditor
                      draft={dateNoteDraft}
                      onChange={setDateNoteDraft}
                      onCancel={() => {
                        setDateNoteDraft(null);
                        setMenuFlyout(null);
                      }}
                      stayRange={
                        canWholeStay && menuStay ? { from: menuStay.from, last: menuStay.last } : null
                      }
                      onSave={() => {
                        const trimmed = dateNoteDraft.note.trim();
                        if (dateNoteDraft.wholeStay && menuStay) {
                          saveWholeStayNote(trimmed, menuStay);
                          if (dateNoteDraft.id) {
                            onSetDateNote({ ...dateNoteDraft, note: "", personId: cellMenu.personId });
                          }
                          setDateNoteDraft(null);
                          closeCellMenu();
                          return;
                        }
                        if (dateNoteDraft.wasWholeStay && menuStay) saveWholeStayNote("", menuStay);
                        onSetDateNote({ ...dateNoteDraft, personId: cellMenu.personId });
                        showFlash(trimmed ? "Note saved" : "Note removed");
                        setDateNoteDraft(null);
                        closeCellMenu();
                      }}
                      onRemove={
                        dateNoteDraft.wasWholeStay
                          ? () => {
                              if (menuStay) saveWholeStayNote("", menuStay);
                              setDateNoteDraft(null);
                              closeCellMenu();
                            }
                          : dateNoteDraft.id
                            ? () => {
                                onSetDateNote({
                                  ...dateNoteDraft,
                                  note: "",
                                  personId: cellMenu.personId,
                                });
                                showFlash("Note removed");
                                setDateNoteDraft(null);
                                closeCellMenu();
                              }
                            : undefined
                      }
                    />
                  </div>
                );
              }

              const departurePlaces = (() => {
                const seen = new Set<string>();
                const rows: { code: string; name: string }[] = [];
                const push = (code: string, name?: string) => {
                  const c = code.trim().toUpperCase();
                  if (!c || seen.has(c)) return;
                  seen.add(c);
                  rows.push({ code: c, name: name || travelHubName(c, travelHubs) || c });
                };
                for (const hub of travelHubs) push(hub.code, hub.name);
                for (const site of siteList) push(site.code, site.name);
                return rows;
              })();

              const showAddStay = Boolean(canEdit && !cellMenu.hasSite && onAddRotation);
              const showTravel = Boolean(onApplyJourney && stint);
              const showArrivalWindow = Boolean(stint && (onSetStayTentative || onConfirmStayArrival));
              const showArrival = showArrivalWindow || showTravel;
              const showGoingHomeWindow = Boolean(cellMenu.hasSite || menuHasReturn);
              const showGoingHome = showGoingHomeWindow || showTravel;
              const showExtend = Boolean(stint && onExtendStay);
              const showClear = Boolean(
                cellMenu.hasSite &&
                  stint &&
                  (onClearStay || onClearStayBooking || onRemoveRotation),
              );
              const showNote = Boolean(onSetDateNote);
              const hasItemsBeforeNote =
                showAddStay || showArrival || showGoingHome || showExtend || showClear;
              const campChoices = (siteList.length ? siteList : DEFAULT_SITES).map((site) => ({
                code: site.code,
                name: site.name || site.code,
              }));
              const placeLabel = (place: { code: string; name: string }) =>
                place.name !== place.code ? `${place.code} · ${place.name}` : place.code;

              return (
                <>
                  <div className="border-b border-border px-3 py-2">
                    <p className="truncate text-sm font-medium">
                      {person?.name || "Crew"}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatMedium(cellMenu.iso)}
                      {stint?.site ? ` · ${stint.site}` : ""}
                    </p>
                  </div>
                  <div className="space-y-0.5 p-1.5">
                  {showAddStay ? (
                    <Branch id="add-stay" label="Add stay" icon={CalendarPlus}>
                        {campChoices.map((site) => (
                          <Sub
                            key={site.code}
                            icon={MapPin}
                            label={
                              site.name !== site.code
                                ? `${site.code} · ${site.name}`
                                : site.code
                            }
                            onPick={() => {
                              const from = cellMenu.iso;
                              const inclusiveTo = addDays(from, STANDARD_ROTATION_DAYS - 1);
                              placeStayNow(cellMenu.personId, from, inclusiveTo, site.code);
                            }}
                          />
                        ))}
                    </Branch>
                  ) : null}

                  {showArrival && stint ? (
                    <Branch id="arrival" label="Arriving at site" icon={PlaneLanding}>
                        {showArrivalWindow && isTentative && (onConfirmStayArrival || onSetStayTentative) ? (
                          <Sub
                            icon={Check}
                            label={`Confirm arrival · ${formatMedium(
                              stayLast && click > stayLast
                                ? stayLast
                                : click < addDays(stint.from, -PLANNED_ARRIVAL_LEAD_DAYS)
                                  ? stint.from
                                  : click,
                            )}`}
                            onPick={() => {
                              const earliest = addDays(stint.from, -PLANNED_ARRIVAL_LEAD_DAYS);
                              const confirmedIn =
                                click < earliest
                                  ? earliest
                                  : stayLast && click > stayLast
                                    ? stayLast
                                    : click;
                              if (onConfirmStayArrival) {
                                onConfirmStayArrival(cellMenu.personId, stint.from, confirmedIn);
                              } else if (onSetStayTentative) {
                                onSetStayTentative(cellMenu.personId, stint.from, false);
                              }
                              showFlash(`Confirmed · Arriving ${formatMedium(confirmedIn)}`);
                            }}
                          />
                        ) : null}
                        {showArrivalWindow && onSetStayTentative ? (
                          <Sub
                            icon={CalendarClock}
                            label={isTentative ? "Add day to window" : "Set arrival window"}
                            onPick={() => {
                              onSetStayTentative(cellMenu.personId, stint.from, {
                                through: applyEnd,
                                start: applyStart,
                              });
                              showFlash(
                                applyStart !== applyEnd
                                  ? `Arrival window · ${formatMedium(applyStart)} – ${formatMedium(applyEnd)}`
                                  : `Arrival window · ${formatMedium(applyStart)}`,
                              );
                            }}
                          />
                        ) : null}
                        {showArrivalWindow && isTentative && onSetStayTentative ? (
                          <Sub
                            icon={Eraser}
                            label="Clear arrival window"
                            danger
                            onPick={() => {
                              onSetStayTentative(cellMenu.personId, stint.from, false);
                              showFlash("Arrival window cleared");
                            }}
                          />
                        ) : null}
                        {showTravel ? (
                          <>
                            {showArrivalWindow ? (
                              <div className="mx-1 my-1 border-t border-border" role="separator" />
                            ) : null}
                            <p className="px-2.5 py-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
                              Coming from
                            </p>
                            {hasTravel ? (
                              <Sub
                                icon={Pencil}
                                label="Edit travel"
                                onPick={() => openTravelEditor(cellMenu.personId, cellMenu.iso)}
                              />
                            ) : null}
                            {departurePlaces.map((place) => (
                              <Sub
                                key={`in-${place.code}`}
                                icon={MapPin}
                                label={placeLabel(place)}
                                onPick={() =>
                                  // Arrival day so this always means “coming from”, not leaving.
                                  openDepartureFromPlace(
                                    cellMenu.personId,
                                    stint.from,
                                    place.code,
                                  )
                                }
                              />
                            ))}
                          </>
                        ) : null}
                    </Branch>
                  ) : null}

                  {showGoingHome ? (
                    <Branch id="departure" label="Departure from site" icon={PlaneTakeoff}>
                        {showGoingHomeWindow && cellMenu.hasSite ? (
                          <Sub
                            icon={CalendarRange}
                            label="Set departure window"
                            onPick={() => addReturnWindowAt(cellMenu.personId, cellMenu.iso)}
                          />
                        ) : null}
                        {stint && onExtendStay ? (
                          <Sub
                            icon={CalendarClock}
                            label={`Confirm leave · ${formatMedium(click)}`}
                            onPick={() => {
                              setStayLastInclusiveDay(cellMenu.personId, cellMenu.iso, stint.from);
                              closeCellMenu();
                            }}
                          />
                        ) : null}
                        {showGoingHomeWindow && menuHasReturn ? (
                          <Sub
                            icon={Eraser}
                            label="Clear departure window"
                            danger
                            onPick={() => {
                              onSetBookWindow(cellMenu.personId, (current) => ({
                                ...current,
                                returnBookFrom: null,
                                returnBookTo: null,
                                returnWindowPainted: false,
                                returnWindowCleared: true,
                                returnFlight:
                                  current.returnFlight === "booked" ||
                                  current.returnFlight === "confirmed"
                                    ? current.returnFlight
                                    : "not_started",
                              }));
                              showFlash("Departure window cleared");
                            }}
                          />
                        ) : null}
                        {showTravel ? (
                          <>
                            {showGoingHomeWindow || stint ? (
                              <div className="mx-1 my-1 border-t border-border" role="separator" />
                            ) : null}
                            <p className="px-2.5 py-1 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
                              Going to
                            </p>
                            {hasTravel ? (
                              <Sub
                                icon={Pencil}
                                label="Edit travel"
                                onPick={() => openTravelEditor(cellMenu.personId, cellMenu.iso)}
                              />
                            ) : null}
                            {departurePlaces.map((place) => (
                              <Sub
                                key={`home-${place.code}`}
                                icon={MapPin}
                                label={placeLabel(place)}
                                onPick={() =>
                                  openDepartureFromPlace(
                                    cellMenu.personId,
                                    // Last stay day so picker sets home destination.
                                    stayLast || cellMenu.iso,
                                    place.code,
                                  )
                                }
                              />
                            ))}
                            {startsHere && onMoveSite ? (
                              <Sub
                                icon={Eraser}
                                label={`Undo ${startsHere.fromSite} → ${startsHere.toSite}`}
                                onPick={() => {
                                  onMoveSite(cellMenu.personId, cellMenu.iso, null);
                                  showFlash("Transfer removed");
                                }}
                              />
                            ) : null}
                          </>
                        ) : null}
                    </Branch>
                  ) : null}

                  {showExtend && stint ? (
                    <>
                      {(showAddStay || showArrival || showGoingHome) ? (
                        <div className="mx-1 my-1.5 border-t border-border" role="separator" />
                      ) : null}
                      <Branch id="extend" label="Extend stay" icon={CalendarPlus}>
                        <ExtendStayDateForm
                          currentLast={stayLast}
                          minDate={stint.from}
                          onSet={(lastDay) => {
                            setStayLastInclusiveDay(cellMenu.personId, lastDay, stint.from);
                            closeCellMenu();
                          }}
                        />
                        <div className="mx-1 my-1 border-t border-border" role="separator" />
                        <Sub
                          icon={MousePointerClick}
                          label="Pick the day on the calendar"
                          onPick={() => {
                            setPickStayOut({ personId: cellMenu.personId, stintFrom: stint.from });
                            showFlash("Click the new last day · Esc to cancel");
                          }}
                        />
                      </Branch>
                    </>
                  ) : null}

                  {showClear && stint ? (
                    <Action
                      icon={Trash2}
                      label="Clear stay dates"
                      danger
                      onPick={() => {
                        const plan =
                          cellMenu.plan ||
                          (roster
                            ? findRotationPlanAt(roster, cellMenu.personId, stint.from)
                            : null);
                        const personId = cellMenu.personId;
                        const from = stint.from;
                        const out = stint.out;
                        const name = person?.name || "this person";
                        closeCellMenu();
                        setConfirmAsk({
                          title: `Remove stay dates for ${name}?`,
                          message: "The stay and its travel on these dates will be cleared.",
                          confirmLabel: "Remove stay",
                          onConfirm: () => {
                            if (onClearStay) {
                              onClearStay(personId, from, out, plan?.id);
                            } else {
                              if (onClearStayBooking) {
                                onClearStayBooking(personId, from, out);
                              }
                              if (plan?.id && onRemoveRotation) {
                                onRemoveRotation(personId, plan.id);
                              }
                            }
                            showFlash("Cleared stay dates");
                          },
                        });
                      }}
                    />
                  ) : null}

                  {showNote ? (
                    <>
                      {hasItemsBeforeNote ? (
                        <div className="mx-1 my-1.5 border-t border-border" role="separator" />
                      ) : null}
                      <Branch id="note" label="Operational note" icon={StickyNote}>
                        {stayNoteText && menuStay ? (
                          <Sub
                            icon={Pencil}
                            label="Edit stay note"
                            onPick={() => {
                              setDateNoteDraft({
                                from: menuStay.from,
                                to: menuStay.last,
                                note: stayNoteText,
                                wholeStay: true,
                                wasWholeStay: true,
                              });
                              setMenuFlyout(null);
                            }}
                          />
                        ) : null}
                        {dayNotes.map((noteRow) => (
                          <Sub
                            key={noteRow.id}
                            icon={Pencil}
                            label={`Edit · ${noteRow.note}`}
                            onPick={() => {
                              setDateNoteDraft({
                                id: noteRow.id,
                                from: noteRow.from,
                                to: noteRow.to,
                                note: noteRow.note,
                              });
                              setMenuFlyout(null);
                            }}
                          />
                        ))}
                        <Sub
                          icon={Plus}
                          label="Add note"
                          onPick={() => {
                            if (canWholeStay && menuStay) {
                              setDateNoteDraft({
                                from: menuStay.from,
                                to: menuStay.last,
                                note: "",
                                wholeStay: true,
                              });
                            } else {
                              setDateNoteDraft({
                                from: cellMenu.iso,
                                to: cellMenu.iso,
                                note: "",
                              });
                            }
                            setMenuFlyout(null);
                          }}
                        />
                      </Branch>
                    </>
                  ) : null}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      ) : null}

      {journeyPlanner && onApplyJourney ? (
        <CrewJourneyPlanner
          personName={journeyPlanner.personName}
          person={peopleById.get(journeyPlanner.personId)}
          initialDate={journeyPlanner.iso}
          initialEndDate={journeyPlanner.endIso}
          initialFrom={journeyPlanner.from}
          initialTo={journeyPlanner.to}
          initialDirection={journeyPlanner.direction}
          initialSite={journeyPlanner.site || undefined}
          initialStops={journeyPlanner.stops}
          initialOvernight={journeyPlanner.overnight}
          initialOvernightHub={journeyPlanner.overnightHub}
          initialNotes={journeyPlanner.notes}
          bookingId={journeyPlanner.bookingId}
          flightBook={flightBook}
          onClose={() => setJourneyPlanner(null)}
          onApply={(plan) => {
            onApplyJourney(journeyPlanner.personId, plan);
            // Travel from here → if To is a camp, move stay colour from the clicked day.
            if (journeyPlanner.applySiteMove && onMoveSite) {
              const lastTo = plan.segments[plan.segments.length - 1]?.toAirport || "";
              const camp =
                worksiteFromMark(lastTo) ||
                siteList.find((s) => s.code === lastTo.toUpperCase())?.code ||
                null;
              const person = peopleById.get(journeyPlanner.personId);
              const here = person ? siteOnDay(person, journeyPlanner.iso) : null;
              if (camp && camp !== here) {
                onMoveSite(journeyPlanner.personId, journeyPlanner.iso, camp);
              }
            }
            showFlash(`${plan.pathLabel} · ${formatMedium(plan.startDate)}`);
            setJourneyPlanner(null);
          }}
          onDelete={
            journeyPlanner.bookingId && onDeleteJourney
              ? () => {
                  onDeleteJourney(journeyPlanner.personId, journeyPlanner.bookingId!);
                  showFlash("Travel removed");
                  setJourneyPlanner(null);
                }
              : undefined
          }
        />
      ) : null}

      {canEdit && multiOpen ? (
        <CrewMultiSchedule
          people={rows.map((row) => row.person)}
          initialDate={today.startsWith(String(year)) ? today : `${year}-01-01`}
          onClose={() => setMultiOpen(false)}
          onApply={(batch: MultiScheduleRow[]) => {
            let placed = 0;
            for (const row of batch) {
              const person = peopleById.get(row.personId);
              if (!person) continue;
              const role =
                displayRoleByPersonId.get(row.personId) || normalizeRole(person.role) || "Labourer";
              // Departure is inclusive; roster `out` is exclusive.
              const out = addDays(row.to.slice(0, 10), 1);
              onAddRotation(row.personId, {
                site: row.site,
                from: row.from.slice(0, 10),
                out,
                role,
              });
              placed += 1;
            }
            setMultiOpen(false);
            if (placed) showFlash(`Placed ${placed} ${placed === 1 ? "person" : "people"}`);
          }}
        />
      ) : null}

      {canEdit && draft && draftDays != null && dragTip ? (
        <div
          className={cn(
            "pointer-events-none fixed z-50 rounded-xl px-3 py-2 text-white shadow-xl ring-1 ring-black/10",
            draftDays > STANDARD_ROTATION_DAYS ? "bg-amber-600" : "bg-stone-900",
          )}
          style={{
            left:
              typeof window !== "undefined" && dragTip.x + 240 > window.innerWidth
                ? Math.max(8, dragTip.x - 236)
                : dragTip.x + 16,
            top: Math.max(8, dragTip.y - 84),
          }}
        >
          <p className="text-lg font-bold leading-none tabular-nums">
            {draftDays}
            <span className="text-sm font-semibold opacity-80">
              {" "}
              / {dayCountLabel(STANDARD_ROTATION_DAYS)}
            </span>
          </p>
          <p className="mt-1 text-[11px] font-medium opacity-85">
            {draftDays > STANDARD_ROTATION_DAYS
              ? `${dayCountLabel(draftDays - STANDARD_ROTATION_DAYS)} beyond standard 6 weeks`
              : draftDays === STANDARD_ROTATION_DAYS
                ? "Standard 6 weeks"
                : `${dayCountLabel(STANDARD_ROTATION_DAYS - draftDays)} under 6 weeks`}
            {" · OUT "}
            {formatMedium(orderedRange(draft.start, draft.end).to)}
          </p>
        </div>
      ) : null}
      {travelHover && !cellMenu ? (
        <div
          className="pointer-events-none fixed z-40 max-w-xs rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-lg"
          style={{
            left: Math.min(travelHover.x + 12, typeof window !== "undefined" ? window.innerWidth - 280 : travelHover.x),
            top: Math.min(travelHover.y + 12, typeof window !== "undefined" ? window.innerHeight - 80 : travelHover.y),
          }}
        >
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {travelHover.heading}
          </p>
          <p className="mt-0.5 font-medium leading-snug text-foreground">{travelHover.plan}</p>
        </div>
      ) : null}

      {confirmAsk ? (
        <CrewConfirmDialog
          title={confirmAsk.title}
          message={confirmAsk.message}
          confirmLabel={confirmAsk.confirmLabel}
          onCancel={() => setConfirmAsk(null)}
          onConfirm={() => {
            const run = confirmAsk.onConfirm;
            setConfirmAsk(null);
            run();
          }}
        />
      ) : null}
    </section>
  );
});

export function monthStartFromIso(iso: string) {
  return `${iso.slice(0, 7)}-01`;
}

export function shiftMonth(monthStart: string, delta: number) {
  const [y, m] = monthStart.split("-").map(Number);
  const date = new Date(y, (m ?? 1) - 1 + delta, 1);
  return toISODate(date).slice(0, 7) + "-01";
}

/** From / To / text for a note on dates you pick (inside the right-click menu). */
type DateNoteDraft = {
  id?: string;
  from: string;
  to: string;
  note: string;
  /** Ticked: the note covers the whole stay instead of the dates. */
  wholeStay?: boolean;
  /** Opened from the existing whole-stay note. */
  wasWholeStay?: boolean;
};

function DateNoteEditor({
  draft,
  onChange,
  onSave,
  onCancel,
  onRemove,
  stayRange,
}: {
  draft: DateNoteDraft;
  onChange: (next: DateNoteDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  onRemove?: () => void;
  /** The stay under this day, when there is one (enables the "Whole stay" box). */
  stayRange: { from: string; last: string } | null;
}) {
  const whole = Boolean(stayRange && draft.wholeStay);
  const days = whole && stayRange ? daysBetween(stayRange.from, stayRange.last) + 1 : Math.abs(daysBetween(draft.from, draft.to)) + 1;
  return (
    <div className="mt-1 grid gap-2 border-t border-border px-2 pt-2">
      <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {draft.id || draft.wasWholeStay ? "Edit note" : "Add note"}
      </span>
      {stayRange ? (
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={whole}
            onChange={(event) => onChange({ ...draft, wholeStay: event.target.checked })}
            className="h-4 w-4 accent-stone-900"
          />
          Whole stay
          <span className="text-xs font-normal text-muted-foreground">
            {formatMedium(stayRange.from)} to {formatMedium(stayRange.last)}
          </span>
        </label>
      ) : null}
      {whole ? null : (
      <div className="grid grid-cols-2 gap-1.5">
        <label className="grid gap-0.5 text-[11px] font-medium text-muted-foreground">
          From
          <input
            type="date"
            value={draft.from}
            onChange={(event) => {
              const from = event.target.value;
              if (!from) return;
              onChange({ ...draft, from, to: draft.to < from ? from : draft.to });
            }}
            className="h-8 rounded-lg border border-input px-1.5 text-xs text-foreground"
          />
        </label>
        <label className="grid gap-0.5 text-[11px] font-medium text-muted-foreground">
          To
          <input
            type="date"
            value={draft.to}
            min={draft.from}
            onChange={(event) => {
              const to = event.target.value;
              if (!to) return;
              onChange({ ...draft, to: to < draft.from ? draft.from : to });
            }}
            className="h-8 rounded-lg border border-input px-1.5 text-xs text-foreground"
          />
        </label>
      </div>
      )}
      <label className="grid gap-1">
        <input
          value={draft.note}
          onChange={(event) => onChange({ ...draft, note: event.target.value.slice(0, MAX_STAY_NOTE_CHARS) })}
          placeholder="e.g. Held for weather"
          maxLength={MAX_STAY_NOTE_CHARS}
          spellCheck
          autoCapitalize="sentences"
          lang="en"
          aria-label="Note"
          className="h-9 rounded-lg border border-input px-2 text-sm"
          autoFocus
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onSave();
            }
          }}
        />
        <span className="flex justify-between text-[11px] tabular-nums text-muted-foreground">
          <span>
            {days} day{days === 1 ? "" : "s"}
          </span>
          <span>
            {draft.note.length}/{MAX_STAY_NOTE_CHARS}
          </span>
        </span>
      </label>
      <div className="flex gap-1.5">
        <button
          type="button"
          className="h-8 flex-1 rounded-lg bg-stone-900 text-sm font-medium text-white disabled:opacity-40"
          disabled={!draft.note.trim()}
          title={whole ? "Shows across the whole stay" : "Shows on these dates only"}
          onClick={onSave}
        >
          Save note
        </button>
        {onRemove ? (
          <button
            type="button"
            className="h-8 rounded-lg border border-rose-200 px-2 text-sm font-medium text-rose-800 hover:bg-rose-50"
            onClick={onRemove}
          >
            Remove
          </button>
        ) : (
          <button type="button" className="h-8 rounded-lg border border-input px-2 text-sm font-medium hover:bg-muted" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

/** Submenu pinned to its row; measures the viewport and only flips/scrolls when needed. */
/** Extend stay > type the new last day on site (any year, e.g. 30 Jun 2027). */
function ExtendStayDateForm({
  currentLast,
  minDate,
  onSet,
}: {
  currentLast: string | null;
  minDate: string;
  onSet: (lastDay: string) => void;
}) {
  const [value, setValue] = useState(currentLast || minDate);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= minDate;
  const changed = valid && value !== currentLast;
  return (
    <form
      className="grid gap-1.5 px-2.5 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) onSet(value);
      }}
    >
      <label className="grid gap-1 text-xs text-muted-foreground">
        New last day on site
        <input
          type="date"
          value={value}
          min={minDate}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
          className="h-9 rounded-lg border border-input bg-background px-2 text-sm text-foreground"
          autoFocus
        />
      </label>
      {currentLast ? (
        <p className="text-[0.7rem] text-muted-foreground">Now ends {formatMedium(currentLast)}</p>
      ) : null}
      <button
        type="submit"
        disabled={!changed}
        className="h-8 rounded-lg bg-stone-900 px-3 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-40"
      >
        {valid && currentLast && value < currentLast ? "End stay earlier" : "Extend stay"}
      </button>
    </form>
  );
}

function CellMenuFlyoutBranch({
  id,
  label,
  icon: Icon,
  open,
  rowClass,
  onOpen,
  onToggle,
  children,
}: {
  id: string;
  label: string;
  icon: LucideIcon;
  open: boolean;
  rowClass: string;
  onOpen: () => void;
  onToggle: () => void;
  children: ReactNode;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ top: number; left: number; maxHeight: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setBox(null);
      return;
    }
    const update = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const pad = 8;
      const gap = 4;
      const width = 210;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = rect.right + gap;
      if (left + width > vw - pad) left = Math.max(pad, rect.left - width - gap);

      const ideal = 22 * 16;
      const spaceBelow = vh - pad - rect.top;
      const spaceAbove = rect.bottom - pad;

      let top: number;
      let maxHeight: number;

      if (spaceBelow >= Math.min(ideal, 220) || spaceBelow >= spaceAbove) {
        // Line up with the row, then slide up if the panel would clip the bottom.
        maxHeight = Math.min(ideal, Math.max(spaceBelow, spaceAbove));
        top = rect.top;
        if (top + maxHeight > vh - pad) {
          top = Math.max(pad, vh - pad - maxHeight);
        }
        maxHeight = Math.min(maxHeight, vh - pad - top);
      } else {
        // More room above  -  grow upward from the row.
        maxHeight = Math.min(ideal, spaceAbove);
        top = rect.bottom - maxHeight;
        if (top < pad) {
          top = pad;
          maxHeight = Math.min(maxHeight, rect.bottom - pad);
        }
      }
      maxHeight = Math.max(120, maxHeight);
      setBox({ top, left, maxHeight });
    };
    update();
    const raf = requestAnimationFrame(update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, id]);

  return (
    <div ref={anchorRef} className="relative">
      <button
        type="button"
        role="menuitem"
        className={cn(rowClass, open && "bg-muted/60")}
        onMouseEnter={onOpen}
        onClick={onToggle}
      >
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
      {open && box ? (
        <div
          role="menu"
          className="fixed z-[70] flex min-w-[12.5rem] flex-col overflow-y-auto overscroll-contain rounded-xl border border-border bg-card p-1 shadow-md"
          style={{ top: box.top, left: box.left, maxHeight: box.maxHeight }}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
