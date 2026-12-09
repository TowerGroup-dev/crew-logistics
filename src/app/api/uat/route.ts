import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE, readSession } from "@/lib/crew-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WORKLOG = (process.env.WORKLOG_URL || "https://oyeworklog.vercel.app").replace(/\/$/, "");

/** Files a User Acceptance Testing note into the work log. Testers do not see that log. */
export async function POST(request: Request) {
  const jar = await cookies();
  if (!readSession(jar.get(SESSION_COOKIE)?.value)) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const text = await request.text();
  if (text.length > 1_200_000) return NextResponse.json({ error: "Too large." }, { status: 413 });
  let body: { tester?: string } = {};
  try {
    body = JSON.parse(text) as { tester?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const res = await fetch(`${WORKLOG}/api/uat`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-uat-token": process.env.UAT_INBOX_TOKEN || "ta-inbox-7f3c9a2e6b14",
    },
    body: JSON.stringify({ ...body, app: "Crew Schedule" }),
  });
  const payload = await res.text();
  return new NextResponse(payload, { status: res.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
