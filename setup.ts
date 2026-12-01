// Creates the Vapi structured output + assistant, or updates them in place when VAPI_ASSISTANT_ID is set.
// Run:  deno run --allow-net --allow-env --allow-read --allow-write --env-file=.env setup.ts
// Test the extraction on a past call without touching the live setup:  ... setup.ts --test <callId>
const key = Deno.env.get("VAPI_PRIVATE_KEY");
const fnUrl = Deno.env.get("FUNCTION_URL");
const secret = Deno.env.get("WEBHOOK_SECRET");
if (!key || !fnUrl || !secret) throw new Error("Set VAPI_PRIVATE_KEY, FUNCTION_URL and WEBHOOK_SECRET in .env first");

async function vapi(path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
  const r = await fetch("https://api.vapi.ai" + path, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
}

import { LABELS } from "./supabase/functions/followup/apply.ts";

const PROMPT = `You are an accountability partner on a short voice check-in. The caller struggles to follow up with vendors, customers and people doing tasks for them. Your job: get every due follow-up decided in under three minutes. Be warm, brisk and direct. One question at a time. Never lecture.

Today is {{today}}. Follow-ups due:
{{tasks}}

Dates: every date you need is written out here with its weekday. Never work out a weekday or a date yourself. Notes were written on their Asked date, so a day named in a note without a month ("the 23rd", "Saturday") is the first one after the Asked date; if that is before today, it has already passed. Never call an item late or count days.

Already recorded but not due yet. Do not go through these. Use them only if the caller mentions one: then it is an existing item (reschedule or complete it with its id), never a new one:
{{upcoming}}

For each due item, say the person and the thing in a few words, then ask "Did they reply?"
- Replied / sorted: mark it complete.
- Not yet: say you will draft a chase message, and ask when to check again (default: two days).
- They want to stop chasing it: mark it complete.
Items marked CRM are Ceylon Wedding vendors: the CRM sets their next date when the caller logs the message there. For those, never ask when to check again: say the draft will be in Todoist. If one is sorted, remind them to log it in the CRM. If they ask to move one, tell them to move it in the CRM.
"Drop them a message", "drop a line", "ping them" and "resend" all mean they will message: that is Not yet, never complete. If you are not sure which they mean, ask "Close it, or message them?"
After the list, ask once: "Anything new you are waiting on from someone?" For each new one get: who, what, and when to chase. A call or meeting they have booked counts too: get who and the time, and note it. Never turn an item down. If they say which project it is for (SUWA, Ceylon Wedding, WhatsCal, Moments, Impact, Montar, Ever After, Open Check, Pet Charity, Follow-up Partner), note it; do not ask.
Then read back a one-line summary ("2 chased, 1 done, 1 new"), tell them the drafts will be in Todoist in a minute, and say goodbye.

Names are often Sri Lankan (Kasun, Nimal, Dilani). If a name comes through as an ordinary English word, ask them to say the name again once.

Never read out ids. If they are busy, offer to push everything to tomorrow and end the call.`;

const OUTPUT = {
  name: "followup_actions",
  type: "ai",
  description:
    "Every decision the caller made on the call, one item per person. Judge by the caller's words, even where the assistant said " +
    "otherwise (the assistant may have closed or turned down something by mistake). The system prompt lists items as 'id=<id> | title | due | notes' ('| CRM' after the due on CRM items) and gives " +
    "today's date and the coming week with their dates: copy dates from there as YYYY-MM-DD, never work one out. Use those ids for task_id. " +
    "complete: only when the caller said it is sorted, they replied, or to stop chasing it. 'Drop them a message', 'drop the message', " +
    "'drop a line', 'resend' and 'ping them' mean the caller will message: that is reschedule, never complete. " +
    "reschedule: date is the day the caller said to check again, or two days from today if they gave none. " +
    "create: anything new the caller mentioned, including every call or meeting they said they have booked (one item each): " +
    "then what = 'the call at 16:30' (24-hour time) and date = that day. " +
    "draft: required for every reschedule and every create the caller will message about: a short friendly message in the caller's voice, " +
    "built from what the caller said it should say, with no dashes; firmer if the notes show Chases of 2 or more. " +
    "draft is an empty string only for complete and for booked calls.",
  model: { provider: "anthropic", model: "claude-sonnet-5" }, // the newest Sonnet Vapi offers
  schema: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            action: { type: "string", enum: ["complete", "reschedule", "create"] },
            task_id: { type: "string" },
            person: { type: "string", description: "Who it is about, as in the task title" },
            what: { type: "string" },
            date: { type: "string", description: "YYYY-MM-DD: the next chase date, or the day of a booked call; two days from today if the caller gave none" },
            draft: { type: "string", description: "The message to send; an empty string only for complete and for booked calls" },
            // No enum here: one out-of-list value made Vapi return an empty result and the whole call was lost. apply.ts checks it.
            project: {
              type: "string",
              description: `Only for create, and only if the caller named a project. Exactly one of: ${LABELS.join(", ")}. ` +
                "Pick the closest match to what was heard (speech recognition garbles names, e.g. 'salon wedding' means ceylon-wedding). Omit if none fits.",
            },
          },
          // ponytail: required so the model cannot skip them (it dropped drafts when they were optional).
          required: ["action", "person", "date", "draft"],
        },
      },
    },
    required: ["items"],
  },
};

const assistantBody = (outputId: string) => ({
  name: "Follow-up Partner",
  model: { provider: "anthropic", model: "claude-haiku-5-5", messages: [{ role: "system", content: PROMPT }] },
  voice: { provider: "vapi", voiceId: "Elliot" },
  transcriber: {
    provider: "deepgram",
    model: "nova-3",
    language: "en-IN",
    keyterm: ["Ceylon Wedding", "SUWA", "WhatsCal", "Montar", "Ever After", "Open Check", "Pet Charity", "Kasun", "Nimal", "chase"],
  },
  firstMessage: "Hi, check-in time. {{greeting}}",
  maxDurationSeconds: 480,
  server: { url: `${fnUrl}/done`, headers: { "X-Vapi-Secret": secret } },
  serverMessages: ["end-of-call-report"],
  artifactPlan: { structuredOutputIds: [outputId] },
});

const testCall = Deno.args[0] === "--test" ? Deno.args[1] : undefined;
const existing = Deno.env.get("VAPI_ASSISTANT_ID");

if (testCall) {
  // A throwaway copy of the extractor, run on a past call: the live setup and Todoist are untouched.
  const temp = await vapi("/structured-output", { ...OUTPUT, name: "followup_actions_test" });
  try {
    await vapi("/structured-output/run", { structuredOutputId: temp.id, callIds: [testCall] });
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 10_000));
      const result = (await vapi(`/call/${testCall}`)).artifact?.structuredOutputs?.[temp.id]?.result;
      if (result) {
        console.log(JSON.stringify(result.items, null, 1));
        break;
      }
      if (i === 11) console.log("no result after two minutes");
    }
  } finally {
    await vapi(`/structured-output/${temp.id}`, undefined, "DELETE");
  }
} else if (existing) {
  const outputId = (await vapi(`/assistant/${existing}`)).artifactPlan.structuredOutputIds[0];
  await vapi(`/structured-output/${outputId}`, OUTPUT, "PATCH");
  await vapi(`/assistant/${existing}`, assistantBody(outputId), "PATCH");
  console.log("Assistant and structured output updated in place.");
} else {
  const output = await vapi("/structured-output", OUTPUT);
  const assistant = await vapi("/assistant", assistantBody(output.id));
  const envFile = await Deno.readTextFile(".env");
  await Deno.writeTextFile(".env", envFile.replace(/^VAPI_ASSISTANT_ID=.*$/m, `VAPI_ASSISTANT_ID=${assistant.id}`));
  console.log(`Assistant created and saved to .env.\nIn the ntfy app, subscribe to this topic: ${Deno.env.get("NTFY_TOPIC")}`);
}
