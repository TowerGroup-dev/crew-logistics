"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TEST_MODE_EVENT, isTestAdmitted, isTestMode } from "@/lib/crew-test-mode";

export type CrewStep = { where: string; why: string };
export type CrewTip = { shows: string[]; try?: string; steps?: string[]; travel?: string[]; go: CrewStep[] };

const TIPS: { match: (path: string) => boolean; tip: CrewTip }[] = [
  {
    match: (path) => path === "/",
    tip: {
      shows: [
        "Who is on site right now.",
        "This week: arrivals, departures, and which flights are booked.",
      ],
      go: [
        { where: "Calendar", why: "to put someone on the days." },
        { where: "Edit", why: "on a person, to change a stay." },
      ],
    },
  },
  {
    match: (path) => path.startsWith("/month"),
    tip: {
      shows: [
        "One person per row and one day per column.",
        "Benjamin Baylor is a new worker. He is not on this list.",
      ],
      steps: [
        "Press Edit.",
        "Press Add draft.",
        "Type Benjamin Baylor, then press Add draft.",
        "On his new row, choose IQA and paint 19 December through 28 December.",
      ],
      travel: [
        "He leaves Ottawa on 19 December at 08:00, going to IQA.",
        "He is back in Ottawa on 29 December at 17:00.",
      ],
      go: [],
    },
  },
  {
    match: (path) => path.startsWith("/year"),
    tip: {
      shows: ["Every month of the year on one page."],
      go: [{ where: "A month", why: "to open those days." }],
    },
  },
  {
    match: (path) => path.startsWith("/list"),
    tip: {
      shows: ["The same stays as names and dates, without the day grid."],
      go: [{ where: "Month", why: "to see those stays as bars." }],
    },
  },
  {
    match: (path) => path.startsWith("/travel"),
    tip: {
      shows: ["Flights in and flights home, and whether each one is booked."],
      go: [
        { where: "A booking reference", why: "to check the date." },
        { where: "Overview", why: "for who is already on site." },
      ],
    },
  },
  {
    match: (path) => path.startsWith("/planning"),
    tip: {
      shows: ["How long each project lasted, and who worked on it."],
      go: [],
    },
  },
  {
    match: (path) => path.startsWith("/employees"),
    tip: {
      shows: ["People, roles, and who is active."],
      go: [
        { where: "Edit", why: "to change a person." },
        { where: "Show inactive employees", why: "to include people left off the list." },
      ],
    },
  },
  {
    match: (path) => path.startsWith("/reports"),
    tip: {
      shows: ["Lists the office can print from the schedule."],
      go: [{ where: "Calendar", why: "if a line does not match the days." }],
    },
  },
  {
    match: (path) => path.startsWith("/settings"),
    tip: {
      shows: ["Sites, roles, and the choices this app keeps."],
      go: [{ where: "Employees", why: "to change a person. Leave a setting as you found it unless the task says to change it." }],
    },
  },
];

const FALLBACK: CrewTip = {
  shows: ["This page of Crew Schedule."],
  go: [{ where: "The main control", why: "and say what happened." }],
};

export function tipFor(path: string): CrewTip {
  return TIPS.find((item) => item.match(path))?.tip ?? FALLBACK;
}

function Walk({ tip }: { tip: CrewTip }) {
  return (
    <div className="w-80 rounded-xl border border-[#e6ebf2] bg-white p-3 text-left font-sans text-[13px] font-normal leading-snug text-[#1b2433] shadow-[0_12px_32px_rgba(27,36,51,0.12)]">
      <p className="text-[10px] font-medium tracking-[0.16em] text-[#8b97a8] uppercase">Shows</p>
      <ul className="mt-1 space-y-1">
        {tip.shows.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {tip.try ? (
        <>
          <p className="mt-3 text-[10px] font-medium tracking-[0.16em] text-[#8b97a8] uppercase">Try</p>
          <p className="mt-1">{tip.try}</p>
        </>
      ) : null}
      {tip.steps?.length ? (
        <>
          <p className="mt-3 text-[10px] font-medium tracking-[0.16em] text-[#8b97a8] uppercase">Steps</p>
          <ol className="mt-1 list-decimal space-y-1 pl-4">
            {tip.steps.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </>
      ) : null}
      {tip.travel?.length ? (
        <>
          <p className="mt-3 text-[10px] font-medium tracking-[0.16em] text-[#8b97a8] uppercase">Travel</p>
          <ul className="mt-1 space-y-1">
            {tip.travel.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      ) : null}
      {tip.go.length ? (
        <>
          <p className="mt-3 text-[10px] font-medium tracking-[0.16em] text-[#8b97a8] uppercase">Go to</p>
          <ul className="mt-1 space-y-1">
            {tip.go.map((step) => (
              <li key={step.where}>
                <span className="font-medium">{step.where}</span>
                <span className="text-[#5d6b80]">, {step.why}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/** Circle i on the page itself. Only in Test Mode. The note shows on hover and goes away when you leave it. */
export function InfoMark({ tip }: { tip: CrewTip }) {
  const [on, setOn] = useState(false);
  const [box, setBox] = useState<{ top: number; left: number } | null>(null);
  const hideTimer = useRef<number | null>(null);
  const label = [...tip.shows, tip.try, ...(tip.steps ?? []), ...(tip.travel ?? []), ...tip.go.map((step) => `${step.where}, ${step.why}`)].filter(Boolean).join(" ");

  useEffect(() => {
    const sync = () => setOn(isTestMode() && isTestAdmitted());
    sync();
    window.addEventListener(TEST_MODE_EVENT, sync);
    return () => window.removeEventListener(TEST_MODE_EVENT, sync);
  }, []);

  useEffect(() => {
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    };
  }, []);

  if (!on) return null;

  function place(target: HTMLElement) {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    const rect = target.getBoundingClientRect();
    setBox({
      top: rect.bottom + 8,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 340)),
    });
  }

  function hideSoon() {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setBox(null), 80);
  }

  return (
    <span
      className="inline-flex"
      onMouseEnter={(event) => place(event.currentTarget)}
      onMouseLeave={hideSoon}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <span
        aria-label={label}
        className="grid size-4 cursor-default place-items-center rounded-full border border-[#1b2433]/30 text-[10px] font-medium leading-none text-[#1b2433]"
      >
        i
      </span>
      {box
        ? createPortal(
            <div
              className="fixed z-[200]"
              style={{ top: box.top, left: box.left }}
              onMouseEnter={() => {
                if (hideTimer.current) window.clearTimeout(hideTimer.current);
              }}
              onMouseLeave={hideSoon}
            >
              <Walk tip={tip} />
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
