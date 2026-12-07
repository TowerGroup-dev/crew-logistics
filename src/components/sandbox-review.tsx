"use client";

import { useEffect, useState } from "react";

type Item = {
  id: string;
  app_name: string;
  route: string;
  view: string;
  tester_name: string;
  category: string;
  note: string;
  image?: string | null;
  speed_ms: number | null;
  recent_errors: string[];
  status: string;
  at: string;
  ui_state?: { filters?: Record<string, string>; zoom?: string };
};

type EventRow = {
  app_name: string;
  route: string;
  tester_name: string;
  kind: string;
  duration_ms: number | null;
  message?: string;
  at: string;
  viewport?: string;
  ui_state?: { zoom?: string; filters?: Record<string, string> };
};

const STATUSES = ["New", "In Progress", "Fixed"];

export function SandboxReview() {
  const [app, setApp] = useState("");
  const [tester, setTester] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    const feedbackQuery = new URLSearchParams();
    const speedQuery = new URLSearchParams();
    if (app) {
      feedbackQuery.set("app", app);
      speedQuery.set("app", app);
    }
    if (tester) {
      feedbackQuery.set("tester", tester);
      speedQuery.set("tester", tester);
    }
    if (category) feedbackQuery.set("category", category);
    if (status) feedbackQuery.set("status", status);
    let gone = false;
    void Promise.all([
      fetch(`/api/sandbox/feedback?${feedbackQuery}`, { cache: "no-store" }).then((res) => res.json()),
      fetch(`/api/sandbox/telemetry?${speedQuery}`, { cache: "no-store" }).then((res) => res.json()),
    ])
      .then(([feedback, telemetry]) => {
        if (gone) return;
        if (feedback.error || telemetry.error) {
          setError(feedback.error || telemetry.error);
          return;
        }
        setError("");
        setItems(feedback.items || []);
        setEvents((telemetry.events || []).slice(-40).reverse());
      })
      .catch(() => {
        if (!gone) setError("Could not load feedback.");
      });
    return () => {
      gone = true;
    };
  }, [app, tester, category, status]);

  const apps = [...new Set(items.map((item) => item.app_name))];
  const testers = [...new Set(items.map((item) => item.tester_name))];

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="font-heading text-3xl tracking-tight">Feedback</h1>
        <p className="mt-1 text-sm text-muted-foreground">Feedback and speed logs. Filter by app, tester, category, and status, then mark each note.</p>
      </header>
      <div className="flex flex-wrap gap-3 text-sm">
        <Filter label="App" value={app} onChange={setApp} options={apps} />
        <Filter label="Tester" value={tester} onChange={setTester} options={testers} />
        <Filter label="Category" value={category} onChange={setCategory} options={["Bug", "Confusing", "Slow", "Suggestion"]} />
        <Filter label="Status" value={status} onChange={setStatus} options={STATUSES} />
      </div>
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.id} className="rounded-xl border border-border bg-card px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-medium">
                {item.category} · {item.tester_name} · {item.app_name}
              </p>
              <p className="text-xs text-muted-foreground">{item.at.slice(0, 16).replace("T", " ")}</p>
            </div>
            <p className="mt-2 text-sm">{item.note}</p>
            {item.image ? (
              <a href={item.image} target="_blank" rel="noreferrer" className="mt-2 block w-fit">
                <img src={item.image} alt="" className="max-h-64 rounded-lg border border-border" />
              </a>
            ) : null}
            <p className="mt-2 text-xs text-muted-foreground">
              {item.route}
              {item.ui_state?.zoom ? ` · zoom ${item.ui_state.zoom}` : ""}
              {item.ui_state?.filters && Object.keys(item.ui_state.filters).length ? ` · ${JSON.stringify(item.ui_state.filters)}` : ""}
              {item.speed_ms != null ? ` · ${item.speed_ms} ms` : ""}
              {item.recent_errors.length ? ` · errors: ${item.recent_errors.join("; ")}` : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {STATUSES.map((next) => (
                <button
                  key={next}
                  type="button"
                  onClick={() => {
                    void fetch("/api/sandbox/feedback", {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ id: item.id, status: next }),
                    }).then((res) => {
                      if (!res.ok) return;
                      setItems((current) => current.map((row) => (row.id === item.id ? { ...row, status: next } : row)));
                    });
                  }}
                  className={item.status === next ? "rounded-full bg-primary px-3 py-1 text-xs text-primary-foreground" : "rounded-full border border-border px-3 py-1 text-xs"}
                >
                  {next}
                </button>
              ))}
            </div>
          </li>
        ))}
        {items.length === 0 ? <li className="text-sm text-muted-foreground">No feedback for these filters.</li> : null}
      </ul>
      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg tracking-tight">Speed</h2>
        <ul className="divide-y divide-border rounded-xl border border-border bg-card text-sm">
          {events.map((event, index) => (
            <li key={`${event.at}-${index}`} className="px-4 py-2">
              <span className="font-medium">{event.kind}</span>
              {" · "}
              {event.tester_name} · {event.app_name} · {event.route}
              {event.duration_ms != null ? ` · ${event.duration_ms} ms` : ""}
              {event.ui_state?.zoom ? ` · zoom ${event.ui_state.zoom}` : ""}
              {event.message ? ` · ${event.message}` : ""}
            </li>
          ))}
          {events.length === 0 ? <li className="px-4 py-3 text-muted-foreground">No speed logs for these filters.</li> : null}
        </ul>
      </section>
    </div>
  );
}

function Filter({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: string[] }) {
  return (
    <label className="flex items-center gap-2 text-muted-foreground">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)} className="h-8 rounded-lg border border-input bg-card px-2 text-sm text-foreground">
        <option value="">All</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}
