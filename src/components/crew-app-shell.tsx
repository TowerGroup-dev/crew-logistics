"use client";

import type { ReactNode } from "react";
import { CrewAuthBar } from "@/components/crew-auth-bar";
import { CrewUndoProvider } from "@/components/crew-undo-provider";
import { CrewTestMode } from "@/components/crew-test-mode";
import { SandboxFeedback } from "@/components/sandbox-feedback";

export function CrewAppShell({ children }: { children: ReactNode }) {
  return (
    <CrewUndoProvider>
      <CrewTestMode />
      <div className="flex w-full min-w-0 flex-1 flex-col">
      <div className="flex min-w-0 flex-1 flex-col">
      {/* Phone turned sideways (short screen): no title bar, every pixel goes to the schedule.
          Sign out is under More in the tab bar. */}
      <header className="border-b border-border bg-card [@media(max-height:511px)]:hidden">
        <div
          className="mx-auto flex w-full items-center gap-3 px-3 py-2 sm:px-8 sm:py-4 xl:px-10"
          style={{ maxWidth: "var(--app-shell-max)" }}
        >
          <div className="min-w-0">
            <p className="text-[10px] font-semibold tracking-[0.14em] text-primary uppercase sm:text-xs">Tower Arctic LTD.</p>
            <p className="font-heading text-xl leading-tight tracking-tight sm:text-4xl">Crew Schedule</p>
          </div>
          <CrewAuthBar />
        </div>
      </header>
      <main
        // Phones: room at the bottom for the tab bar (and the home bar).
        className="mx-auto flex w-full flex-1 items-start px-2 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-8 sm:pb-8 xl:px-10"
        style={{ maxWidth: "var(--app-shell-max)" }}
      >
        <div className="min-w-0 flex-1">{children}</div>
      </main>
      <SandboxFeedback />
      </div>
      </div>
    </CrewUndoProvider>
  );
}
