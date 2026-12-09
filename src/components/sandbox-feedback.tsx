"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, ChevronUp, ImagePlus, MessageSquarePlus, Scissors, X } from "lucide-react";
import { pageLabel } from "@/lib/crew-test-feedback";
import { TEST_MODE_EVENT, isTestAdmitted, isTestMode } from "@/lib/crew-test-mode";
import { SANDBOX_CATEGORIES, sandboxTesterName, type SandboxCategory } from "@/lib/sandbox-client";

type Box = { x: number; y: number; w: number; h: number };

function cropJpeg(source: HTMLCanvasElement, box: Box, viewW: number, viewH: number) {
  const sx = source.width / Math.max(1, viewW);
  const sy = source.height / Math.max(1, viewH);
  const ox = Math.max(0, Math.min(source.width - 1, Math.round(box.x * sx)));
  const oy = Math.max(0, Math.min(source.height - 1, Math.round(box.y * sy)));
  const srcW = Math.max(1, Math.min(source.width - ox, Math.round(box.w * sx)));
  const srcH = Math.max(1, Math.min(source.height - oy, Math.round(box.h * sy)));
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("That snip could not be saved.");
  let outMax = 1280;
  let quality = 0.72;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const scale = Math.min(1, outMax / Math.max(srcW, srcH));
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    ctx.drawImage(source, ox, oy, srcW, srcH, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", quality);
    if (data.length <= 140_000) return data;
    if (quality > 0.45) quality = Math.round((quality - 0.08) * 100) / 100;
    else outMax = Math.round(outMax * 0.7);
  }
  throw new Error("That snip is too large. Draw a smaller box.");
}

async function captureViewport() {
  const { domToCanvas } = await import("modern-screenshot");
  return domToCanvas(document.body, {
    scale: 1,
    backgroundColor: "#e7edf4",
    timeout: 8000,
    font: false,
    features: { restoreScrollPosition: true },
    filter: (node) => !(node instanceof Element && node.closest("[data-snip-hide]")),
  });
}

function SnipDrag({ onDone, onCancel }: { onDone: (jpeg: string) => void; onCancel: (message?: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const box = useRef<Box | null>(null);
  const [drag, setDrag] = useState<Box | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return createPortal(
    <div
      ref={host}
      data-snip-hide="1"
      className="fixed inset-0 z-[200] cursor-crosshair"
      onPointerDown={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        start.current = point;
        const next = { ...point, w: 0, h: 0 };
        box.current = next;
        setDrag(next);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!start.current) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        const next = {
          x: Math.min(start.current.x, x),
          y: Math.min(start.current.y, y),
          w: Math.abs(x - start.current.x),
          h: Math.abs(y - start.current.y),
        };
        box.current = next;
        setDrag(next);
      }}
      onPointerUp={() => {
        const chosen = box.current;
        start.current = null;
        const view = host.current;
        if (!chosen || !view || chosen.w < 12 || chosen.h < 12) return;
        const hide = host.current;
        if (hide) hide.style.visibility = "hidden";
        window.setTimeout(() => {
          void captureViewport()
            .then((frame) => {
              const body = document.body.getBoundingClientRect();
              onDone(
                cropJpeg(
                  frame,
                  {
                    x: chosen.x - body.left,
                    y: chosen.y - body.top,
                    w: chosen.w,
                    h: chosen.h,
                  },
                  Math.max(body.width, 1),
                  Math.max(body.height, 1),
                ),
              );
            })
            .catch((error: unknown) => {
              onCancel(error instanceof Error ? error.message : "That snip could not be saved.");
            });
        }, 40);
      }}
    >
      <p className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-black bg-white/95 px-3 py-1 font-sans text-sm font-medium text-black shadow-md">
        Drag a box. Esc cancels.
      </p>
      {drag && drag.w > 0 ? (
        <div
          className="pointer-events-none absolute rounded-sm border-2 border-black"
          style={{ left: drag.x, top: drag.y, width: drag.w, height: drag.h, boxShadow: "0 0 0 9999px rgba(27,36,51,0.28)" }}
        />
      ) : null}
    </div>,
    document.body,
  );
}

/** Feedback button in the bottom-right corner while testing. Snips and the page address go to the work log. */
export function SandboxFeedback() {
  const pathname = usePathname() || "/";
  const photoRef = useRef<HTMLInputElement>(null);
  const [testing, setTesting] = useState(false);
  const [open, setOpen] = useState(false);
  const [snipping, setSnipping] = useState(false);
  const [category, setCategory] = useState<SandboxCategory>("Bug");
  const [note, setNote] = useState("");
  const [shots, setShots] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const [reduced, setReduced] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [extra, setExtra] = useState(0);
  const [extraW, setExtraW] = useState(0);
  const dragged = useRef(false);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("crew-feedback-spot-v2");
      if (!raw) return;
      const saved = JSON.parse(raw) as { x: number; y: number };
      if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) setSpot(saved);
    } catch {
      // keep the default corner
    }
  }, []);

  useEffect(() => {
    const sync = () => setTesting(isTestMode() && isTestAdmitted());
    sync();
    window.addEventListener(TEST_MODE_EVENT, sync);
    return () => window.removeEventListener(TEST_MODE_EVENT, sync);
  }, []);

  const here = pageLabel(pathname);
  const publicPage = pathname === "/sign-in" || pathname.startsWith("/sign-in/");
  if (!testing || publicPage) return null;

  const cardPx = Math.min(488, Math.max(400, 440 + extra));
  const cardW = Math.min(424, Math.max(352, 384 + extraW));

  function addPhoto(file: File) {
    setError("");
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("That photo could not be added.");
        ctx.drawImage(img, 0, 0);
        const jpeg = cropJpeg(
          canvas,
          { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight },
          img.naturalWidth,
          img.naturalHeight,
        );
        setShots((list) => [...list, jpeg].slice(0, 6));
        setSnipping(false);
        setOpen(true);
      } catch (error) {
        setError(error instanceof Error ? error.message : "That photo could not be added.");
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError("That photo could not be added.");
    };
    img.src = url;
  }

  function submit() {
    const saying = note.trim();
    if ((!saying && shots.length === 0) || saving) return;
    setSaving(true);
    setError("");
    void fetch("/api/uat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category,
        note: saying,
        page: here,
        url: window.location.href,
        tester: sandboxTesterName() || "Tester",
        shots,
      }),
    })
      .then(async (res) => {
        setSaving(false);
        if (!res.ok) {
          setError("That note did not save. Try again.");
          return;
        }
        setNote("");
        setShots([]);
        setSent("Sent");
        window.setTimeout(() => setSent(""), 1800);
      })
      .catch(() => {
        setSaving(false);
        setError("That note did not save. Check the connection and try again.");
      });
  }

  const canSend = (note.trim().length > 0 || shots.length > 0) && !saving && !sent;

  function moveCard(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    const card = (event.currentTarget.closest("[data-feedback-card]") as HTMLElement | null) ?? event.currentTarget;
    const rect = card.getBoundingClientRect();
    const origin = { px: event.clientX, py: event.clientY, left: rect.left, top: rect.top, w: rect.width, h: rect.height };
    dragged.current = false;
    let latest = spot;
    function onMove(ev: PointerEvent) {
      if (Math.abs(ev.clientX - origin.px) + Math.abs(ev.clientY - origin.py) < 12) return;
      dragged.current = true;
      const maxX = Math.max(8, window.innerWidth - origin.w - 8);
      const maxY = Math.max(8, window.innerHeight - origin.h - 8);
      latest = {
        x: Math.min(Math.max(8, origin.left + ev.clientX - origin.px), maxX),
        y: Math.min(Math.max(8, origin.top + ev.clientY - origin.py), maxY),
      };
      setSpot(latest);
    }
    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (latest) {
        try {
          sessionStorage.setItem("crew-feedback-spot-v2", JSON.stringify(latest));
        } catch {
          // the card still stays where it was dropped this visit
        }
      }
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function resizeCard(event: ReactPointerEvent<HTMLElement>, axis: "x" | "y" | "both") {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startW = extraW;
    const startH = extra;
    const startSpot = spot;
    function onMove(ev: PointerEvent) {
      let nextW = startW;
      let nextH = startH;
      if (axis !== "y") nextW = Math.min(40, Math.max(-32, startW + (startX - ev.clientX)));
      if (axis !== "x") nextH = Math.min(48, Math.max(-40, startH + (startY - ev.clientY)));
      if (axis !== "y") setExtraW(nextW);
      if (axis !== "x") setExtra(nextH);
      if (startSpot) {
        setSpot({
          x: Math.max(8, startSpot.x - (nextW - startW)),
          y: Math.max(8, startSpot.y - (nextH - startH)),
        });
      }
    }
    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  if (hidden) {
    return (
      <button
        type="button"
        data-snip-hide="1"
        aria-label="Show feedback"
        onClick={() => setHidden(false)}
        className="fixed right-6 bottom-6 z-[70] inline-flex h-10 items-center gap-2 rounded-full border border-[#d5dde8] bg-white px-4 font-sans text-sm font-semibold text-[#1b2433] shadow-lg print:hidden"
      >
        <MessageSquarePlus className="size-4" />
        Feedback
      </button>
    );
  }

  // Floats in the bottom-right corner, outside the page layout, so it never squeezes the schedule.
  // Phones: sits above the tab bar. Closed it is one small button; open it is a card that scrolls
  // inside itself on short screens.
  const corner =
    "fixed right-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-[70] sm:right-6 sm:bottom-6 print:hidden";
  const placed = spot ? "fixed z-[70] print:hidden" : corner;
  const cardHeight = open && !reduced && !snipping ? cardPx : 48;
  const frameW = typeof window === "undefined" ? cardW : Math.min(cardW, window.innerWidth - 24);
  const frameH = typeof window === "undefined" ? cardHeight : Math.min(cardHeight, window.innerHeight - 24);
  const placedStyle = spot && typeof window !== "undefined"
    ? {
        left: Math.min(Math.max(12, spot.x), Math.max(12, window.innerWidth - frameW - 12)),
        top: Math.min(Math.max(12, spot.y), Math.max(12, window.innerHeight - frameH - 12)),
        right: "auto" as const,
        bottom: "auto" as const,
        width: frameW,
      }
    : undefined;

  return (
    <>
      {!open && !snipping ? (
        <button
          type="button"
          data-snip-hide="1"
          data-feedback-card=""
          title="Drag to move"
          onPointerDown={moveCard}
          onClick={() => {
            if (dragged.current) return;
            setError("");
            setOpen(true);
          }}
          style={placedStyle}
          className={`${placed} inline-flex h-10 cursor-grab items-center gap-2 rounded-full border border-[#d5dde8] bg-white px-4 font-sans text-sm font-semibold text-[#1b2433] shadow-lg hover:bg-[#f6f8fb] active:cursor-grabbing ${
            dragging ? "invisible" : ""
          }`}
        >
          <MessageSquarePlus className="size-4" />
          Feedback
          {shots.length || note.trim() ? <span className="size-2 rounded-full bg-[#2563eb]" aria-label="Draft waiting" /> : null}
        </button>
      ) : null}

      {snipping ? (
        // Snip mode: a slim bar so the tester can scroll and click around before drawing the box.
        <div
          data-snip-hide="1"
          data-feedback-card=""
          style={placedStyle}
          className={`${placed} flex w-[min(22rem,calc(100vw-1.5rem))] items-center gap-2 rounded-[16px] border border-[#d5dde8] bg-white p-2 pl-4 font-sans text-[#1b2433] shadow-xl ${
            dragging ? "invisible" : ""
          }`}
        >
          <p className="min-w-0 flex-1 cursor-grab text-[13px] leading-snug active:cursor-grabbing" title="Drag to move" onPointerDown={moveCard}>Go to what you want to show, then press Snip.</p>
          <button
            type="button"
            onClick={() => {
              setError("");
              setDragging(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-[#1b2433] px-3.5 text-sm font-semibold text-white"
          >
            <Scissors className="size-4" />
            Snip
          </button>
          <button
            type="button"
            onClick={() => {
              setSnipping(false);
              setOpen(true);
            }}
            className="h-9 rounded-[10px] px-3 text-sm font-medium text-[#5d6b80] hover:bg-[#f4f6f9]"
          >
            Cancel
          </button>
        </div>
      ) : null}

      {open && !snipping ? (
        <section
          data-snip-hide="1"
          data-feedback-card=""
          aria-label="Feedback"
          style={{
            ...(placedStyle ?? {}),
            width: reduced ? undefined : frameW,
            height: reduced ? undefined : frameH,
          }}
          className={`${placed} relative flex max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-[16px] border border-[#d5dde8] bg-white font-sans text-[#1b2433] shadow-2xl ${
            dragging ? "invisible" : ""
          }`}
        >
          {!reduced ? (
            <>
              <button type="button" aria-label="Resize wider" onPointerDown={(event) => resizeCard(event, "x")} className="absolute top-8 bottom-8 left-0 z-10 w-2 cursor-ew-resize" />
              <button type="button" aria-label="Resize taller" onPointerDown={(event) => resizeCard(event, "y")} className="absolute inset-x-8 top-0 z-10 h-2 cursor-ns-resize" />
              <button type="button" aria-label="Resize feedback" onPointerDown={(event) => resizeCard(event, "both")} className="absolute top-0 left-0 z-10 size-3 cursor-nwse-resize" />
            </>
          ) : null}
          <header className="flex items-center gap-2 border-b border-[#e6ebf2] px-4 py-3">
            <div className="min-w-0 flex-1 cursor-grab active:cursor-grabbing" onPointerDown={moveCard}>
              <h2 className="text-base leading-tight font-semibold">Feedback</h2>
              <p className="mt-0.5 truncate text-xs text-[#5d6b80]">
                About: {here}
              </p>
            </div>
            <button
              type="button"
              aria-label={reduced ? "Show the note" : "Reduce feedback"}
              onClick={() => setReduced((value) => !value)}
              className="grid size-8 place-items-center rounded-lg text-[#5d6b80] hover:bg-[#f4f6f9]"
            >
              {reduced ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                setHidden(true);
                setOpen(false);
                setReduced(false);
              }}
              className="h-8 rounded-lg px-2 text-sm font-medium text-[#5d6b80] hover:bg-[#f4f6f9]"
            >
              Hide
            </button>
            <button
              type="button"
              aria-label="Close feedback"
              onClick={() => {
                setOpen(false);
                setReduced(false);
              }}
              className="grid size-8 place-items-center rounded-lg text-[#5d6b80] hover:bg-[#f4f6f9]"
            >
              <X className="size-4" />
            </button>
          </header>

          <form
            className={reduced ? "hidden" : "flex min-h-0 flex-1 flex-col"}
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-xs font-semibold text-[#5d6b80]">What kind of note?</legend>
                <div className="grid grid-cols-2 gap-2">
                  {SANDBOX_CATEGORIES.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={item === category}
                      onClick={() => setCategory(item)}
                      className={
                        item === category
                          ? "h-10 rounded-[10px] bg-[#2563eb] px-3 text-sm font-semibold text-white"
                          : "h-10 rounded-[10px] border border-[#d5dde8] bg-white px-3 text-sm font-medium text-[#1b2433] hover:bg-[#f6f8fb]"
                      }
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </fieldset>

              <label className="grid gap-2">
                <span className="text-xs font-semibold text-[#5d6b80]">Comment</span>
                <textarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={4}
                  placeholder="What should we know?"
                  className="min-h-24 w-full resize-none rounded-[10px] border border-[#d5dde8] bg-white px-3 py-2.5 text-sm leading-snug text-[#1b2433] outline-none placeholder:text-[#8a96a8] focus:border-[#1b2433] focus:ring-2 focus:ring-[#1b2433]/10"
                />
              </label>

              <div className="grid gap-2">
                <span className="text-xs font-semibold text-[#5d6b80]">
                  Pictures <span className="font-normal">(optional{shots.length ? `, ${shots.length} of 6` : ""})</span>
                </span>
                {shots.length ? (
                  <div className="grid grid-cols-3 gap-2">
                    {shots.map((shot, index) => (
                      <div key={shot.slice(0, 40) + index} className="relative">
                        <img src={shot} alt={`Picture ${index + 1}`} className="h-20 w-full rounded-lg border border-[#d5dde8] bg-[#f8fafc] object-cover" />
                        <button
                          type="button"
                          aria-label={`Remove picture ${index + 1}`}
                          onClick={() => setShots((list) => list.filter((_, item) => item !== index))}
                          className="absolute top-1 right-1 grid size-6 place-items-center rounded-full border border-[#d5dde8] bg-white/95 text-[#1b2433] shadow-sm"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={shots.length >= 6}
                    onClick={() => {
                      setError("");
                      setSnipping(true);
                    }}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-[#d5dde8] bg-white text-sm font-medium text-[#1b2433] hover:bg-[#f6f8fb] disabled:opacity-50"
                  >
                    <Scissors className="size-4" />
                    Snip the screen
                  </button>
                  <button
                    type="button"
                    disabled={shots.length >= 6}
                    onClick={() => photoRef.current?.click()}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] border border-[#d5dde8] bg-white text-sm font-medium text-[#1b2433] hover:bg-[#f6f8fb] disabled:opacity-50"
                  >
                    <ImagePlus className="size-4" />
                    Add a photo
                  </button>
                </div>
                <input
                  ref={photoRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) addPhoto(file);
                  }}
                />
              </div>

              {error ? (
                <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  {error}
                </p>
              ) : null}
            </div>

            <footer className="border-t border-[#e6ebf2] px-4 py-3">
              <button
                type="submit"
                disabled={!canSend}
                className={`inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-[10px] text-sm font-semibold transition-colors ${
                  sent
                    ? "bg-emerald-600 text-white"
                    : canSend
                      ? "bg-[#1b2433] text-white hover:bg-[#2a3547]"
                      : "bg-[#e6ebf2] text-[#8a96a8]"
                }`}
              >
                {sent ? (
                  <>
                    <Check className="size-4" />
                    Sent, thank you
                  </>
                ) : saving ? (
                  "Sending..."
                ) : (
                  "Send"
                )}
              </button>
              {!canSend && !sent && !saving ? (
                <p className="mt-1.5 text-center text-[11px] text-[#8a96a8]">Write a comment or add a picture to send.</p>
              ) : null}
            </footer>
          </form>
        </section>
      ) : null}
      {dragging ? (
        <SnipDrag
          onDone={(jpeg) => {
            setShots((list) => [...list, jpeg].slice(0, 6));
            setDragging(false);
            setSnipping(false);
            setOpen(true);
            setError("");
          }}
          onCancel={(message) => {
            setDragging(false);
            if (message) setError(message);
          }}
        />
      ) : null}
    </>
  );
}
