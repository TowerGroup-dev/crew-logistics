"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { MessageSquare, X } from "lucide-react";
import { TEST_MODE_EVENT, isTestAdmitted, isTestMode } from "@/lib/crew-test-mode";
import { SANDBOX_CATEGORIES, compressFeedbackImage, postFeedback, sandboxFacts, sandboxTesterName, setSandboxTesterName, type SandboxCategory } from "@/lib/sandbox-client";

/** Feedback only after Test Mode has been started. The note keeps the route, speed, and recent errors. */
export function SandboxFeedback() {
  const pathname = usePathname() || "/";
  const [testing, setTesting] = useState(false);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [named, setNamed] = useState(false);
  const [category, setCategory] = useState<SandboxCategory>("Bug");
  const [note, setNote] = useState("");
  const [image, setImage] = useState("");
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const sync = () => setTesting(isTestMode() && isTestAdmitted());
    sync();
    window.addEventListener(TEST_MODE_EVENT, sync);
    return () => window.removeEventListener(TEST_MODE_EVENT, sync);
  }, []);

  const publicPage = pathname === "/sign-in" || pathname.startsWith("/sign-in/");
  if (!testing || publicPage) return null;

  function show() {
    const current = sandboxTesterName();
    setName(current);
    setNamed(current.trim().length >= 2);
    setSent("");
    setError("");
    setOpen(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={show}
        className="fixed left-4 z-[70] bottom-[calc(4.75rem+env(safe-area-inset-bottom))] inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-2 text-sm font-medium text-foreground shadow-md hover:bg-muted print:hidden sm:bottom-6"
      >
        <MessageSquare className="size-4" aria-hidden />
        Feedback
      </button>
      {open ? (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/30 p-3 sm:items-center" onMouseDown={() => setOpen(false)}>
          <form
            role="dialog"
            aria-label="Feedback"
            className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              const saying = note.trim();
              const who = name.trim();
              if (who.length < 2 || !saying || saving) return;
              setSaving(true);
              setError("");
              setSandboxTesterName(who);
              void postFeedback({ category, note: saying, image: image || null }).then(async (res) => {
                setSaving(false);
                if (!res.ok) {
                  setError("That note did not save. Try again.");
                  return;
                }
                setNote("");
                setImage("");
                setSent("Saved");
              });
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-heading text-lg tracking-tight">Feedback</h2>
                <p className="mt-1 text-sm text-muted-foreground">{pathname}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-md p-1 hover:bg-muted" aria-label="Close">
                <X className="size-4" />
              </button>
            </div>
            <label className="mt-4 block text-sm text-muted-foreground">
              Your name
              <input
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setNamed(event.target.value.trim().length >= 2);
                }}
                className="mt-1 h-9 w-full rounded-lg border border-input bg-card px-2 text-sm text-foreground"
              />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              {SANDBOX_CATEGORIES.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setCategory(item)}
                  className={item === category ? "rounded-full bg-primary px-3 py-1 text-sm text-primary-foreground" : "rounded-full border border-border px-3 py-1 text-sm"}
                >
                  {item}
                </button>
              ))}
            </div>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="What should we know?"
              rows={4}
              className="mt-3 w-full rounded-lg border border-input bg-card px-2 py-2 text-sm text-foreground"
            />
            <div className="mt-3 flex items-center gap-3 text-sm">
              <label className="cursor-pointer rounded-lg border border-border px-3 py-1.5">
                Add image
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    setError("");
                    void compressFeedbackImage(file).then(
                      (data) => setImage(data),
                      (err: Error) => {
                        setImage("");
                        setError(err.message);
                      },
                    );
                  }}
                />
              </label>
              {image ? (
                <button type="button" onClick={() => setImage("")} className="text-muted-foreground hover:text-foreground">
                  Remove image
                </button>
              ) : (
                <span className="text-muted-foreground">Optional</span>
              )}
            </div>
            {image ? <img src={image} alt="" className="mt-2 max-h-40 rounded-lg border border-border" /> : null}
            <p className="mt-2 text-xs text-muted-foreground">
              {sandboxFacts().speed_ms != null ? `Last timing ${sandboxFacts().speed_ms} ms. ` : ""}
              {sandboxFacts().recent_errors.length ? `Recent errors: ${sandboxFacts().recent_errors.length}.` : "Route and timing are saved with this note."}
            </p>
            {error ? <p className="mt-2 text-sm text-rose-700">{error}</p> : null}
            <div className="mt-4 flex justify-end">
              <button type="submit" disabled={!named || !note.trim() || saving} className="h-9 rounded-lg bg-[#1b2433] px-3 text-sm font-semibold text-white disabled:opacity-40">
                {sent || (saving ? "Sending" : "Send")}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
