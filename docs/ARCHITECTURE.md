# How cold-email works

A self-hosted pipeline that finds small software companies in the cities you choose, scores how well
each fits a backend internship, writes the start of a personal email, and sends approved emails with
follow-ups, while tracking replies and bounces. Everything runs on your machine: the data in Postgres,
the AI in a local [Ollama](https://ollama.com) model, the email through your own Gmail account.

```mermaid
flowchart LR
  cities[Cities<br/>OpenStreetMap] --> discover[Discover<br/>map and startup sources]
  discover --> score[Score<br/>read each website]
  score --> ai[AI check<br/>what the company does]
  ai --> lines[Opening lines<br/>local model]
  lines --> review[Review<br/>you approve]
  review --> send[Send<br/>Gmail, in order]
  send --> inbox[Inbox<br/>replies, bounces]
  inbox --> send
  score -.-> linkedin[LinkedIn<br/>pages, people, notes]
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
| Email | Nodemailer over Gmail SMTP; ImapFlow and mailparser for the inbox |
| Config, logs, tests | Zod-validated `.env`, Pino, Vitest |

## The stages

### 1. Cities

You add cities by name. OpenStreetMap's Nominatim geocodes each one; when it has official city limits,
that boundary decides which companies belong to the city, otherwise a centre and radius do.

### 2. Discover (web lane)

All sources run at the same time for each active city:

- **Overture Maps**: DuckDB reads only the row groups of the public GeoParquet files that overlap the
  city, a few MB per city, no key.
- **OpenStreetMap** through Overpass, moving to the next public server when one is busy.
- **YC startups** from the open yc-oss copy of Y Combinator's directory: product companies, with
  their jobs page and whether they're hiring.
- Geoapify and Foursquare when you add keys; GitHub organisations and the MCA company register on request.

A place is kept only if it looks like a software company and belongs to the city: the address wins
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
6. **Hunter** is asked only for strong companies without a named contact, within its monthly limit.
   With nothing found and a working mail server, `hr@`, `careers@` and `info@` are guessed.
7. **Score** and save the company with its best two contacts.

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
| AI check: not a software company | −4 |
| Training institute or course seller | −5 |

A company qualifies at `MIN_SCORE` (5). Each score is stored as its list of rules, so **Recalculate
scores** applies changed points, AI verdicts and contact grading to every company in seconds, without
reading any site again.

### 4. AI check (AI lane)

For companies near or above the cutoff, the local model reads the homepage and answers in a fixed JSON
format: what kind of company it is, the product it sells (if any), whether it writes server-side code,
and why. A company counts as selling its own product only when the model names the product, the site
mentions that name, and the reason doesn't describe client work. If Ollama stops answering, the job
waits up to 5 minutes for it, then stops and says so.

### 5. Opening lines (AI lane)

The model writes only the words after "I saw that {company}": 3 to 12 words about what the company
does. Each answer is checked for brochure words, pronouns, copied examples and tech the site never
mentions; a failed answer gets one retry, then a plain rule-based line. The email also names the one
of your projects that shares the most tech or topics with the company.

### 6. Review (you)

One card per company, in the order the emails will go out: score first; at the same score, companies
hiring now, then companies selling their own product, then the most direct contact. You edit the line
or the greeting, switch to the company's other contact, preview the full email, and approve or reject.
Nothing is sent without approval.

### 7. Send (mail lane)

Each run:

1. checks the inbox first, so nobody who answered gets a follow-up;
2. sends due follow-ups, 4 days after the first email and 7 days after that, in the same thread;
3. sends first emails in the review order, one contact per company.

Safeguards:

- 2 to 5 minutes between emails, and at most `DAILY_LIMIT` (25) a day, follow-ups included.
- A warm-up of 10 emails a day in the first week of real sending, then 18 in the second.
- Real emails go out only Monday to Friday, 10:00 to 17:00 in your time zone.
- Each email is logged before it goes out, so a crash can't send it twice.
- Sending pauses if more than 8% of the last 14 days' first emails bounced.
- Dry run (the default) writes every email to `logs/dry-run.log` instead of sending.

### 8. Inbox (mail lane)

Reads Gmail's All Mail over IMAP and matches messages to sent emails by thread headers, then by
sender or company domain. Each match is a reply, an automatic answer, a bounce or an opt-out; replies,
opt-outs and bounces end that contact's follow-ups. The Outreach page shows reply rates by score,
kind of contact, product versus client work and opening line.

### LinkedIn (manual)

For companies without a good email, or as a second channel: their LinkedIn page and people linked from
their website, HR and founder search links, and a connection note under LinkedIn's 200 characters.
Nothing on LinkedIn is automated.

## Jobs

Long work runs as background jobs in an in-memory queue with three lanes: **web** (discovery,
scoring), **AI** (AI checks, opening lines) and **mail** (sending, inbox). Jobs in different lanes run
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
  Lead ||--o{ EmailLog : "emails sent"
  Lead ||--o{ InboxEvent : "replies, bounces"
```

- **Company**: listing data, website text, tech, score and its rules, AI verdict, product name, jobs
  page, LinkedIn links, and when you applied.
- **Lead**: one contact at a company: email, name, confidence, opening line, status, review state.
- **Lead status**: `NEW` → `READY` → `SENT` → `FOLLOWUP_1` → `FOLLOWUP_2`. It ends as `REPLIED`,
  `BOUNCED` or `UNSUBSCRIBED`, or `REJECTED` (by you or by score).
- **ApiUsage**: monthly counts for keyed APIs, taken atomically so parallel work can't overspend a
  free tier.

## Reliability

- Writes are batched and connections pooled for a remote Postgres (Neon); a dropped connection is
  retried once.
- When the internet drops, scoring waits up to 15 minutes, then stops without saving half-read companies.
- Everything external is rate-limited: one page a second per website, one Overpass query every 10 seconds.
- Unit tests (`npm test`) and a type check (`npm run typecheck`) run on every push, on Node 22 and 24.

## Code map

| Folder | What's there |
| --- | --- |
| `src/sources/` | Discovery sources (Overture, Overpass, YC, Geoapify, Foursquare, GitHub, MCA) |
| `src/services/` | Crawling, email grading, scoring, AI check, opening lines, send order, sending, inbox |
| `src/jobs/` | The jobs (discover, enrich, fitcheck, personalize, send, inbox), also runnable from the CLI |
| `src/server/` | The API and the job queue |
| `src/config/` | Validated settings, scoring words and points, prompts, sending rules |
| `public/` | The web UI |
| `templates/` | Email templates, the LinkedIn note, your projects |
| `prisma/` | Schema and migrations |
