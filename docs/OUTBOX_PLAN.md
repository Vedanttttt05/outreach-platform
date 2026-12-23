# Sending through nodemailer-outbox

The plan for replacing `sendStep`'s direct send with [nodemailer-outbox](https://github.com/Vedanttttt05/nodemailer-outbox)
0.2.0. Nothing else about sending changes: the same emails, limits, hours, follow-ups and pages.

## What goes wrong today

`sendStep` saves an `EmailLog` row, sends the email, and removes the row again if sending failed.

1. **Sent twice.** The connection drops after Gmail accepted the email. That looks like a failure, so the row is
   removed and the next run sends the email again.
2. **Stuck.** The app dies after saving the row. The next run finds the row and says "already sent", every time. If
   Gmail never got the email, the lead is skipped forever. If it did, the lead never becomes `SENT` and gets no
   follow-ups.

`tests/db/interrupted.test.ts` reproduces both against a fake mail server.

## How an email goes out

1. A run plans its emails as before: inbox check, follow-ups that are due, then first emails.
2. For each email it waits for its turn, checks the lead, the mailbox and "Who to email", and writes the text.
3. **One transaction** saves the email in the outbox and its `EmailLog` row (`fromPrisma7`). Either both exist or neither.
4. The outbox's worker asks `canSend`, takes the email and sends it.
5. The `sent` event marks the row as sent and moves the lead to `SENT`, `FOLLOWUP_1` or `FOLLOWUP_2`. Nothing else does.
6. The run waits for the result, reports it, and goes on with the next email.

If the run stops while its email is still in the queue (you press Pause or Stop, or sending hours end), the email is
taken back: the lead stays approved and a later run plans it again. So the queue only holds emails between runs after a
crash, or while one waits to be tried again.

## Data

`EmailLog` keeps one row per email. New:

| Column | Meaning |
| --- | --- |
| `sentAt` | Now empty until the mail server took the email. Every count of sent emails uses it, so an open email never counts as sent |
| `outboxId` | The email in the outbox. Empty for emails sent before this change |
| `queuedAt` | When it was saved |
| `resendAskedAt` | You pressed "Resend" and it hasn't gone out again yet |

An email with an empty `sentAt` is **open**. Its state (queued, sending, unknown, failed) is always read from the outbox
and never copied, so the two can't disagree. The package keeps its own tables in the schema `nodemailer_outbox`. It
creates them the first time the app needs them.

`AppSetting` gets two rows: `nextEmailAt` (the pause between emails) and `inboxCheckedAt`.

## The events

All handlers can run twice for the same event, because the package repeats an event until it was handled.

- **sent**: sets `sentAt` only where it is still empty, in one transaction with the lead. The second time nothing is
  empty, so nothing happens. A lead that replied, opted out or bounced in the meantime keeps that status.
- **failed** (certainly not accepted, no retry left): a refused address is a bounce, as today. If the attached resume was
  replaced, the email is taken back and written again by the next run. Anything else waits on the Outreach page.
- **unknown, duplicate, paused**: noted in the log and in the autopilot's activity. The Outreach page shows them.

## What `canSend` checks

It is asked before every attempt, also for retries, resends and emails left over from a crash. All of it is read from the
database or `.env` at that moment, so a restart changes nothing.

| For everybody: no email goes out while | |
| --- | --- |
| Real sending is off, or this computer doesn't send | `DRY_RUN`, `AUTOPILOT_TASKS` |
| It is outside sending hours, or a weekend | `SEND_HOURS`, `SEND_WEEKENDS` |
| You paused sending | Outreach page |
| Too many confirmed mailboxes bounced | the bounce guard |
| The last email was less than 2 to 5 minutes ago | `MIN_DELAY_SEC`, `MAX_DELAY_SEC`, saved in `nextEmailAt` |

| For each email: it is taken back when | |
| --- | --- |
| The lead isn't approved any more, replied, opted out or bounced | |
| Somebody at the company replied, or another email there is open | one conversation per company |
| "Who to email" leaves the company out | first emails |
| Its mailbox isn't confirmed and only confirmed ones get emails | first emails |
| Today's limit is used up, warm-up included | `DAILY_LIMIT`, or `PICKS_DAILY_LIMIT` for companies you added |
| It's a follow-up and the inbox wasn't checked in the last hours | they may have replied |

`canSend` isn't told which email comes next, so it checks every email that could be taken at that moment. The pause
between emails is taken in one database statement, so two computers can't both have the same turn.

An email whose result is unknown counts towards that day's limit, because it may have gone out.

## Taking an email back

`outbox.cancel()` first, then the `EmailLog` row is removed. If the app dies in between, the next look finds a cancelled
email and removes the row. This happens at once when the lead replies, opts out or bounces (inbox check), when you press
"They replied", start a conversation, or reject the contact on the Review page. `canSend` catches whatever is left.

## When the result is unknown

The outbox looks in your Sent folder for 75 minutes. Until it is settled, nobody at that company gets an email: the open
row makes the company count as "in touch" in the queue, for follow-ups, on the Review page and on the LinkedIn list.

A reply to the email, or a bounce of it, proves that it went out, so the inbox check settles it too.

The Outreach page shows:

| | Buttons |
| --- | --- |
| **Unknown**: it may have gone out, and what the Sent folder said | "It was sent", "Resend" |
| **Failed**: certainly not accepted, and why | "Resend" |
| **Paused** by the outbox: login refused, daily limit or account blocked | "Resume sending" |

"Resend" on an unknown email is saved first, and handed to the outbox only when everything in `canSend` allows it. That
way it never sits in the queue, where it could not be taken back (see below).

## Which computer sends, and when the worker runs

Only a computer whose `AUTOPILOT_TASKS` includes `send` (the default, `all`, does) runs the worker or may start a real
run, in the app and in a terminal. Dry runs and "Send me a test" work everywhere. The buttons above work everywhere too:
they only save your answer.

The worker looks into the database every two seconds, which would keep a hosted database awake all day. So it runs only
while a run waits for a result or an open email needs it (being sent, looked up in Sent, or due for another try).

## What stays as it is

Dry run, "Send me a test", mailbox checks, the autopilot's schedule, templates and threads. Test emails still go straight
through Nodemailer: they only go to you, and sending one twice does no harm.

## Tests

With a fake mail server that counts what it **accepted**, a real database, and sending processes that get killed:

- the two bugs above;
- killed or disconnected at every step of a delivery, for first emails and follow-ups;
- every rule of `canSend`, for a new email, after a restart and for a retry;
- replies, opt-outs, bounces and conversations while an email waits;
- the `sent` handler run twice, and two processes at the same time;
- the buttons, and that only the sending computer sends.

## What the package lacks

Written down here instead of worked around.

1. **`canSend` isn't told which email is next.** So it can't let one email pass and hold another. An email that mustn't go
   out now is cancelled and planned again later.
2. **A queued resend can't be taken back.** `cancel()` refuses, because the first attempt may have gone out. If they reply
   in the second between "Resend" and the worker taking it, all sending waits, and the Outreach page says so. A way to
   turn it back into `unknown` would solve this.
3. **No list of emails by state.** The app keeps the ids and asks for each open email.
4. **No event when an email becomes unknown**, only after the last look in Sent. The page reads the state instead.
5. **No "not before" time** for an email, so the pause between emails lives in `canSend`.
6. **The worker polls all the time**, with five loops. A way to run it until there is nothing left to do would help apps on
   databases that sleep.
7. **No time of the attempt.** An email found in Sent gets the time it was found. Its follow-up is counted from then.
8. **The login is fixed when the outbox is created**, so a new Gmail password needs a new outbox.
9. **A pause for the daily limit** needs a person, although it passes by itself the next day.

## Going back

The old version still works with the new column layout as long as no email is open. Settle those on the Outreach page
first. The extra columns and the `nodemailer_outbox` tables can stay.
