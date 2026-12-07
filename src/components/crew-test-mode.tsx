"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { FlaskConical, LogOut, MessageSquare, MousePointer2, RotateCcw, X } from "lucide-react";
import {
  TEST_EMAIL_EVENT,
  enterTestModeFromUrl,
  installTestStorage,
  isTestMode,
  leaveTestMode,
  resetTest,
  type TestEmail,
} from "@/lib/crew-test-mode";
import { flushTestLog, feedbackFacts, logPageView, logTest, setTesterName, startTestLog, testerName, type FeedbackKind } from "@/lib/crew-test-log";
import { areaFromElement } from "@/lib/crew-test-feedback";
import { CrewConfirmDialog } from "@/components/crew-confirm-dialog";
import { cn } from "@/lib/cn";

/** Amber bar across the top. Comment on a spot. Only shows in Test Mode. */
export function CrewTestMode() {
  const [on, setOn] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [picking, setPicking] = useState(false);
  const [spot, setSpot] = useState<{ area: string; x: number; y: number; path: string } | null>(null);

  useEffect(() => {
    enterTestModeFromUrl();
    if (!isTestMode()) return;
    installTestStorage();
    startTestLog();
    setOn(true);
    fetch("/api/auth/session")
      .then((response) => response.json())
      .then((body: { signedIn?: boolean; session?: { name?: string } | null }) => {
        if (body.signedIn && body.session?.name && !testerName()) setTesterName(body.session.name);
      })
      .catch(() => undefined);
    function onEmail(e: Event) {
      const email = (e as CustomEvent<TestEmail>).detail;
      logTest({ t: "email", path: window.location.pathname, kind: email.kind, subject: email.subject });
    }
    window.addEventListener(TEST_EMAIL_EVENT, onEmail);
    return () => window.removeEventListener(TEST_EMAIL_EVENT, onEmail);
  }, []);

  return on ? (
    <TestModeBar
      picking={picking}
      spot={spot}
      onPick={() => {
        setSpot(null);
        setPicking(true);
      }}
      onCancelPick={() => setPicking(false)}
      onSpot={(next) => {
        setPicking(false);
        setSpot(next);
      }}
      onCloseSpot={() => setSpot(null)}
      onReset={() => setConfirmReset(true)}
      onLeave={() => setLeaving(true)}
      leaving={leaving}
      onStay={() => setLeaving(false)}
      confirmReset={confirmReset}
      onCancelReset={() => setConfirmReset(false)}
    />
  ) : null;
}

function TestModeBar({
  picking,
  spot,
  onPick,
  onCancelPick,
  onSpot,
  onCloseSpot,
  onReset,
  onLeave,
  leaving,
  onStay,
  confirmReset,
  onCancelReset,
}: {
  picking: boolean;
  spot: { area: string; x: number; y: number; path: string } | null;
  onPick: () => void;
  onCancelPick: () => void;
  onSpot: (spot: { area: string; x: number; y: number; path: string }) => void;
  onCloseSpot: () => void;
  onReset: () => void;
  onLeave: () => void;
  leaving: boolean;
  onStay: () => void;
  confirmReset: boolean;
  onCancelReset: () => void;
}) {
  const pathname = usePathname();
  const onSpotRef = useRef(onSpot);
  const onCancelRef = useRef(onCancelPick);
  onSpotRef.current = onSpot;
  onCancelRef.current = onCancelPick;

  useEffect(() => {
    logPageView();
  }, [pathname]);

  useEffect(() => {
    if (!picking) return;
    const previous = document.body.style.cursor;
    document.body.style.cursor = "crosshair";
    function isChrome(target: EventTarget | null) {
      return target instanceof Element && Boolean(target.closest("[data-crew-test-chrome]"));
    }
    function stop(event: Event) {
      if (isChrome(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type !== "pointerdown") return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const point = event as PointerEvent;
      onSpotRef.current({
        area: areaFromElement(target),
        x: point.clientX,
        y: point.clientY,
        path: window.location.pathname,
      });
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCancelRef.current();
    }
    document.addEventListener("pointerdown", stop, true);
    document.addEventListener("click", stop, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.cursor = previous;
      document.removeEventListener("pointerdown", stop, true);
      document.removeEventListener("click", stop, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [picking]);

  return (
    <>
      <div data-crew-test-chrome="" className="sticky top-0 z-[60] border-b border-amber-300 bg-amber-100 text-amber-950">
        <div className="mx-auto flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-sm sm:px-8 xl:px-10" style={{ maxWidth: "var(--app-shell-max)" }}>
          <FlaskConical className="size-4 shrink-0" />
          <p className="min-w-0 flex-1">
            <b>Test Mode.</b> Nothing you change is saved. Comment on the part you are using.
          </p>
          {picking ? (
            <button
              type="button"
              onClick={onCancelPick}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-amber-50"
            >
              <X className="size-3.5" /> Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={onPick}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-amber-50"
            >
              <MessageSquare className="size-3.5" /> Comment on this
            </button>
          )}
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 rounded-md border border-amber-400 bg-white/70 px-2.5 py-1 text-xs font-semibold hover:bg-white"
          >
            <RotateCcw className="size-3.5" /> Reset test
          </button>
          <button
            type="button"
            onClick={onLeave}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold hover:bg-amber-200"
          >
            <LogOut className="size-3.5" /> Leave Test Mode
          </button>
        </div>
        {picking ? (
          <p className="flex items-center gap-2 border-t border-amber-300 px-3 py-1.5 text-xs font-medium sm:px-8">
            <MousePointer2 className="size-3.5" /> Click the part you want to comment on, such as Search. Esc cancels.
          </p>
        ) : null}
      </div>
      {spot ? <SpotNote spot={spot} onClose={onCloseSpot} /> : null}
      {leaving ? <LeaveDialog onStay={onStay} /> : null}
      {confirmReset ? (
        <CrewConfirmDialog
          title="Reset test?"
          message="Start again from the real schedule. Your test changes will be cleared. Comments already sent stay in the feedback log."
          confirmLabel="Reset test"
          onCancel={onCancelReset}
          onConfirm={() => {
            onCancelReset();
            resetTest();
          }}
        />
      ) : null}
    </>
  );
}

function SpotNote({
  spot,
  onClose,
}: {
  spot: { area: string; x: number; y: number; path: string };
  onClose: () => void;
}) {
  const [area, setArea] = useState(spot.area);
  const [kind, setKind] = useState<Exclude<FeedbackKind, "overall">>("problem");
  const [text, setText] = useState("");
  const [name, setName] = useState(() => testerName());
  const [sent, setSent] = useState(false);
  const kinds: { key: Exclude<FeedbackKind, "overall">; label: string }[] = [
    { key: "works", label: "Works well" },
    { key: "problem", label: "Problem" },
    { key: "suggestion", label: "Suggestion" },
  ];
  const left = Math.min(spot.x, Math.max(12, (typeof window !== "undefined" ? window.innerWidth : 400) - 340));
  const top = Math.min(spot.y + 12, Math.max(72, (typeof window !== "undefined" ? window.innerHeight : 600) - 280));

  return (
    <form
      data-crew-test-chrome=""
      role="dialog"
      aria-label="Comment on this part"
      className="fixed z-[80] w-[min(320px,calc(100vw-1.5rem))] rounded-xl border border-border bg-card p-3 shadow-2xl"
      style={{ left, top }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim() || !area.trim()) return;
        if (name.trim()) setTesterName(name);
        logTest({
          t: "feedback",
          path: spot.path,
          kind,
          area: area.trim().slice(0, 80),
          text: text.trim().slice(0, 2000),
          ...feedbackFacts(spot.path),
        });
        flushTestLog();
        setSent(true);
        window.setTimeout(onClose, 700);
      }}
    >
      <div className="mb-2 flex items-start gap-2">
        <p className="min-w-0 flex-1 text-sm font-semibold">Comment on this part</p>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-muted-foreground hover:bg-muted">
          <X className="size-4" />
        </button>
      </div>
      <label className="grid gap-1 text-xs">
        <span className="font-medium text-muted-foreground">Where</span>
        <input value={area} onChange={(event) => setArea(event.target.value)} className="h-8 rounded-md border border-input px-2 text-sm" />
      </label>
      {!testerName() ? (
        <label className="mt-2 grid gap-1 text-xs">
          <span className="font-medium text-muted-foreground">Your name</span>
          <input value={name} onChange={(event) => setName(event.target.value)} className="h-8 rounded-md border border-input px-2 text-sm" />
        </label>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-1">
        {kinds.map((row) => (
          <button
            key={row.key}
            type="button"
            onClick={() => setKind(row.key)}
            aria-pressed={kind === row.key}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs font-semibold",
              kind === row.key ? "border-[#1b2433] bg-[#1b2433] text-white" : "border-input bg-card hover:bg-muted",
            )}
          >
            {row.label}
          </button>
        ))}
      </div>
      <textarea
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={3}
        placeholder={kind === "works" ? "What worked here?" : kind === "problem" ? "What went wrong here?" : "What should change here?"}
        className="mt-2 w-full resize-none rounded-lg border border-input px-2.5 py-1.5 text-sm"
      />
      <button
        type="submit"
        disabled={!text.trim() || !area.trim() || sent || (!testerName() && !name.trim())}
        className="mt-2 h-8 w-full rounded-lg bg-[#1b2433] text-xs font-semibold text-white disabled:opacity-40"
      >
        {sent ? "Saved" : "Send"}
      </button>
    </form>
  );
}

/** Before leaving: optional note about the whole test, then back to the real schedule. */
function LeaveDialog({ onStay }: { onStay: () => void }) {
  const [overall, setOverall] = useState("");
  const [ideas, setIdeas] = useState("");
  const [name, setName] = useState(() => testerName());
  function leave(send: boolean) {
    if (send) {
      if (name.trim() && !testerName()) setTesterName(name);
      const path = window.location.pathname;
      if (overall.trim()) logTest({ t: "feedback", path, kind: "overall", area: "Whole test", text: overall.trim().slice(0, 2000), ...feedbackFacts(path) });
      if (ideas.trim()) logTest({ t: "feedback", path, kind: "suggestion", area: "Whole test", text: ideas.trim().slice(0, 2000), ...feedbackFacts(path) });
      flushTestLog(true);
    }
    leaveTestMode();
  }
  const hasText = Boolean(overall.trim() || ideas.trim());
  return (
    <div data-crew-test-chrome="" className="fixed inset-0 z-[90] flex items-end justify-center bg-black/30 p-3 sm:items-center" onMouseDown={onStay}>
      <div
        role="dialog"
        aria-label="Before you leave Test Mode"
        className="w-full max-w-lg rounded-2xl bg-card p-5 shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <p className="text-lg font-semibold">Leave Test Mode</p>
        <p className="mt-1 text-sm text-muted-foreground">
          A last note is optional. After you leave, you return to the live schedule where changes are saved.
        </p>
        {!testerName() ? (
          <label className="mt-4 grid gap-1 text-sm">
            <span className="font-medium">Your name</span>
            <input value={name} onChange={(event) => setName(event.target.value)} className="h-10 rounded-lg border border-input px-3" />
          </label>
        ) : null}
        <label className="mt-4 grid gap-1 text-sm">
          <span className="font-medium">What worked, and what did not?</span>
          <textarea
            autoFocus
            value={overall}
            onChange={(event) => setOverall(event.target.value)}
            rows={3}
            className="rounded-lg border border-input px-3 py-2"
          />
        </label>
        <label className="mt-3 grid gap-1 text-sm">
          <span className="font-medium">Suggestions</span>
          <textarea value={ideas} onChange={(event) => setIdeas(event.target.value)} rows={3} className="rounded-lg border border-input px-3 py-2" />
        </label>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={onStay} className="h-10 rounded-lg px-3 text-sm font-medium hover:bg-muted">
            Keep testing
          </button>
          <button type="button" onClick={() => leave(false)} className="h-10 rounded-lg border border-input px-3 text-sm font-medium hover:bg-muted">
            Leave without a note
          </button>
          <button
            type="button"
            onClick={() => leave(true)}
            disabled={!hasText || (!testerName() && !name.trim())}
            className="h-10 rounded-lg bg-[#1b2433] px-4 text-sm font-semibold text-white disabled:opacity-40"
          >
            Send and leave
          </button>
        </div>
      </div>
    </div>
  );
}
