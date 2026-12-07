import { randomUUID } from "crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/crew-auth";
import { feedbackImage, isCategory, isStatus, matchFeedback, proxyHub, readFeedback, writeFeedback, type SandboxFeedback } from "@/lib/sandbox-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function allowed(request: Request) {
  const token = process.env.SANDBOX_HUB_TOKEN;
  if (token && request.headers.get("x-sandbox-token") === token) return true;
  const jar = await cookies();
  return Boolean(readSession(jar.get(SESSION_COOKIE)?.value));
}

export async function GET(request: Request) {
  const proxied = await proxyHub(request);
  if (proxied) return proxied;
  if (!(await allowed(request))) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const url = new URL(request.url);
  const query = {
    app: url.searchParams.get("app") || "",
    tester: url.searchParams.get("tester") || "",
    category: url.searchParams.get("category") || "",
    status: url.searchParams.get("status") || "",
  };
  const items = (await readFeedback()).filter((row) => matchFeedback(row, query)).sort((a, b) => b.at.localeCompare(a.at));
  return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const proxied = await proxyHub(request);
  if (proxied) return proxied;
  if (!(await allowed(request))) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let body: Partial<SandboxFeedback> = {};
  try {
    body = (await request.json()) as Partial<SandboxFeedback>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!isCategory(body.category) || !body.note?.trim() || !body.route) {
    return NextResponse.json({ error: "Category, note, and route are required." }, { status: 400 });
  }
  const picture = feedbackImage(body.image);
  if (!picture.ok) return NextResponse.json({ error: "That image is too large." }, { status: 400 });
  const row: SandboxFeedback = {
    id: randomUUID(),
    app_name: body.app_name || "Crew Schedule",
    route: body.route,
    view: body.view || body.route,
    ui_state: body.ui_state || {},
    tester_id: body.tester_id || body.session_id || "unknown",
    tester_name: body.tester_name || "Unnamed tester",
    session_id: body.session_id || body.tester_id || "unknown",
    category: body.category,
    note: body.note.trim().slice(0, 2000),
    image: picture.image,
    speed_ms: body.speed_ms ?? null,
    recent_errors: Array.isArray(body.recent_errors) ? body.recent_errors.slice(0, 5).map(String) : [],
    status: "New",
    at: new Date().toISOString(),
  };
  const items = await readFeedback();
  items.push(row);
  await writeFeedback(items.slice(-500));
  return NextResponse.json({ ok: true, item: row });
}

export async function PATCH(request: Request) {
  const proxied = await proxyHub(request);
  if (proxied) return proxied;
  if (!(await allowed(request))) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let body: { id?: string; status?: string } = {};
  try {
    body = (await request.json()) as { id?: string; status?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  if (!body.id || !isStatus(body.status)) return NextResponse.json({ error: "id and status are required." }, { status: 400 });
  const items = await readFeedback();
  const row = items.find((item) => item.id === body.id);
  if (!row) return NextResponse.json({ error: "Not found." }, { status: 404 });
  row.status = body.status;
  await writeFeedback(items);
  return NextResponse.json({ ok: true, item: row });
}
