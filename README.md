# Follow-up Partner

A voice check-in twice a day about who you are waiting on. Chases live in Todoist (**Other Projects → Follow-ups**), the call runs on Vapi in the browser, and each chase gets a tap-to-send WhatsApp draft.

A task labelled `crm` belongs to the Ceylon Wedding CRM, which sets its date: the call adds a draft to it but never moves it.

## Parts

- `supabase/functions/followup/` — one Edge Function on Supabase project `acnkxzqquggxkntogcut`
  - `POST /notify` decides whether to push and returns it; the database sends it to ntfy
  - `GET /start` the call page fetches today's chase list
  - `POST /done` Vapi reports the call; `apply.ts` turns it into Todoist changes
- `docs/index.html` — the tap-to-talk page (GitHub Pages)
- `setup.ts` — one-off: creates the Vapi assistant
- `.env` — all keys. Never commit it. The same contents go into Supabase → Edge Functions → Secrets, either one secret per line or one secret (any name) holding the whole file.
- `supabase/cron.sql` — the database function and four cron jobs that send the push. The database sends it because ntfy rate-limits (429) the shared address Edge Functions call from. No ntfy account needed.

## Change things

- **Call times:** Supabase → Integrations → Cron. Times are UTC (Sri Lanka = UTC+5:30). Jobs: `followup-am`, `followup-am-retry`, `followup-pm`, `followup-pm-retry`.
- **Pause:** disable those four cron jobs.
- **Send a test push:** run `select private.followup_push('slot=pm');` in the Supabase SQL editor.
- **Deploy the function:** the Supabase MCP `deploy_edge_function` (project `acnkxzqquggxkntogcut`, `verify_jwt` false, files `index.ts` + `apply.ts`); the `supabase` CLI gets killed on this Mac.
- **Project labels:** say the project when adding a chase ("for Ceylon Wedding") and the task gets that Todoist label. The list is `LABELS` in `apply.ts`; after changing it, redeploy the function and update the `project` enum on the Vapi structured output.
- **What it says or saves:** edit `PROMPT` (the call) or `OUTPUT` (what gets saved) in `setup.ts`, then run `deno run --allow-net --allow-env --allow-read --allow-write --env-file=.env setup.ts`: it updates the live assistant in place. First try a change on a past call: add `--test <callId>` (a throwaway copy runs on that call; nothing live or in Todoist changes).
- **Rotate a key:** change it in `.env` and in Supabase secrets. `CRON_KEY` also lives inside `private.followup_push` (re-run `supabase/cron.sql` with the new key).

## Test

```bash
deno test supabase/functions/followup/
```

## Known limits

- Vapi sometimes ends a call with an empty result. The server re-runs the extraction once (up to a minute); if that also fails, a task "Check-in was not saved: say it again" appears in Follow-ups.
- Reads at most 200 tasks from the section.
- It cannot see WhatsApp, so it asks you whether someone replied.
- A push notification can be swiped away. Upgrade path: WhatsApp Business Calling for a real ring.

## Apple Reminders list (reminders-sync/)

A Reminders list called **Follow-ups** mirrors this Todoist section, both ways, every 5 minutes (owner, 30 Nov 2026). Todoist is the main copy: titles and due dates flow to Reminders; ticking a reminder closes the Todoist task; a reminder added to the list (Siri, iPhone, Watch) becomes a task here, so the check-in call asks about it. Nothing in Todoist is ever deleted, and one run never closes more than 10 tasks.

- `reminders-sync/sync.swift` the whole thing; it reads `TODOIST_TOKEN`, `PROJECT_ID` and `SECTION_ID` from this folder's `.env`
- `reminders-sync/install.sh` builds it into `~/Library/Application Support/CW Follow-ups Sync/` and starts the launch agent `com.ceylonwedding.followups-sync`; rerun it after any change (the Mac then asks once more for Reminders access, since the build changes)
- Check the rules: `"~/Library/Application Support/CW Follow-ups Sync/cw-followups-sync" --self-test`; see what a run would do: `--dry-run`; the log is `sync.log` beside it
- Stop it: `launchctl bootout gui/$(id -u)/com.ceylonwedding.followups-sync`
