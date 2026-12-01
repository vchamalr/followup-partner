// Turns what was said on the call into Todoist operations. Pure: no network.

export type Item = {
  action: "complete" | "reschedule" | "create";
  task_id?: string;
  person?: string;
  what?: string;
  date?: string; // YYYY-MM-DD, next chase date
  draft?: string; // WhatsApp message to send
  project?: string; // one of LABELS, if the caller named a project
};

// Todoist labels a new chase may carry. setup.ts lists these in the extraction prompt.
export const LABELS = [
  "suwa", "ceylon-wedding", "whatscal", "moments", "impact",
  "montar", "ever-after", "open-check", "pet-charity", "followup-partner",
];

export type Task = { id: string; description: string; crm?: boolean }; // crm: a CRM promise, whose date the CRM sets

export type Op =
  | { op: "close"; id: string }
  | { op: "update"; id: string; due_date?: string; description: string }
  | { op: "create"; content: string; due_date: string; description: string; labels?: string[] };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function plusDays(today: string, n: number): string {
  const d = new Date(today + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Dates in words for the call. The model got weekdays wrong when left to work them out, so it is never asked to.
export const longDate = (d: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" })
    .format(new Date(d + "T00:00:00Z"));

// "Tuesday 1 December 2026 (2026-12-01). Coming days: Wednesday 2 December (2026-12-02), ..."
export const todayLine = (today: string) =>
  `${longDate(today)} ${today.slice(0, 4)} (${today}). Coming days: ` +
  [1, 2, 3, 4, 5, 6, 7].map((n) => plusDays(today, n)).map((d) => `${longDate(d)} (${d})`).join(", ");

export function dueWords(due: string | undefined, today: string): string {
  if (!due) return "no due date";
  const late = Math.round((Date.parse(today) - Date.parse(due.slice(0, 10))) / 86_400_000);
  const day = longDate(due.slice(0, 10));
  if (late === 0) return "due today";
  if (late === 1) return `due yesterday, ${day}`;
  if (late > 1) return `due ${day}, before today`; // no day counts: the owner's kinder-lateness rule
  if (late === -1) return `due tomorrow, ${day}`;
  return `due ${day}, in ${-late} days`;
}

const waLine = (draft: string) =>
  `[Send on WhatsApp](https://wa.me/?text=${encodeURIComponent(draft)})`;

// Items come from an LLM, so every field is checked before use.
export function apply(
  items: Item[],
  tasks: Task[],
  today: string,
): { ops: Op[]; skipped: Item[] } {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const ops: Op[] = [];
  const skipped: Item[] = [];

  for (const it of items) {
    // ponytail: a missing or malformed date defaults to 2 days out; ask on the call if this bites.
    const due = it.date && DATE.test(it.date) ? it.date : plusDays(today, 2);
    const task = it.task_id ? byId.get(it.task_id) : undefined;

    if (it.action === "create" && it.person && it.what) {
      const lines = [`Asked: ${today} · Chases: 0`];
      if (it.draft) lines.push(waLine(it.draft));
      ops.push({
        op: "create",
        content: `Chase ${it.person}: ${it.what}`,
        due_date: due,
        description: lines.join("\n"),
        ...(it.project && LABELS.includes(it.project) ? { labels: [it.project] } : {}),
      });
    } else if (it.action === "complete" && task) {
      ops.push({ op: "close", id: task.id });
    } else if (it.action === "reschedule" && task) {
      // Keep the context lines, bump the chase count, swap in the new draft.
      const kept = task.description
        .split("\n")
        .filter((l) => !l.startsWith("[Send on WhatsApp]") && !l.startsWith("Draft: "))
        .map((l) =>
          it.draft ? l.replace(/Chases: (\d+)/, (_, n) => `Chases: ${+n + 1}`) : l
        );
      // An Instagram chase (the CRM's, with an Open the DM link) gets the text above that link; the rest a WhatsApp link.
      const dm = kept.findIndex((l) => l.startsWith("[Open the DM]"));
      if (it.draft && dm >= 0) kept.splice(dm, 0, `Draft: ${it.draft}`);
      else if (it.draft) kept.push(waLine(it.draft));
      // A CRM chase keeps its date: the CRM moves it when the owner logs the message (owner's rule, 1 Dec).
      ops.push({ op: "update", id: task.id, ...(task.crm ? {} : { due_date: due }), description: kept.join("\n") });
    } else {
      skipped.push(it);
    }
  }
  return { ops, skipped };
}

// The items said on the call, or null when Vapi reported no result at all.
// Vapi sometimes hands the result over as a JSON string instead of an object: parse it rather than lose the call.
export function itemsOf(structuredOutputs: unknown): Item[] | null {
  const results = (Object.values(structuredOutputs ?? {}) as { result?: unknown }[]).map((o) => {
    try {
      return (typeof o.result === "string" ? JSON.parse(o.result) : o.result) as { items?: Item[] } | undefined;
    } catch {
      return undefined;
    }
  });
  return results.some((r) => Array.isArray(r?.items)) ? results.flatMap((r) => r?.items ?? []) : null;
}
