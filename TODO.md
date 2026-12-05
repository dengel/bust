# TODO

Ideas to review. Nothing here is committed to.

## Pending from earlier work

- [ ] Update the Twilio campaign form for the entry/UNDO notices to the other person, then merge the `terms-notices` branch and push (this publishes the terms page).
- [ ] Person B: STOP then START, and confirm the START reply arrives.
- [ ] First-time START got no reply for Person B (2026-10-05). Only reproducible with a number that has never texted Buster.

## Fixes

- [x] **First-time YES/START gets no reply (likely cause of the Person B issue).** Fixed 2026-12-04: Worker replies unless the stored status is 'no' (STOP). Still to confirm with a never-seen number: exactly one reply. Original note:** YES is in Twilio's opt-in list, so the webhook arrives with `OptOutType=START` and the Worker stays silent (`src/index.js:36`), but Twilio seems to reply only for numbers that were previously opted out. Fix: if keyword is `yes` and there is no stored consent row, send `KEYWORD_REPLIES.yes` even when `OptOutType` is set. Confirm first via `wrangler tail` (look for `keyword=yes OptOutType=START`) with a fresh number.
- [ ] **Decide on entry/UNDO notices.** Live since 2026-10-17 but the terms page (`terms-notices` branch) doesn't list them. Keep: update campaign form, merge, push. Or revert `91f524b`. Bundle with `PAID 40` and the BUST reminder if keeping, since both also change what Buster sends.
- [ ] **Message lost on D1 error.** MessageSid is marked processed before the work (`src/index.js:27`), so a Twilio retry after a failure is ignored. Mark it after success, or in the same `DB.batch` as the write.
- [ ] **Non-atomic entry + balance read.** Simultaneous texts can double-fire or miss a BUST alert. Use `DB.batch` for insert + balance. Low priority with two users.
- [ ] **Handler tests.** Only `logic.js` is tested; the consent gate, UNDO, and PAID flows in `index.js` have none.
- [ ] **HISTORY length.** 10 lines with 80-char notes can run 6+ SMS segments. Cap lines or truncate notes in history.

## Features

Ranked by usefulness for the effort.

1. [ ] **Partial payments: `PAID 40`.** Record a payment of any amount at any time and reduce the balance. Plain `PAID` stays as is (clears the full balance). Notify the other person.
2. [ ] **Unpaid BUST reminder.** If no `PAID` within N days of a BUST, text both people once. Needs a Cloudflare cron trigger (free). First message Buster sends without anyone texting first: add it to the terms page and campaign.
3. [ ] **Split entries: `SPLIT 84 dinner`.** Logs half the amount. Only worth it if you often pay for shared things.
4. [ ] **`LIMIT 150`.** Change the BUST threshold by text. Today it's the `BUST_THRESHOLD_DOLLARS` var.
5. [ ] **`QUIET` / `LOUD`.** Per-person mute for entry notices. BUST and settled texts still go out.
6. [ ] **`MONTH` summary.** Totals this month by person, optionally by note.
7. [ ] **Edit the last note: `NOTE groceries`.** Fix a typo'd note without UNDO + re-entry.

## Reliability

- [ ] **Alert on failed notices.** `sendSms` only logs failures (`src/twilio.js`), so a missed notice to the other person goes unnoticed. Option: reply to the sender "Couldn't notify Sam", or check Twilio's error log weekly.
- [ ] **D1 backup.** Periodic `wrangler d1 export` of the ledger, or a cron that emails a CSV.
- [ ] **Prune `processed`.** The MessageSid dedupe table grows forever. Rows older than 30 days can go. Tiny, low priority.
