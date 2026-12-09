import { promises as fs } from "fs";
import path from "path";
import { dataDir } from "@/lib/crew-store-server";

export const SANDBOX_CATEGORIES = ["Bug", "Confusing", "Slow", "Suggestion"] as const;
export const SANDBOX_STATUSES = ["New", "In Progress", "Fixed"] as const;
export type SandboxCategory = (typeof SANDBOX_CATEGORIES)[number];
export type SandboxStatus = (typeof SANDBOX_STATUSES)[number];

export type SandboxFeedback = {
  id: string;
  app_name: string;
  route: string;
  view: string;
  ui_state: { filters?: Record<string, string>; zoom?: string };
  tester_id: string;
  tester_name: string;
  session_id: string;
  category: SandboxCategory;
  note: string;
  image?: string | null;
  speed_ms: number | null;
  recent_errors: string[];
  status: SandboxStatus;
  at: string;
};

export type SandboxTelemetry = {
  app_name: string;
  route: string;
  view?: string;
  ui_state?: { filters?: Record<string, string>; zoom?: string };
  tester_id: string;
  tester_name: string;
  session_id: string;
  browser?: string;
  viewport?: string;
  kind: "view" | "interaction" | "error" | "slow";
  duration_ms: number | null;
  message?: string;
  at: string;
};

export function inboxToken() {
  return process.env.SANDBOX_HUB_TOKEN || "ta-inbox-7f3c9a2e6b14";
}

function requestHost(request: Request) {
  return (request.headers.get("x-forwarded-host") || request.headers.get("host") || new URL(request.url).host).split(",")[0].trim().split(":")[0];
}

/** Notes and speed from this app are filed into Tower Intelligence. Reading stays here. */
export async function proxyHub(request: Request) {
  if (process.env.SANDBOX_HUB_SELF === "1") return null;
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD") return null;
  const host = requestHost(request);
  if (!process.env.SANDBOX_HUB_URL && (host === "localhost" || host === "127.0.0.1")) return null;
  const hub = (process.env.SANDBOX_HUB_URL || "https://estimator.towerarctic.ca").replace(/\/$/, "");
  const url = new URL(request.url);
  if (hub === `${url.protocol}//${host}`) return null;
  const headers = new Headers();
  headers.set("x-sandbox-token", inboxToken());
  headers.set("content-type", "application/json");
  const res = await fetch(`${hub}${url.pathname}${url.search}`, {
    method,
    headers,
    body: await request.text(),
  });
  return new Response(await res.text(), {
    status: res.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export function sandboxDir() {
  if (process.env.SANDBOX_LOG_DIR) return process.env.SANDBOX_LOG_DIR;
  return path.join(dataDir(), "sandbox");
}

function feedbackFile() {
  return path.join(sandboxDir(), "feedback.json");
}

export function isCategory(value: unknown): value is SandboxCategory {
  return SANDBOX_CATEGORIES.includes(value as SandboxCategory);
}

export function isStatus(value: unknown): value is SandboxStatus {
  return SANDBOX_STATUSES.includes(value as SandboxStatus);
}

/** A feedback picture is an optional small JPEG. Empty means no picture. */
export function feedbackImage(value: unknown): { ok: true; image: string | null } | { ok: false } {
  if (value == null || value === "") return { ok: true, image: null };
  if (typeof value !== "string" || !value.startsWith("data:image/jpeg;base64,") || value.length > 180_000) return { ok: false };
  return { ok: true, image: value };
}

export function matchFeedback(
  row: SandboxFeedback,
  query: { app?: string; tester?: string; category?: string; status?: string },
) {
  if (query.app && row.app_name !== query.app) return false;
  if (query.tester && row.tester_name !== query.tester) return false;
  if (query.category && row.category !== query.category) return false;
  if (query.status && row.status !== query.status) return false;
  return true;
}

export function matchTelemetry(row: SandboxTelemetry, query: { app?: string; tester?: string }) {
  if (query.app && row.app_name !== query.app) return false;
  if (query.tester && row.tester_name !== query.tester) return false;
  return true;
}

export async function readFeedback(): Promise<SandboxFeedback[]> {
  try {
    const text = await fs.readFile(feedbackFile(), "utf8");
    const parsed = JSON.parse(text) as SandboxFeedback[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function writeFeedback(rows: SandboxFeedback[]) {
  await fs.mkdir(sandboxDir(), { recursive: true });
  await fs.writeFile(feedbackFile(), JSON.stringify(rows), "utf8");
}

export async function appendTelemetry(rows: SandboxTelemetry[]) {
  if (!rows.length) return;
  await fs.mkdir(sandboxDir(), { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  await fs.appendFile(path.join(sandboxDir(), `telemetry-${day}.jsonl`), rows.map((row) => JSON.stringify(row)).join("\n") + "\n", "utf8");
}

export async function readTelemetry(days = 14): Promise<SandboxTelemetry[]> {
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  let files: string[] = [];
  try {
    files = (await fs.readdir(sandboxDir())).filter((file) => file.startsWith("telemetry-") && file.slice(10, 20) >= since).sort();
  } catch {
    return [];
  }
  const lines: SandboxTelemetry[] = [];
  for (const file of files) {
    const body = await fs.readFile(path.join(sandboxDir(), file), "utf8");
    for (const row of body.split("\n")) {
      if (!row.trim()) continue;
      try {
        lines.push(JSON.parse(row) as SandboxTelemetry);
      } catch {}
    }
  }
  return lines;
}
