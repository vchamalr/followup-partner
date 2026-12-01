import assert from "node:assert/strict";
import { apply, dueWords, itemsOf, todayLine } from "./apply.ts";

const today = "2026-11-18";
const tasks = [{ id: "1", description: "Flower quote\nAsked: 2026-11-16 · Chases: 1\n[Send on WhatsApp](https://wa.me/?text=old)" }];

Deno.test("complete closes the task", () => {
  assert.deepEqual(apply([{ action: "complete", task_id: "1" }], tasks, today).ops, [{ op: "close", id: "1" }]);
});

Deno.test("reschedule bumps chase count and swaps the draft", () => {
  const { ops } = apply([{ action: "reschedule", task_id: "1", date: "2026-11-20", draft: "Hi Nimal, any news?" }], tasks, today);
  assert.deepEqual(ops, [{
    op: "update",
    id: "1",
    due_date: "2026-11-20",
    description: "Flower quote\nAsked: 2026-11-16 · Chases: 2\n[Send on WhatsApp](https://wa.me/?text=Hi%20Nimal%2C%20any%20news%3F)",
  }]);
});

Deno.test("reschedule without a draft keeps the count and drops the stale link", () => {
  const { ops } = apply([{ action: "reschedule", task_id: "1", date: "2026-11-20" }], tasks, today);
  assert.equal((ops[0] as { description: string }).description, "Flower quote\nAsked: 2026-11-16 · Chases: 1");
});

Deno.test("create builds the task; bad date falls back to +2 days", () => {
  const { ops } = apply([{ action: "create", person: "Kasun", what: "venue contract", date: "Thursday" }], tasks, today);
  assert.deepEqual(ops, [{ op: "create", content: "Chase Kasun: venue contract", due_date: "2026-11-20", description: "Asked: 2026-11-18 · Chases: 0" }]);
});

Deno.test("unknown task id and incomplete create are skipped, not applied", () => {
  const { ops, skipped } = apply([{ action: "complete", task_id: "999" }, { action: "create", person: "Kasun" }], tasks, today);
  assert.equal(ops.length, 0);
  assert.equal(skipped.length, 2);
});

Deno.test("create carries a known project label and drops an unknown one", () => {
  const mk = (project: string) => apply([{ action: "create", person: "Kasun", what: "venue contract", project }], tasks, today).ops[0];
  assert.deepEqual((mk("ceylon-wedding") as { labels?: string[] }).labels, ["ceylon-wedding"]);
  assert.equal("labels" in mk("made-up"), false);
});

Deno.test("dates reach the call in words, weekday included", () => {
  const day = "2026-12-01"; // a Tuesday
  assert.equal(dueWords("2026-12-01", day), "due today");
  assert.equal(dueWords("2026-11-30T09:00:00", day), "due yesterday, Monday 30 November");
  assert.equal(dueWords("2026-11-19", day), "due Thursday 19 November, before today");
  assert.equal(dueWords("2026-12-02", day), "due tomorrow, Wednesday 2 December");
  assert.equal(dueWords("2026-12-04", day), "due Friday 4 December, in 3 days");
  assert.equal(dueWords(undefined, day), "no due date");
  assert.ok(todayLine(day).startsWith("Tuesday 1 December 2026 (2026-12-01). Coming days: Wednesday 2 December (2026-12-02)"));
  assert.ok(todayLine(day).endsWith("Tuesday 8 December (2026-12-08)"));
  assert.equal(todayLine("2026-12-29").split(", ").at(-1), "Tuesday 5 January (2027-01-05)");
});

Deno.test("an Instagram chase gets its draft as text above the DM link, replacing the old one", () => {
  const dmTask = [{ id: "7", description: "Asked: 2026-11-19 · Chases: 0\nBot answered.\nDraft: old text\n[Open the DM](https://instagram.com/x)" }];
  const { ops } = apply([{ action: "reschedule", task_id: "7", date: "2026-12-03", draft: "Hi, any news?" }], dmTask, "2026-12-01");
  assert.equal((ops[0] as { description: string }).description,
    "Asked: 2026-11-19 · Chases: 1\nBot answered.\nDraft: Hi, any news?\n[Open the DM](https://instagram.com/x)");
});

Deno.test("results Vapi sends as a JSON string are read, not lost", () => {
  const items = [{ action: "complete", task_id: "1" }];
  assert.deepEqual(itemsOf({ a: { result: JSON.stringify({ items }) } }), items);
  assert.deepEqual(itemsOf({ a: { result: { items } } }), items);
  assert.equal(itemsOf({ a: { result: "not json" } }), null);
  assert.equal(itemsOf({}), null);
});

Deno.test("a CRM chase gets its draft but keeps its date: the CRM sets it", () => {
  const crmTask = [{ id: "8", description: "Asked: 2026-11-19 · Chases: 0\n[Open the DM](https://instagram.com/x)", crm: true }];
  const { ops } = apply([{ action: "reschedule", task_id: "8", date: "2026-12-03", draft: "Hi, any news?" }], crmTask, "2026-12-01");
  assert.deepEqual(ops, [{ op: "update", id: "8",
    description: "Asked: 2026-11-19 · Chases: 1\nDraft: Hi, any news?\n[Open the DM](https://instagram.com/x)" }]);
});
