"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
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
import { flushTestLog, logPageView, logTest, startTestLog } from "@/lib/crew-test-log";
import { startSandboxTelemetry } from "@/lib/sandbox-client";
import { CrewConfirmDialog } from "@/components/crew-confirm-dialog";

/** Slim amber bar. The note is a separate card. */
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
      <div data-crew-test-chrome="" className="sticky top-0 z-[60] w-full border-b border-amber-300 bg-amber-100 text-amber-950">
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2 text-sm sm:px-8">
          <FlaskConical className="size-4 shrink-0" />
          <p className="min-w-0 flex-1">
            <b>Test Mode.</b> Nothing you change is saved.
          </p>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-amber-400 bg-white/70 px-2.5 py-1 text-xs font-semibold hover:bg-white"
          >
            <RotateCcw className="size-3.5" /> Reset test
          </button>
          <button
            type="button"
            onClick={onLeave}
            className="inline-flex items-center gap-1.5 rounded-[8px] px-2 py-1 text-xs font-semibold hover:bg-amber-200"
          >
            <LogOut className="size-3.5" /> Leave Test Mode
          </button>
        </div>
      </div>
      {leaving ? <LeaveDialog onStay={onStay} /> : null}
      {confirmReset ? (
        <CrewConfirmDialog
          title="Reset test?"
          message="Start again from the real schedule. Your test changes will be cleared. Comments already sent stay in the feedback log."
          confirmLabel="Reset test"
          danger={false}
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

function LeaveDialog({ onStay }: { onStay: () => void }) {
  return (
    <div data-crew-test-chrome="" className="fixed inset-0 z-[90] flex items-end justify-center bg-black/30 p-3 sm:items-center" onMouseDown={onStay}>
      <div
        role="dialog"
        aria-label="Leave Test Mode"
        className="w-full max-w-md rounded-[16px] border border-[#e6ebf2] bg-white p-6 font-sans text-[#1b2433] shadow-[0_16px_40px_rgba(15,23,42,0.12)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <p className="text-lg font-semibold">Leave Test Mode</p>
        <p className="mt-1 text-sm text-muted-foreground">You return to the live schedule. Notes you already sent stay saved.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onStay} className="h-10 rounded-[8px] px-3 text-sm font-medium hover:bg-muted">
            Keep testing
          </button>
          <button
            type="button"
            onClick={() => {
              flushTestLog(true);
              leaveTestMode();
            }}
            className="h-10 rounded-[8px] bg-[#1b2433] px-4 text-sm font-semibold text-white"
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
  return createPortal(
    <div data-crew-test-chrome="" className="fixed inset-0 z-[200] flex items-center justify-center bg-[#eef3f8] p-6">
      <form
        role="dialog"
        aria-label="Test Mode"
        className="w-full max-w-md rounded-[16px] border border-[#e6ebf2] bg-white p-6 font-sans shadow-[0_24px_60px_rgba(15,23,42,0.12)]"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          onStart(name.trim());
        }}
      >
        <div className="flex items-center gap-2">
          <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full border border-[#1b2433]/30 text-[12px] font-medium leading-none text-[#1b2433]">i</span>
          <p className="text-lg font-semibold text-[#1b2433]">Test Mode</p>
        </div>
        <p className="mt-2 text-sm leading-snug text-[#5d6b80]">Nothing you change is saved. Type your name, confirm, then start.</p>
        <label className="mt-4 grid gap-1 text-sm text-[#1b2433]">
          <span className="font-medium">Name</span>
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} className="h-10 rounded-[8px] border border-[#d7e0ec] bg-white px-3 text-[#1b2433] outline-none" />
        </label>
        <label className="mt-4 flex items-start gap-2 text-sm text-[#1b2433]">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
          <span>I confirm I am starting this test. This is a sandbox and nothing done affects live.</span>
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="h-10 rounded-[8px] px-3 text-sm font-medium text-[#1b2433] hover:bg-[#f4f6f9]">
            Cancel
          </button>
          <button type="submit" disabled={!ready} className="h-10 rounded-[8px] bg-[#1b2433] px-4 text-sm font-semibold text-white disabled:bg-[#e6ebf2] disabled:text-[#8b97a8]">
            Start User Acceptance Testing
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
