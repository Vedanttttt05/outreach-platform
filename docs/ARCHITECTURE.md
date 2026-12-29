# How outreach-platform works

A self-hosted pipeline that finds small companies in your line of work, in the cities you choose, scores how
well each fits the internship or job you want, writes the start of a personal email, and sends
approved emails with follow-ups, while tracking replies and bounces. An autopilot does the daily routine
while the UI runs, so your part is approving emails and answering replies. Everything runs on your machine:
the data in Postgres, the AI in a local [Ollama](https://ollama.com) model, the email through your own
Gmail account.

```mermaid
flowchart LR
  cities[Cities<br/>OpenStreetMap] --> discover[Discover<br/>map and startup sources]
  discover --> score[Score<br/>read each website]
  score --> ai[AI check<br/>product company or agency]
  ai --> lines[Opening lines<br/>local model]
  lines --> review[Review<br/>you approve]
  review --> send[Send<br/>Gmail, in order]
  send --> inbox[Inbox<br/>replies, bounces]
  inbox --> send
  score -.-> linkedin[LinkedIn<br/>pages, people, notes]
  boards[Job boards<br/>companies you watch] -.-> openings[Openings<br/>you apply]
```

## Stack

| Part | Built with |
| --- | --- |
| Language, runtime | TypeScript on Node.js 22+ (run with `tsx`, no build step) |
| Data | PostgreSQL through Prisma 7 with the `pg` driver adapter |
| Web UI | Fastify serving a JSON API and plain JavaScript modules (hash routing, no framework) |
| Website reading | `fetch` + Cheerio, with robots.txt and per-site rate limits |
| Open map data | DuckDB reading Overture Maps GeoParquet straight from its public bucket |
| AI | Ollama with `llama3.1:8b` on your own GPU, JSON-schema answers |
| Email | nodemailer-outbox over Gmail SMTP, with its emails in the same database; ImapFlow and mailparser for the inbox |
| Config, logs, tests | Zod-validated `.env`, Pino, Vitest |

## Fields and the profile

Two things decide who the app writes to and what it says:

- **A field** (`src/config/fields/`, one file each) is everything about a line of work: the words in company
  names, map categories, which sources apply, scoring words and rule labels, the AI prompts, and who to look for
  on LinkedIn. Its optional `targeting` tells its companies apart: which kinds are agencies, the points for hiring,
  openings and funding, the roles to look for, which sources are maps and whether they're on, and the big companies
  that never get a cold email. Only software has it. Without it a field has no types, no "Who to email", no
  Openings page, and scores, sends and searches as before (`tests/otherFields.test.ts` pins that).
- **The profile** (`src/services/profile.ts`, stored in `AppSetting`) is you: the field, the role, who you
  are, links, work samples and edited templates.

The profile is read from the database when the server starts, before every job and in each command, so all
machines sharing a database agree. The rest of the code asks `activeField()` and `profile()`
(`src/services/activeProfile.ts`) for the current one. AI verdicts record their field and are ignored in
another. Changing fields pauses sending, returns approved emails to Review and rescores every company; sent
threads are never touched.

What belongs to one computer (name, Gmail login, resume, dry run) is in its `.env`. The Setup page changes
those lines and nothing else in the file (`src/services/settings.ts`), and they count without a restart.

The stages below describe the software field. The others work the same with their own words.

### Adding a field

1. Copy `src/config/fields/marketing.ts`, the shortest complete example, and fill in each part.
   `FieldSpec` in `types.ts` explains them.
2. Add its key to `FIELD_KEYS` in `types.ts` and the field to `FIELDS` in `index.ts`.
3. Run `npm test`: `tests/fields.test.ts` checks every field.
4. Discover a city with `DRY_RUN=true` and read 20 to 30 of its emails as the person receiving them. Keep
   `experimental: true` until they read well.
5. Leave `targeting: null` unless the field has agencies and product companies to tell apart; then copy the shape
   from `software.ts`.

## The stages

### 1. Cities

You add cities by name. OpenStreetMap's Nominatim geocodes each one; when it has official city limits,
that boundary decides which companies belong to the city, otherwise a centre and radius do.

### 2. Discover (web lane)

The field's sources run at the same time for each active city, and are saved in the field's order. In software that is
startup sources first, with the map sources off unless the setting (`searchMaps` in `AppSetting`) or `--maps` says
otherwise:

- **Overture Maps**: DuckDB reads only the row groups of the public GeoParquet files that overlap the
  city, a few MB per city, no key.
- **OpenStreetMap** through Overpass, moving to the next public server when one is busy.
- **YC startups** from the open yc-oss copy of Y Combinator's directory: product companies, with
  their jobs page and whether they're hiring.
- **Wikidata**: tech companies headquartered in the city (one SPARQL query per city), without listed
  companies, subsidiaries and companies over 1,000 people.
- **Hacker News "Who is hiring?"** threads of the last 6 months: companies hiring in the city, with the
  post's contact and where to apply.
- Geoapify and Foursquare when you add keys; GitHub organisations, the MCA company register and startup
  lists (CSV, such as the DPIIT list of recognised startups) on request.

After the cities, a full software run searches **outside them** (`discoverOutside` in the YC and Hacker News sources) for
companies that hire in your country; those are saved without a city. Your country is the one most active cities are in
(`src/utils/jobPlace.ts`, which also decides whether a job's location is in it, open to anyone, or elsewhere).

A place is kept only if it looks like a company in your field and belongs to the city: the address wins
over map coordinates (listings are often pinned in the wrong place), then the boundary. Companies are
de-duplicated by domain and normalised name, and saved in batches.

### 3. Score (web lane)

24 companies at a time, at most one page a second per website. For each company:

1. **Find the website** if the listing had none: guessed domains must exist in DNS and their page must
   name the company.
2. **Read the homepage** (15 s budget) and up to 6 useful pages: careers, services, technologies,
   about, team, contact. Homepages that time out get a second try at the end of the run.
3. **Pull out** tech keywords, mentions of interns, emails (including obfuscated ones), phone numbers
   and LinkedIn links.
4. **Filter emails**: domains that can't receive mail, no-reply and placeholder addresses, other
   organisations' addresses.
5. **Grade each contact**: a named person or a founder's mailbox is high, HR or careers is medium,
   generic or guessed is low. A department or branch mailbox (`sales@`, `mumbai@`, `reachus@`) stays
   generic even when a person's name is printed next to it.
6. **Find the people it names**: team cards, structured data, linked LinkedIn profiles and a YC
   startup's founders. When the site publishes no named contact, each person's likely addresses
   (`rahul@`, `rahul.sharma@`...) are tried against the company's mail server and the confirmed one
   is kept (`src/services/people.ts`, `src/services/mailboxCheck.ts`).
7. **Hunter** is asked only for strong companies still without a named contact, within its monthly limit.
   With nothing found, `careers@`, `hr@` and `jobs@` are kept only if the mail server confirms them.
8. **Check the best contacts' mailboxes**: ones that don't exist are dropped before they can bounce.
9. **Score** and save the company with its best two contacts. Shared inboxes (`info@`, `support@`)
   are stored but stay out of the review queue unless `SHARED_INBOXES=true`.

| Rule | Points |
| --- | --- |
| Backend tech or a backend role on the site | +3 |
| A product company (YC startup) | +6 |
| Careers page mentions interns or freshers | +2 |
| A named contact | +2 |
| App or product development | +1 |
| AI check: builds software with backend work | +1 |
| Only generic or guessed emails | −1 |
| Marketing shop without development | −2 |
| Only site-builder tech (WordPress, Wix…) | −3 |
| Works for clients (an agency) | −4 |
| Hiring now | +2 |
| An opening for you (backend, full-stack or intern) | +3 |
| Signs of funding | +2 |
| AI check: not a software company | −4 |
| Training institute or course seller | −5 |

A company qualifies at `MIN_SCORE` (5). Each score is stored as its list of rules, so **Recalculate
scores** applies changed points, AI verdicts and contact grading to every company in seconds, without
reading any site again.

While reading a site, scoring also notes what tells a product company from an agency
(`src/services/productSignals.ts`, words in `src/config/product.ts`): a pricing page, a free trial or demo, sign-up
into an app, developer docs, its own app in the stores, investors, a startup job board; or a services menu,
a client portfolio, quotes, outsourcing. They're stored with the company (`productSignals`), together with
whether the site names the company at all (listings sometimes carry someone else's site).

### 4. AI check (AI lane)

For companies near or above the cutoff, and any whose site has more product signs than agency signs, the
local model reads the homepage and answers in a fixed JSON format: what kind of company it is, the product
it sells (if any), whether it writes server-side code, and why. A company counts as selling its own product
only when the model names the product, the site mentions that name, the reason doesn't describe client
work, and the site's signs back it up; then it gets the same +6 as a YC startup. If Ollama stops answering,
the job waits up to 5 minutes for it, then stops and says so.

### What a company is

In software, the signs and the verdict together give each company a type (`src/services/companyType.ts`, stored as
`companyType`): `PRODUCT`, `UNCLEAR`, `OTHER`, `AGENCY` or `LARGE`. The model alone never makes an agency: the site has to
show it. What you say (`typeByYou`) beats both. The type comes before the score in every order
(`src/services/priority.ts`), so an agency never passes a product company.

**Who to email** (`src/services/whoToEmail.ts`, `whoToEmail` in `AppSetting`) is `everyone` or `product`. One function,
`typeHold`, says why a company's type keeps a contact from an email, and `rightTypeLeadWhere` is the same rule for
the database. Auto-approve, "Approve all", the queue, the LinkedIn list and the Review page use them, and `sendStep` asks
once more (`companyHoldNow`) right before an email goes out, so a changed setting counts even for one already queued.
Follow-ups obey the same rule: `followupQueue` leaves those companies out and counts them as held. Their status doesn't change,
so they go on when the setting or the company's type does.

### Companies that have shut down

`closedNotice` (`src/services/closedCompany.ts`, words in `src/config/closed.ts`) finds the sentence in which a company's
homepage says that it has shut down. It looks for a verb that ends something ("shut down", "ceased trading"), and only
counts it when the company itself is what ends: its name, "we", "our company" right before or after the verb, nothing else
that closes, no "if", no question and nothing that says it's for a while. The sentence is stored as
`Company.closedNotice`. In every field, such a company gets no first email and no follow-up, whoever added it, until you
say that it's still open (`openByYouAt`). The same places as above ask for it, and the follow-up queue too.

### Two companies with the same email domain

Two companies whose contacts have addresses at the same domain get one first email between them, in every field
(`src/services/sameDomain.ts`). Nothing is stored: `heldForDomain` goes through the companies you're in touch with and then
the approved ones in the order of their emails, and each one that doesn't wait itself holds back the others at its domains.
Every address of a company counts, whatever its status, but not `SHARED_EMAIL_DOMAINS` (`src/config/domains.ts`). It has to
be the exact domain: some endings are handed out to many companies (`north.bank.in` and `south.bank.in` are two banks).

`firstEmailRules` (`src/services/outreach.ts`) gives the lists, the counts, "Approve all", auto-approve and the LinkedIn
list who may get a first email now, these companies left out. `whyNot` (`src/services/outboxWorker.ts`) asks once more
before every try, so two emails that were saved at the same moment can't both go out.

### 5. Opening lines (AI lane)

The model writes only the words after "I saw that {company}": 3 to 12 words about what the company
does. Each answer is checked for brochure words, pronouns, copied examples and tech the site never
mentions; a failed answer gets one retry, then a plain rule-based line. Capitals copied from the website
become small letters, except in names and short forms (`services/sentenceCase.ts`).

The email also names one of your projects (`services/projects.ts`): the one about the company's main business in
its own words (`services/mainBusiness.ts`), or the one that shares the most tools with it; when none clearly
matches, the one you chose for that.

### 6. Review (you)

One card per company. Companies that can be emailed now come first, decided by the same rules as sending
(`holdFor` and `sendableWhere` in `src/services/outreach.ts`); the others say what holds them back. Each part is in
the order the emails will go out: by type in software, then by score; at the same score, companies
hiring now, then companies selling their own product, then the most direct contact. You edit the line
or the greeting, switch to the company's other contact, preview the full email, and approve or reject.
Nothing is sent without approval. The greeting uses a name only when it's surely a person's (`greetedName` in
`src/services/composer.ts`, with the common first names in `src/config/firstNames.ts`), and "Hi there," otherwise: also
for a team, a page or the company itself (`PAGE_WORDS` in `src/config/keywords.ts`), in every line of work.

### 7. Send (mail lane)

Each run:

1. checks the inbox first, so nobody who answered gets a follow-up;
2. sends due follow-ups, 4 days after the first email and 7 days after that, in the same thread;
3. sends first emails in the review order, one contact per company.

Steps 2 and 3 take turns (`planEmails`), so a run that is cut short got to both.

Safeguards:

- 2 to 5 minutes between emails, and at most `DAILY_LIMIT` (10) first emails and `FOLLOWUP_DAILY_LIMIT` (20) follow-ups a day:
  neither takes the other's place. First emails to companies you added have `PICKS_DAILY_LIMIT` (10).
- A warm-up of 10 emails a day in the first week of real sending, then 18 in the second, follow-ups included.
- Real emails go out only Monday to Friday, 10:00 to 17:00 in your time zone.
- An email is saved with its `EmailLog` row in one transaction and then goes out through an outbox
  ([OUTBOX_PLAN.md](OUTBOX_PLAN.md)), so a crash or a lost connection neither sends it twice nor loses it. If nobody
  can tell whether Gmail took it, the Outreach page asks you.
- All of these rules are checked again right before each attempt, also after a restart and for retries
  (`src/services/outboxWorker.ts`).
- Sending pauses if more than 8% of the last 14 days' first emails bounced.
- Dry run (the default) writes every email to `logs/dry-run.log` instead of sending.

### 8. Inbox (mail lane)

Reads Gmail's All Mail over IMAP and matches messages to sent emails by thread headers, then by
sender or company domain. Each match is a reply, an automatic answer, a bounce or an opt-out; replies,
opt-outs and bounces end that contact's follow-ups, and an email that still waits is taken back. A reply starts a conversation with the company
(`src/services/conversations.ts`): whose turn it is follows from the last message, theirs or yours, and you
add the stage, a date and notes. The Outreach page shows reply rates by score,
kind of contact, product versus client work and opening line.

### Autopilot

`src/server/autopilot.ts` runs inside the UI server and checks once a minute what is due: a sending run every
sending day a few minutes after `SEND_HOURS` open (and again later if more emails get approved), an inbox
check every 2 hours from 08:00 to 23:00, the AI check and opening lines once a day, the job boards of the companies
you watch once a day, discovery once a week, and resuming jobs a restart stopped. Each is an ordinary job, started the same way the API starts them, so
all the sending safeguards hold. Decisions are made from the clock first; the database is read only when a
step is due, so a hosted database can sleep in between. Its switch and last runs are in `data/autopilot.json`.
`npm run autostart -- on` adds a Windows Startup shortcut that starts the UI without a window at
login, and a desktop shortcut that opens it.

### LinkedIn (manual)

For companies without a good email, or as a second channel. A daily list (`src/services/linkedinToday.ts`) picks
up to 10 companies that qualify but that no email can reach, the ones you already chose first. Each has their LinkedIn page and people linked from
their website, HR and founder search links, and a connection note under LinkedIn's 200 characters.
Nothing on LinkedIn is automated.

### Openings (software)

A watchlist (`src/services/watchlist.ts`, tables `Watch` and `Opening`) of companies you paste, plus the field's big
companies. `src/services/jobBoards.ts` finds the Greenhouse, Lever or Ashby board a website links to and reads it through
the board's public API. Openings that match the field's roles are kept with their place, when they were first seen and
when the board stopped listing them. A company in your list with the same domain gets them too (`Company.openings`), so
they count toward its score.

## Jobs

Long work runs as background jobs in an in-memory queue with three lanes: **web** (discovery,
scoring, contacts), **AI** (AI checks, opening lines) and **mail** (sending, inbox). A company you add
yourself is prepared at once, in a lane of its own, and so are job boards. Jobs in different lanes run
at the same time; jobs in one lane run in order, and recalculation takes web and AI together. Finished
steps queue the next ones: discovery queues scoring, and scoring queues the AI check and opening lines.
Unfinished jobs are written to `data/jobs.json`, so after a restart the UI offers to resume them. Most
jobs pick up what's left (companies not scored yet, contacts without a line), so resuming doesn't redo
finished work; a forced AI re-check starts over.

## Data model

```mermaid
erDiagram
  City ||--o{ Company : "has"
  Company ||--o{ Lead : "contacts"
  Company ||--o| Conversation : "answered"
  Lead ||--o{ EmailLog : "emails sent"
  Lead ||--o{ InboxEvent : "replies, bounces"
  Watch ||--o{ Opening : "jobs for you"
```

- **Company**: listing data, website text, tech, score and its rules, AI verdict, product signs and the
  confirmed product name, its type and your word on it, openings for you, jobs page, LinkedIn links, and when you applied.
- **Lead**: one contact at a company: email, name, confidence, opening line, status, review state.
- **EmailLog**: one row per email. `sentAt` stays empty until the mail server took it; until then its state is in the
  outbox's own tables (schema `nodemailer_outbox`, which the package creates itself).
- **Lead status**: `NEW` → `READY` → `SENT` → `FOLLOWUP_1` → `FOLLOWUP_2`. It ends as `REPLIED`,
  `BOUNCED` or `UNSUBSCRIBED`, or `REJECTED` (by you or by score).
- **Conversation**: a company that answered: stage, notes, the next date, and when each side last wrote.
- **ApiUsage**: monthly counts for keyed APIs, taken atomically so parallel work can't overspend a
  free tier.
- **Watch** and **Opening**: a company whose job board is read daily, and the jobs for you on it.
- **AppSetting**: what every computer running the app shares: your profile, whether sending is paused, who to
  email, whether maps are searched, when the next email may go out, and when the inbox was last checked.

## Reliability

- Writes are batched and connections pooled for a remote Postgres (Neon); a dropped connection is
  retried once.
- When the internet drops, scoring waits up to 15 minutes, then stops without saving half-read companies.
- Everything external is rate-limited: one page a second per website, one Overpass query every 10 seconds.
- Unit tests (`npm test`) and a type check (`npm run typecheck`) run on every push, on Node 22 and 24. The tests in
  `tests/db` (`npm run test:db`) run against a real Postgres they start and remove themselves.

## Code map

| Folder | What's there |
| --- | --- |
| `src/sources/` | Discovery sources (Overture, Overpass, YC, Wikidata, HN, Geoapify, Foursquare, GitHub, MCA, startup lists) |
| `src/services/` | Crawling, email grading, mailbox checks, scoring, product signs, company types, who to email, job boards, AI check, opening lines, send order, sending and its outbox, inbox |
| `src/jobs/` | The jobs (discover, enrich, fitcheck, contacts, personalize, pick, openings, send, inbox), most also runnable from the CLI |
| `src/server/` | The API, the job queue and the autopilot |
| `src/cli/` | City and review commands, contacts a crash left behind, and running the UI without a terminal |
| `src/config/fields/` | One file per line of work: what to search for, scoring words, prompts |
| `src/config/` | Validated settings, points, words every field shares, sending rules |
| `public/` | The web UI |
| `templates/` | Email templates and the LinkedIn note, as shipped |
| `prisma/` | Schema and migrations |
