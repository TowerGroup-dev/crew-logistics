"use client";

export const SANDBOX_CATEGORIES = ["Bug", "Confusing", "Slow", "Suggestion"] as const;
export type SandboxCategory = (typeof SANDBOX_CATEGORIES)[number];

const APP = "Crew Schedule";
const NAME = "crew-sandbox-tester";
const SESSION = "crew-sandbox-session";
const TEST_NAME = "crew-test-name";

const recentErrors: string[] = [];
let lastSpeed: number | null = null;
let telemetryOn = false;
let viewStarted = 0;
let lastPath = "";

export function sandboxTesterName() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(NAME) || sessionStorage.getItem(TEST_NAME) || "";
}

export function setSandboxTesterName(name: string) {
  const clean = name.trim();
  localStorage.setItem(NAME, clean);
  sessionStorage.setItem(TEST_NAME, clean);
}

export function sandboxSessionId() {
  let id = localStorage.getItem(SESSION);
  if (!id) {
    id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(SESSION, id);
  }
  return id;
}

export function sandboxEntered() {
  return typeof window !== "undefined" && sessionStorage.getItem("crew-sandbox") === "1";
}

function context() {
  const scale = window.visualViewport?.scale || window.devicePixelRatio || 1;
  const filters: Record<string, string> = {};
  new URLSearchParams(window.location.search).forEach((value, key) => {
    filters[key] = value;
  });
  return {
    app_name: APP,
    route: window.location.pathname,
    view: document.title,
    ui_state: { filters, zoom: String(Math.round(scale * 100) / 100) },
    tester_id: sandboxSessionId(),
    tester_name: sandboxTesterName() || "Unnamed tester",
    session_id: sandboxSessionId(),
    browser: navigator.userAgent.slice(0, 180),
    viewport: `${window.innerWidth}x${window.innerHeight}`,
  };
}

export function noteSandboxError(message: string) {
  recentErrors.push(message.slice(0, 300));
  if (recentErrors.length > 5) recentErrors.shift();
}

export function noteSandboxSpeed(ms: number) {
  lastSpeed = ms;
}

export function sandboxFacts() {
  return { speed_ms: lastSpeed, recent_errors: [...recentErrors] };
}

export function postTelemetry(extra: { kind: "view" | "interaction" | "error" | "slow"; duration_ms: number | null; message?: string }) {
  const body = JSON.stringify({ ...context(), ...extra, at: new Date().toISOString() });
  if (navigator.sendBeacon) {
    navigator.sendBeacon("/api/sandbox/telemetry", new Blob([body], { type: "application/json" }));
    return;
  }
  void fetch("/api/sandbox/telemetry", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
}

const IMAGE_LIMIT = 160_000;

/** Shrink a picture so the note can carry it. */
export function compressFeedbackImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Choose an image."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("That image could not be read."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("That image could not be read."));
      img.onload = () => {
        const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("That image could not be read."));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let quality = 0.72;
        let data = canvas.toDataURL("image/jpeg", quality);
        while (data.length > IMAGE_LIMIT && quality > 0.4) {
          quality = Math.round((quality - 0.08) * 100) / 100;
          data = canvas.toDataURL("image/jpeg", quality);
        }
        if (data.length > IMAGE_LIMIT) {
          reject(new Error("That image is still too large. Try a smaller one."));
          return;
        }
        resolve(data);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function postFeedback(input: { category: SandboxCategory; note: string; image?: string | null }) {
  return fetch("/api/sandbox/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...context(), category: input.category, note: input.note.slice(0, 2000), image: input.image || null, ...sandboxFacts() }),
  });
}

/** Speed and error log for an open sandbox session. Safe to call more than once. */
export function startSandboxTelemetry() {
  if (telemetryOn || typeof window === "undefined") return;
  telemetryOn = true;
  viewStarted = performance.now();
  lastPath = window.location.pathname;
  const sendView = (path: string) => {
    const ms = Math.round(performance.now() - viewStarted);
    noteSandboxSpeed(ms);
    postTelemetry({ kind: "view", duration_ms: ms, message: path });
    if (ms > 1000) postTelemetry({ kind: "slow", duration_ms: ms, message: `View over 1s: ${path}` });
  };
  window.setTimeout(() => sendView(lastPath), 0);
  let down = 0;
  document.addEventListener("pointerdown", () => { down = performance.now(); }, true);
  document.addEventListener("pointerup", () => {
    if (!down) return;
    const ms = Math.round(performance.now() - down);
    down = 0;
    if (ms > 1000) {
      noteSandboxSpeed(ms);
      postTelemetry({ kind: "slow", duration_ms: ms, message: "Interaction over 1s" });
    }
  }, true);
  window.addEventListener("error", (event) => {
    const message = String(event.message || "Error").slice(0, 300);
    noteSandboxError(message);
    postTelemetry({ kind: "error", duration_ms: null, message });
  });
  window.setInterval(() => {
    if (window.location.pathname === lastPath) return;
    lastPath = window.location.pathname;
    viewStarted = performance.now();
    window.setTimeout(() => sendView(lastPath), 0);
  }, 800);
}
