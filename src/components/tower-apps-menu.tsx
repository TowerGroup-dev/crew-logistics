"use client";

import { useEffect, useRef, useState } from "react";
import { LayoutGrid } from "lucide-react";

const APPS = [
  { id: "intelligence", name: "Tower Intelligence", detail: "Estimating", href: "https://estimator.towerarctic.ca" },
  { id: "crew", name: "Crew Logistics", detail: "Rotations and travel", href: "https://crew.towerarctic.ca" },
  { id: "camp", name: "Camp Bookings", detail: "Rooms and stays", href: "https://campbookings.towerarctic.ca" },
] as const;

export type TowerAppId = (typeof APPS)[number]["id"];

/** App grid for the Tower sites, the same idea as the Microsoft 365 waffle. */
export function TowerAppsMenu({ current, align = "right" }: { current: TowerAppId; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative" data-crew-test-chrome="" data-company-test-chrome="">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Tower apps"
        title="Tower apps"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-input bg-card text-foreground hover:bg-muted"
      >
        <LayoutGrid className="size-4" aria-hidden />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="Tower apps"
          className={`absolute top-10 z-50 w-64 rounded-xl border border-border bg-card p-2 text-left shadow-lg ${align === "right" ? "right-0" : "left-0"}`}
        >
          <p className="px-2 py-1 text-xs font-medium text-muted-foreground">Tower apps</p>
          {APPS.map((app) => {
            const here = app.id === current;
            return (
              <a
                key={app.id}
                role="menuitem"
                href={here ? "/" : app.href}
                aria-current={here ? "page" : undefined}
                onClick={() => setOpen(false)}
                className={`flex flex-col rounded-lg px-2 py-2 no-underline ${here ? "bg-muted" : "hover:bg-muted"}`}
              >
                <span className="text-sm font-medium text-foreground">{app.name}</span>
                <span className="text-xs text-muted-foreground">{here ? "This app" : app.detail}</span>
              </a>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
