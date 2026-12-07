"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { FlaskConical, LogOut, RotateCcw } from "lucide-react";
import {
  admitTest,
  enterTestModeFromUrl,
  installTestStorage,
  isTestAdmitted,
  isTestMode,
  leaveTestMode,
  resetTest,
  TEST_EMAIL_EVENT,
  type TestEmail,
} from "@/lib/crew-test-mode";
import { flushTestLog, feedbackFacts, logPageView, logTest, startTestLog } from "@/lib/crew-test-log";
import { pageLabel } from "@/lib/crew-test-feedback";
import { startSandboxTelemetry } from "@/lib/sandbox-client";
import { CrewConfirmDialog } from "@/components/crew-confirm-dialog";

/** Amber bar across the top. A note stays on this bar and names the page. */
export function CrewTestMode() {
  const [on, setOn] = useState(false);
  const [admitted, setAdmitted] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    enterTestModeFromUrl();
    if (!isTestMode()) return;
    installTestStorage();
    setOn(true);
    if (isTestAdmitted()) {
      startTestLog();
      startSandboxTelemetry();
      setAdmitted(true);
    }
    function onEmail(e: Event) {
      const email = (e as CustomEvent<TestEmail>).detail;
      logTest({ t: "email", path: window.location.pathname, kind: email.kind, subject: email.subject });
    }
    window.addEventListener(TEST_EMAIL_EVENT, onEmail);
    return () => window.removeEventListener(TEST_EMAIL_EVENT, onEmail);
  }, []);

  if (!on) return null;
  if (!admitted) {
    return (
      <TestStartDialog
        onCancel={() => leaveTestMode()}
        onStart={(name) => {
          admitTest(name);
          startTestLog();
          startSandboxTelemetry();
          setAdmitted(true);
        }}
      />
    );
  }
  return (
    <TestModeBar
      onReset={() => setConfirmReset(true)}
      onLeave={() => setLeaving(true)}
      leaving={leaving}
      onStay={() => setLeaving(false)}
      confirmReset={confirmReset}
      onCancelReset={() => setConfirmReset(false)}
    />
  );
}

function TestModeBar({
  onReset,
  onLeave,
  leaving,
  onStay,
  confirmReset,
  onCancelReset,
}: {
  onReset: () => void;
  onLeave: () => void;
  leaving: boolean;
  onStay: () => void;
  confirmReset: boolean;
  onCancelReset: () => void;
}) {
  const pathname = usePathname();

  useEffect(() => {
    logPageView();
  }, [pathname]);

  return (
    <>
      <div data-crew-test-chrome="" className="sticky top-0 z-[60] border-b border-amber-300 bg-amber-100 text-amber-950">
        <div className="mx-auto flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-sm sm:px-8 xl:px-10" style={{ maxWidth: "var(--app-shell-max)" }}>
          <FlaskConical className="size-4 shrink-0" />
          <p className="min-w-0 flex-1">
            <b>Test Mode.</b> Nothing you change is saved.
          </p>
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
        <PageNote />
      </div>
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

function PageNote() {
  const pathname = usePathname();
  const page = pageLabel(pathname || "/");
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);

  return (
    <form
      className="mx-auto flex w-full flex-wrap items-center gap-2 border-t border-amber-300 px-3 py-1.5 sm:px-8 xl:px-10"
      style={{ maxWidth: "var(--app-shell-max)" }}
      onSubmit={(event) => {
        event.preventDefault();
        const saying = text.trim();
        if (!saying) return;
        const path = window.location.pathname;
        logTest({
          t: "feedback",
          path,
          kind: "note",
          area: pageLabel(path),
          text: saying.slice(0, 2000),
          ...feedbackFacts(path),
        });
        flushTestLog();
        setText("");
        setSent(true);
        window.setTimeout(() => setSent(false), 1200);
      }}
    >
      <p className="text-xs font-semibold">Page: {page}</p>
      <input
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setSent(false);
        }}
        placeholder="What you are saying"
        className="h-8 min-w-48 flex-1 rounded-md border border-amber-400 bg-white px-2 text-sm text-[#1b2433]"
      />
      <button type="submit" disabled={!text.trim()} className="h-8 rounded-md bg-[#1b2433] px-3 text-xs font-semibold text-white disabled:opacity-40">
        {sent ? "Saved" : "Send"}
      </button>
    </form>
  );
}

function LeaveDialog({ onStay }: { onStay: () => void }) {
  return (
    <div data-crew-test-chrome="" className="fixed inset-0 z-[90] flex items-end justify-center bg-black/30 p-3 sm:items-center" onMouseDown={onStay}>
      <div
        role="dialog"
        aria-label="Leave Test Mode"
        className="w-full max-w-md rounded-2xl bg-card p-5 shadow-2xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <p className="text-lg font-semibold">Leave Test Mode</p>
        <p className="mt-1 text-sm text-muted-foreground">You return to the live schedule. Notes you already sent stay saved.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onStay} className="h-10 rounded-lg px-3 text-sm font-medium hover:bg-muted">
            Keep testing
          </button>
          <button
            type="button"
            onClick={() => {
              flushTestLog(true);
              leaveTestMode();
            }}
            className="h-10 rounded-lg bg-[#1b2433] px-4 text-sm font-semibold text-white"
          >
            Leave
          </button>
        </div>
      </div>
    </div>
  );
}

function TestStartDialog({ onCancel, onStart }: { onCancel: () => void; onStart: (name: string) => void }) {
  const [name, setName] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const ready = name.trim().length >= 2 && confirmed;
  return (
    <div data-crew-test-chrome="" className="fixed inset-0 z-[100] flex items-center justify-center bg-[#eef3f8] p-6">
      <form
        role="dialog"
        aria-label="Test Mode"
        className="w-full max-w-md rounded-2xl bg-card p-5 shadow-2xl"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          onStart(name.trim());
        }}
      >
        <p className="text-lg font-semibold">Test Mode</p>
        <p className="mt-1 text-sm text-muted-foreground">Type your name, confirm, then start.</p>
        <label className="mt-4 grid gap-1 text-sm">
          <span className="font-medium">Your name</span>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} className="h-10 rounded-lg border border-input px-3" />
        </label>
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
          <span>I confirm I am starting this test. Changes are not saved and emails are not sent.</span>
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="h-10 rounded-lg px-3 text-sm font-medium hover:bg-muted">
            Cancel
          </button>
          <button type="submit" disabled={!ready} className="h-10 rounded-lg bg-[#1b2433] px-4 text-sm font-semibold text-white disabled:opacity-40">
            Start testing
          </button>
        </div>
      </form>
    </div>
  );
}
