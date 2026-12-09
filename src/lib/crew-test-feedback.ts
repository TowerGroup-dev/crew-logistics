/**
 * Name of the control a tester clicked, so feedback is about Search, a camp chip,
 * a person row, and so on  -  not a generic page note.
 */

const PAGES: Record<string, string> = {
  "/": "Overview",
  "/month": "Calendar, Month",
  "/year": "Calendar, Year",
  "/list": "Calendar, List",
  "/employees": "Employees",
  "/travel": "Travel",
  "/accommodation": "Accommodation",
  "/planning": "Crew-Project Overlook",
  "/reports": "Reports",
  "/settings": "Settings",
  "/actions": "Actions",
  "/alerts": "Alerts",
};

/** The page they are actually on, such as Crew-Project Overlook or Travel. */
export function pageLabel(path: string) {
  const keys = Object.keys(PAGES).filter((key) => key !== "/").sort((a, b) => b.length - a.length);
  const hit = keys.find((key) => path === key || path.startsWith(`${key}/`));
  return hit ? PAGES[hit] : path === "/" ? PAGES["/"] : path;
}
export function pickArea(candidates: string[]): string {
  for (const raw of candidates) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (text.length >= 2 && text.length <= 80) return text;
  }
  return "This page";
}

function ownLabel(el: Element): string {
  const aria = el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("title");
  if (aria) return aria;
  const tag = el.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") {
    return el.getAttribute("name") || el.getAttribute("id") || "";
  }
  if (["button", "a", "label", "th", "h1", "h2", "h3", "summary"].includes(tag)) {
    return el.textContent || "";
  }
  return "";
}

/** Walk from the clicked element up to a heading or control with a name. */
export function areaFromElement(start: Element | null): string {
  if (!start || start.closest("[data-crew-test-chrome]")) return "This page";
  const candidates: string[] = [];
  let el: Element | null = start;
  for (let i = 0; el && i < 8; i++, el = el.parentElement) {
    const label = ownLabel(el);
    if (label) candidates.push(label);
  }
  return pickArea(candidates);
}
