import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/crew-auth";
import { appendTelemetry, matchTelemetry, proxyHub, readTelemetry, type SandboxTelemetry } from "@/lib/sandbox-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function allowed(request: Request) {
  const token = process.env.SANDBOX_HUB_TOKEN;
  if (token && request.headers.get("x-sandbox-token") === token) return true;
  const jar = await cookies();
  return Boolean(readSession(jar.get(SESSION_COOKIE)?.value));
}

function asEvent(value: unknown): SandboxTelemetry | null {
  if (!value || typeof value !== "object") return null;
  const row = value as SandboxTelemetry;
  if (!row.app_name || !row.route || !row.session_id || !row.kind) return null;
  return { ...row, at: row.at || new Date().toISOString(), tester_name: row.tester_name || "Unnamed tester", tester_id: row.tester_id || row.session_id, duration_ms: row.duration_ms ?? null };
}

export async function POST(request: Request) {
  const proxied = await proxyHub(request);
  if (proxied) return proxied;
  if (!(await allowed(request))) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const text = await request.text();
  if (text.length > 200_000) return NextResponse.json({ error: "Too large." }, { status: 413 });
  let body: { events?: unknown[] } & Record<string, unknown> = {};
  try {
    body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const incoming = Array.isArray(body.events) ? body.events : [body];
  const clean = incoming.map(asEvent).filter((row): row is SandboxTelemetry => Boolean(row)).slice(0, 50);
  if (!clean.length) return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
  await appendTelemetry(clean);
  return NextResponse.json({ ok: true });
}

export async function GET(request: Request) {
  const proxied = await proxyHub(request);
  if (proxied) return proxied;
  if (!(await allowed(request))) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const url = new URL(request.url);
  const days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 14));
  const query = { app: url.searchParams.get("app") || "", tester: url.searchParams.get("tester") || "" };
  const events = (await readTelemetry(days)).filter((row) => matchTelemetry(row, query));
  return NextResponse.json({ events }, { headers: { "Cache-Control": "no-store" } });
}
