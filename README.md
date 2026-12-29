# outreach-platform

[![CI](https://github.com/Vedanttttt05/outreach-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/Vedanttttt05/outreach-platform/actions/workflows/ci.yml)

A self-hosted cold-email pipeline for finding an internship or a job, in any line of work:

```
discover companies → enrich (website, emails, LinkedIn, tech stack) → score → personalize
  → review/approve → send → check replies → follow up → stats
                   ↘ LinkedIn: company pages, people, HR/founder searches, connection notes
```

Pick a field on the Setup page (software, design, marketing, finance and accounting, core engineering, or
your own) and say who you are. The companies it searches for, how they're scored and what the emails say
follow from that. Everyone runs their own copy, with their own database and Gmail account.

Built with Node.js, TypeScript, PostgreSQL and Prisma, with a local web UI. It deliberately avoids
Google APIs, Google Maps scraping, LinkedIn scraping and cloud LLMs. Discovery uses OpenStreetMap and
Overture Maps open data (plus optional free-tier APIs), and the AI parts run on a local
[Ollama](https://ollama.com) model.

How it works end to end (stages, data model, jobs, safeguards): [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

> **Status:** under active development. Done so far: a Setup page for any field, cities,
> company discovery (map listings and product startups), enrichment & scoring (with an optional AI check of
> what each company does), product companies before agencies, opening lines, work sample matching, review,
> sending with follow-ups and reply/bounce tracking, conversations after a reply, a daily LinkedIn list, openings
> at companies you watch, the web UI, and an autopilot that does the daily routine.
> Stats and export are next.

## Requirements

- Node.js ≥ 22.12
- PostgreSQL 14+ (local install, Docker, or a hosted one such as Neon)
- Optional: [Ollama](https://ollama.com) for AI-written opening lines and the AI fit check (see
  [Installing Ollama](#installing-ollama)); without it, a rule-based line is used and the check is skipped
- To send: a Gmail account with 2-Step Verification and an [App Password](#sending)

## Setup

```bash
npm install                 # also generates the Prisma client
cp .env.example .env        # then edit DATABASE_URL (the Setup page fills in the rest)
```

Create the database. Pick whichever matches your install:

```bash
createdb -U postgres cold_email
# or: psql -U postgres -c "CREATE DATABASE cold_email;"
# or (Docker): docker run -d --name cold-email-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17
```

On Windows, `createdb`/`psql` live in `C:\Program Files\PostgreSQL\<version>\bin` if they aren't on your PATH.

Apply the migrations:

```bash
npm run db:migrate
```

## Web UI

```bash
npm run ui        # then open http://localhost:3000
```

A new install opens on the Setup page: see [Your field and profile](#your-field-and-profile).

### Without a terminal

```bash
npm run autostart -- on     # start the UI in the background when you log in, plus a "Cold Email" desktop shortcut
npm run open                # open the UI, starting it in the background first if it isn't running
npm run autostart -- off    # remove both shortcuts (status: see whether they're there)
```

On Windows the UI then runs with no window, its output in `logs/ui-console.log`. Double-click
the desktop shortcut to open it. Turn the startup entry off any time in Task Manager → Startup apps, or with
`npm run autostart -- off`.

### Autopilot

While the UI runs, the autopilot does the daily routine; each step is an ordinary job on the Jobs page:

- **Sending:** every sending day (`SEND_HOURS`, Monday to Friday by default), a few minutes after the window
  opens (a different number each day), it checks the inbox and sends due follow-ups and approved emails, best
  first. `DAILY_LIMIT`, `FOLLOWUP_DAILY_LIMIT`, the warm-up, the sending hours and the bounce guard apply as always; emails approved
  later in the day go out on a second run. It never sends while `DRY_RUN=true`.
- **Inbox:** every 2 hours between 08:00 and 23:00, while anyone may still reply.
- **AI check and opening lines:** once a day, when Ollama is running: companies that need a verdict get one,
  and rule-based lines in the review queue are rewritten by the model.
- **New companies:** once a week, discovery in every active city, which queues scoring, the AI check and
  opening lines of what it finds.
- **Openings:** once a day, the job boards of the companies you watch (software only).
- **After a restart** it picks up the jobs the restart stopped.

So your part is reviewing: approve the emails you like on the Review page, and answer replies in Gmail. The
Overview page's **Today** card says what's next ("Next emails Mon 19 Oct, 10:07: up to 10, 18 approved")
and what needs you. The switch on the Overview and Outreach pages turns the autopilot off (nothing goes out
unless you press **Send now**); it remembers the setting in `data/autopilot.json`. It reads the database
only when a step is due, so a hosted database (Neon) can sleep in between.

**Pause sending** at the top of the Outreach page stops every email until you resume: the autopilot's runs,
**Send now**, `npm run send` in a terminal, and a run already under way (after the email it is on). Inbox
checks, AI checks and discovery carry on.

Everything below can be done from the UI:

- **Overview:** the funnel from companies found to emails sent (including qualifying product companies),
  the pipeline steps with one-click Discover, Add YC startups and Score buttons, the score distribution
  (with Recalculate scores and AI check), recent jobs, per-city numbers, and which sources and services
  are on.
- **Cities:** look up and add cities (shows whether OSM has official limits), enable or disable
  them, and discover or score a city. **With maps** searches the map listings of one city while they're off.
- **Companies:** in the order they'd be emailed (software) or by score, with filters (city or
  "Remote / India", status, kind: product companies, agencies, unclear, hiring now or with an opening for you,
  source, minimum score, has email) and
  full-text search over name, domain, locality and tech. Click a company to see why it scored what
  it did, the AI check's verdict, its contacts and LinkedIn links, phone, address and homepage excerpt,
  to re-score it, or to say that it's a product company or an agency when the app got it wrong. Product
  companies and companies hiring now carry a badge, and an **Apply** link opens their jobs or careers page.
- **Openings** (software): see [Openings](#openings).
- **Review:** one card per company, the ones that can be emailed now first, each part in the order the emails
  will go out. A company that can't be emailed yet says why, with buttons to look for someone else there or
  go to LinkedIn. Write opening lines (Ollama or
  rule-based), edit them and the greeting, switch to the company's other contact, see which of your
  projects each email mentions, preview the full email (or send it to yourself as a test), and approve
  or reject it. Each card shows the start of the email as it will go out, and **Mark applied** next to
  the Apply link records that you also applied on their jobs page. Approved and rejected leads have
  their own tabs; filters show only product companies or companies hiring now. When "Who to email" leaves a
  company out, its card says why, with **Product company**, **Agency** and **Email anyway** to settle it.
- **LinkedIn:** a short list for today of companies email can't reach, and every company that fits, with their LinkedIn page, people linked from their website, searches
  for HR and founders at the company, a ready connection note, and a "contacted" mark.
- **Outreach:** send approved emails and due follow-ups, check the inbox, and see who is waiting and what
  bounced. **Replied** keeps track of each conversation: see [After a reply](#after-a-reply). Emails that
  failed or may have gone out wait there for your decision: see [When an email gets lost](#when-an-email-gets-lost).
- **Jobs:** discovery, scoring, AI checks, opening lines, sending and inbox checks run in the background
  with a live progress bar and activity log. Start as many as you like: jobs that use different things
  run at the same time (web: discovery and scoring; AI: AI checks and opening lines; mail: sending and the
  inbox), and the others wait in a queue you can remove them from. Steps follow on their own: discovery
  queues scoring of the new companies, and scoring a city queues its AI check and opening lines. Jobs that
  were running or queued when the UI stopped are offered to resume after the restart; most pick up where
  they stopped.

The sidebar shows how many companies wait for review, replies you haven't answered, and running jobs, with the progress of
whatever is running. The theme follows your system (light or dark); the switch at the bottom of the
sidebar picks light or dark instead, or goes back to following the system.

The server only listens on `127.0.0.1`, so it isn't reachable from other machines. Use `UI_PORT` in
`.env` to change the port. The CLI commands below do the same things and are handy for scripting.

## Your field and profile

The **Setup** page holds everything that is about you rather than about the machine:

- **Field:** the kind of company to look for.
- **What you want:** an internship or a job, the kind of work ("graphic design"), and the job title.
- **About you:** who you are in a few words ("a final-year BBA student"), when you graduate, and your links.
- **Your work:** samples the emails can mention. Each email picks the one that matches that company, or the
  one you choose for when none clearly does; with no samples, emails skip that part.
- **Email wording:** the templates, if you want to change them.

A sample email next to the form updates as you type. The profile is stored in the database, so a laptop and
a server sharing one use the same.

The page starts with a checklist of what's left before the first email. **Sending** holds what belongs to this
computer: your name, resume (upload a PDF), Gmail login and the switch for real sending. They are saved in
`.env` and count at once, without a restart. **Test and save** logs in to Gmail for sending and for reading
replies, and keeps the login only if both work; it sends nothing, and the password never goes back to the
browser. These settings can only be changed from a page opened on this computer.

In software, the page also has [Who to email](#who-to-email) and the switch for the map listings. Both are kept in
the database and count at once.

| Field | Looks for | Sources |
|---|---|---|
| Software | product startups first, then other software, web and app companies | YC, Hacker News, Wikidata, your own lists; maps when you switch them on |
| Design | design studios | maps, MCA, your own lists |
| Marketing | marketing and advertising agencies | maps, MCA, your own lists |
| Finance and accounting | CA firms, accountants, finance companies | maps, MCA, your own lists |
| Core engineering | mechanical, civil and electrical companies | maps, MCA, your own lists |
| Something else | what you describe: words in the companies' names and on their websites | maps, MCA, your own lists |

The Setup page says which fields are new: read their first emails closely before approving them.

**Changing fields** later starts scoring over, after asking you: sending pauses until you resume it, approved
emails that haven't gone out return to Review, and discovery and scoring run again. Emails already sent,
and their replies, stay as they are.

```bash
npm run profile                            # show it
npm run profile -- --export profile.json   # back it up
npm run profile -- --import profile.json   # restore it, or set up without the UI
```

To add a field to the list, see [Adding a field](docs/ARCHITECTURE.md#adding-a-field).

## Cities

Nothing is seeded. Discovery only runs for cities you add, and only for the active ones.

```bash
npm run city:add -- "Navi Mumbai"                       # geocodes via OpenStreetMap Nominatim, asks before saving
npm run city:add -- "Bengaluru; Hyderabad; Chennai" --yes  # several at once, no prompts
npm run city:add -- "Aurangabad, Maharashtra"           # add a region to disambiguate; saved as "Aurangabad"
npm run city:add -- "Pune" --radius 30                  # how far around the center sources search (km), default 25
npm run city:list
npm run city:disable -- "Pune; Chennai"                 # keep data, skip in discovery
npm run city:enable -- "Pune"
npm run city:remove -- "Pune"                           # only allowed while the city has no companies
```

City names are case-insensitive in every command. `city:remove` refuses when a city has companies,
so lead history (and the "never email the same person twice" guarantee) is never lost. Disable the
city instead.

`city:add` also stores the city's **official limits** (its boundary polygon) when OpenStreetMap has
them: Bengaluru, Hyderabad, Chennai, Kolkata, Delhi, Noida, Gurugram, Navi Mumbai and Thane do. Some
big cities (Mumbai, Pune, Ahmedabad, Jaipur, Kochi) only exist as a point in OSM, and that's fine:
see [Which city a company belongs to](#which-city-a-company-belongs-to). Cities saved before
boundaries were stored get them on their next discovery run.

## Discovering companies

```bash
npm run discover                                      # every active city, every enabled source
npm run discover -- --city "Pune"                     # one city
npm run discover -- --source overpass                 # one source
npm run discover -- --source mca --file data/mca.csv  # import a data.gov.in company master CSV
npm run discover -- --city "Pune" --maps              # with the map listings too, while they're off
```

The target is small companies in your field. This section and the next describe the software field; the
others use the same steps with their own words, categories and sources. Each source
returns raw companies. These are cleaned and de-duplicated, then stored without overwriting anything
already known. Re-running discovery is safe: existing companies only get their empty fields filled in.

| Source | Needs | What it does |
|---|---|---|
| `overpass` | nothing | OpenStreetMap via the Overpass API. Finds places whose name matches the keyword list, or tagged `office=it/company/software/telecommunication` or `craft=software`. One query per 10 s. Retries move to a mirror when the main server is busy. |
| `overture` | nothing | [Overture Maps](https://overturemaps.org) Places: open business listings from Meta, Microsoft, AWS, TomTom and others. This is the largest source by far. DuckDB reads the latest release straight from its public S3 bucket, fetching only the data around the city, in about 20 s. Keeps software/IT/web-design categories, plus keyword-named offices. |
| `geoapify` | `GEOAPIFY_API_KEY` | Geoapify Places (office and commercial-building categories). IT and company offices are kept; other categories need a keyword name. Mostly OSM data, so it adds little on top of `overpass` + `overture`. It is slow (10–45 s per page). Big areas are queried in tiles. Free plan: 3,000 credits/day; a city uses roughly 50–200. |
| `foursquare` | `FOURSQUARE_API_KEY` | Foursquare Places in the Software Company, IT Service, Technology Business, Tech Startup and Website Designer categories, plus searches for "software company", "web development", "IT services" and "app development". Chains are excluded, as are repair shops and retail. About 10 API calls per city. Uses the 2025+ API, so the key must be a **service key**. |
| `mca` | `--file` | A "Company Master Data" CSV you download from [data.gov.in](https://data.gov.in). Keeps active companies with keyword names, registered in the last 8 years, whose registered address mentions a saved city. Old city names such as Bangalore and Bombay are understood. Both known header styles are supported. |
| `github` | `GITHUB_TOKEN` | GitHub organizations whose profile location is the city. Requires a website, skips student clubs, colleges and communities, and stores the org's top repo languages and public email. |
| `yc` | nothing | Product startups: active Y Combinator companies based in the city, from the open [yc-oss](https://github.com/yc-oss/api) copy of YC's public directory (one ~10 MB download, seconds). They're marked as product companies (+6 points, enough to qualify on their own: startup sites rarely name their stack), with their YC jobs page as the Apply link when they're hiring. A startup the map sources already found gets these details merged in. |
| `wikidata` | nothing | Tech companies [Wikidata](https://www.wikidata.org) places in the city: entries with a website and a software, internet, fintech, edtech, AI or other tech industry, headquartered in the city or a part of it. Startups too new or too small for map listings often have one (Hasura, Sarvam AI, Xoxoday). Listed companies, subsidiaries and companies with over 1,000 people are left out. One query per city, 30–100 s for a big one. |
| `hn` | nothing | Companies hiring in the city, from the last 6 months of Hacker News "Ask HN: Who is hiring?" threads (the public HN Algolia API). Mostly startups with a product of their own, marked as hiring, with the post's contact email and its careers or job-board link (else the post itself) as the Apply link. A few a month for Indian cities. |
| `list` | `--file` | A list of startups you download as CSV: the DPIIT list of recognised startups (Startup India; dataful.in has it with websites and sectors), an accelerator's portfolio, or any CSV with a company name and a city (or address) column. Rows are matched to your saved cities; a list with an industry or sector column keeps only tech startups. `--product` marks every company on it as a product company (a portfolio). In the UI: **Import a list** on the Overview page. |

In software the startup sources come first (`yc`, `hn`, `wikidata`, your lists), and the four map sources
(`overpass`, `overture`, `geoapify`, `foursquare`) are **off** until you switch them on: Setup page, **Search maps
too**. Most of what maps list are agencies. Switching maps off only stops new searches; every company already found
stays. For a new city, **With maps** on the Cities page (or `--maps`) searches them once. The other fields search maps
as before.

A full software run also looks for companies **outside your cities that hire in your country** ("Remote / India"; the
country most of your active cities are in): YC startups based elsewhere in it, or with a job there, and the two newest
"Who is hiring?" threads, for posts whose first line says your country or worldwide. "Remote (US)" doesn't count. They
have no city, so auto-approve leaves them for you when `AUTO_APPROVE_CITIES` is set.

Sources without their key are skipped with a log line. A failing source doesn't stop the others. All
sources are searched at the same time, then saved one after another with a few batched queries each (the
database is a network hop away, so saving company by company took longer than searching).

### Which city a company belongs to

Sources search a generous window, by default 25 km around the center. That window always catches
neighbouring cities (searching around Navi Mumbai finds Thane and Powai), so each place is checked
against the city, and the company stores its real locality ("Pimpri-Chinchwad" for a Pune company):

1. Inside this city's official limits → **kept**. Inside another saved city's limits → left for that city.
2. Its address locality names this city, an alias/misspelling ("Banglore"), or a satellite in its
   **metro area** → **kept**. Pune includes Pimpri-Chinchwad and Hinjawadi, Hyderabad includes
   Secunderabad, Kolkata includes Salt Lake, New Town and Howrah, Chandigarh includes Mohali and
   Panchkula, Ahmedabad includes Gandhinagar, Noida includes Greater Noida, and Navi Mumbai includes
   Kharghar, Ulwe and Taloja.
3. Its locality is another city (about 170 Indian cities are known, plus your saved ones) → left out.
   Only whole names count, so Bengaluru's "Kalyan Nagar" is not the city of Kalyan.
4. Otherwise the locality is just a neighbourhood or missing. Cities with official limits keep
   neighbourhood listings up to 5 km outside them (Electronic City, Siruseri). Cities without limits
   keep anything inside their box.

"Navi Mumbai" never counts as Mumbai, and "New Delhi" counts as Delhi. To treat a satellite as its
own city, save it with `city:add` ("Pimpri-Chinchwad"). It then keeps its companies, and Pune no
longer includes them. Everything is editable in [`src/config/keywords.ts`](src/config/keywords.ts):
`METRO_AREAS`, `CITY_ALIASES`, `KNOWN_CITY_NAMES` and `CITY_FRINGE_KM`. The `outside` column of the
discover summary counts places left out by this check. Registry (MCA) and GitHub results are
matched by their address and location text, with the same aliases and metro areas.

A test run over six cities, with Overture alone, gave 12,588 companies in about 3 minutes:

| City | Kept | Left out | Notes |
|---|---|---|---|
| Bengaluru | 3,604 | 14 | includes "Bangalore" and misspellings, Electronic City |
| Chennai | 2,301 | 7 | |
| Hyderabad | 2,190 | 2 | includes 158 in Secunderabad |
| Pune | 2,198 | 27 | includes 284 in Pimpri-Chinchwad, 54 in Hinjawadi |
| Mumbai | 1,871 | 785 | Thane, Navi Mumbai, Kalyan left out |
| Navi Mumbai | 424 | 2,411 | its window overlaps most of Mumbai |

That is far more than you can email at 10 new companies a day. Scoring (next phase) is what picks the best ones,
so it's fine to add every city you'd work in.

**Getting keys (all optional, all free tiers):**
[Geoapify](https://myprojects.geoapify.com) API key ·
[Foursquare](https://foursquare.com/developers) service API key ·
GitHub token: github.com → Settings → Developer settings → Personal access tokens → **Fine-grained
tokens** → Generate new token. Pick any name and expiry, and leave repository access on "Public
repositories (read-only)" with no extra permissions. It only reads public org profiles.

**MCA data:** on data.gov.in, search for "Company Master Data" and download the CSV for your state.
Save it in `data/`, which is git-ignored, and run it with `--source mca --file`. The file is
scanned once per run, so large state files are fine.

**Startup lists:** the DPIIT (Startup India) list of recognised startups has a company name, website, city,
industry and sector for each; download the CSV (dataful.in/datasets/20873, "Startups Data: State and City wise
list of Start-ups Recognised by DPIIT"; a paid download, about ₹799 in October 2026, and the Startup India site
itself has no export) and import it with **Import a list** on the Overview page, or
`npm run discover -- --source list --file data/dpiit.csv`. Only tech startups in your cities are kept, and
their websites and the AI check decide which ones sell their own product. Excel exports (Windows-1252) work too.

### De-duplication

Names are normalized (lowercase, punctuation removed, and `pvt`, `ltd`, `private limited`, `llp`,
`opc` dropped), so "ACME INFOTECH PRIVATE LIMITED" and "Acme Infotech Pvt. Ltd." are the same company.
A company is matched by normalized name within the same city, then by website domain anywhere. Matching
records are merged. Empty fields are filled in, tech stacks and found emails are combined, and existing
values are never overwritten.

### What gets filtered out

Most of these live in [`src/config/keywords.ts`](src/config/keywords.ts) and your field's file in [`src/config/fields/`](src/config/fields/), so you can tune them:

- **Not employers:** shops and repair counters (computer, laptop and printer-ink shops are often called "...Infotech"), bus stops,
  roads, IT parks ("Rajiv Gandhi Infotech Park"), building wings and tech-city complexes ("A Wing,
  Technocity"), telephone exchanges, campuses, colleges and training institutes.
- **Large companies:** an editable domain list (TCS, Infosys, IBM, Accenture...). Places with no
  website are also matched by name ("IBM", "Cognizant"). Their info@ inboxes don't answer cold
  internship emails.
- **Social or directory links used as websites** (Facebook, LinkedIn, Justdial, IndiaMART...): discarded.
  Shared hosts such as `sites.google.com/view/x` keep the URL, but the host is never stored as the company's domain.
- **GitHub orgs** without a website, or that look like clubs, colleges or communities.

Emails found during discovery (OSM tags, GitHub org profiles) are stored on the company as
`discoveredEmails`. Enrichment will filter and rank them together with the emails it crawls.

## Scoring companies (enrichment)

```bash
npm run enrich                          # every company not scored yet, in active cities
npm run enrich -- --city "Pune" --limit 100
npm run enrich -- --force               # re-score everything (e.g. after editing keywords)
npm run enrich -- --min-score 5         # re-score only companies that scored 5+ (quick after a rule change)
npm run enrich -- --recalculate         # apply changed SCORE_POINTS / MIN_SCORE in seconds, no sites re-read
npm run enrich -- --min-fit 3           # re-read companies that fit (e.g. to collect their LinkedIn links)
npm run enrich -- --retry-unreachable   # read again sites that timed out or dropped the connection last time
npm run enrich -- --reread --no-hunter  # read every site read before again (new rules, e.g. product signs)
npm run fitcheck                        # AI check of companies scored before Ollama was running
```

For each company, enrichment:

1. **Finds the website.** If there isn't one, it tries `<name>.com/.in/.co.in/.tech/.io` (and the first
   word for distinctive brands): the guesses that exist in DNS are read at the same time. A guess is
   accepted only if it returns HTTP 200 and the page names the company.
2. **Reads the site politely:** the homepage plus up to 6 useful pages (careers, services,
   technologies, about, team, contact). It respects robots.txt, waits at least 1 s between requests
   to the same site, gives the homepage 15 s and other pages 10 s, uses a descriptive User-Agent, and
   falls back to http:// when a site's HTTPS is broken. 24 different sites are read in parallel;
   homepages that time out get a second try at the end of the run, 6 at a time. The AI check runs afterwards, as its
   own pass (`npm run enrich` runs it at the end; in the UI it's a queued job), so crawling never waits
   for the GPU.
3. **Collects contacts** from mailto links, page text (including "name [at] domain [dot] com"),
   Cloudflare-protected addresses, the directory listings, GitHub org members (with `GITHUB_TOKEN`),
   and Hunter (with `HUNTER_API_KEY`, only for companies without a named contact that would score 7+ with one,
   within `HUNTER_MONTHLY_LIMIT`). No-reply, placeholder and other organisations' addresses are dropped.
   Gmail-style addresses are kept only when the company itself published them (contact page or listing).
   Addresses on domains that can't receive mail at all (the domain doesn't exist, or has neither mail nor
   address records) are dropped: they could only bounce.
   **People the company names** (team cards on its about and team pages, its structured data, the
   LinkedIn profiles it links, and for a YC startup the founders on its YC page) get their address
   looked for when all the site publishes is a shared inbox: `rahul@`, `rahul.sharma@`, `rsharma@`...
   are tried against the company's mail server, and only an address it confirms is kept (see
   [Checking mailboxes](#checking-mailboxes)).
   If nothing at all is found, `careers@`, `hr@` and `jobs@` are tried the same way and kept only when
   confirmed. An unconfirmed guess is never stored: guesses are what bounce.
4. **Collects LinkedIn links** from the same pages (see [LinkedIn](#linkedin)).
5. **Scores the company** (below) and keeps its best **2 contacts** as leads:

   | Contact | Confidence | Examples |
   |---|---|---|
   | A named person, or a founder/CEO/CTO/director mailbox | HIGH | `rahul.sharma@`, GitHub/Hunter contacts, `founder@` |
   | Hiring mailbox | MEDIUM | `hr@`, `careers@`, `jobs@` |
   | Shared inbox | LOW | `info@`, `contact@`, `support@`, `sales.kr@`, `learning@` |

   Leads of companies scoring below `MIN_SCORE` are marked `REJECTED` (kept, not deleted).

   **Shared inboxes are stored but not emailed.** Nobody who hires reads `info@` or `support@`, so a
   company whose only contact is one stays out of the review queue (the Review page counts them, and
   they are on the LinkedIn page). `SHARED_INBOXES=true` in `.env` queues them as well.

### Checking mailboxes

Before a contact is queued, and again right before its first email, the company's mail server is asked
whether the mailbox exists. The question stops at naming the recipient: no message is sent.

| Answer | Meaning | What happens |
|---|---|---|
| `valid` | The server takes this address and turns down a made-up one | Queued |
| `invalid` | The server says there is no such mailbox | Dropped; never emailed |
| `catch_all` | The server takes any address, so nothing can be confirmed | Queued when the address was published (a few still bounce: Google accepts any address on some domains, then bounces); a guessed name is never kept; marked on the card |
| `unknown` | The server wouldn't say | Queued as before |

Microsoft 365 and some hosts refuse to answer home connections, and some networks block outgoing port 25
altogether: those checks come back `unknown` and nothing else changes. `MAILBOX_CHECKS=false` turns the
checks off.

```bash
npm run contacts                    # check queued contacts, find the people companies name
npm run contacts -- --city "Pune" --limit 50
npm run contacts -- --force         # also companies checked in the last month
```

The same runs from **Find people** on the Review page, and daily with the autopilot. It reads no site
again: it works from the people stored when the site was scored.

### How the score works

Keywords are matched on the homepage, services/technology, about and careers pages:

| Rule | Points |
|---|---|
| Backend tech or role (Node.js, Express.js, NestJS, Python, Django, FastAPI, Java, Spring Boot, .NET, C#, Go, Rails, Laravel, REST API, microservices, backend, full stack, PostgreSQL, MongoDB, MySQL...) | +3 |
| App/product development (mobile apps, Android, iOS, Flutter, React Native, SaaS, custom software) | +1 |
| Careers page mentions interns, internships, trainees or freshers | +2 |
| A HIGH-confidence contact was found | +2 |
| The only tech mentioned is a CMS/site builder (WordPress, Shopify, Wix, Webflow...) | −3 |
| Marketing/SEO/social media agency with no development services | −2 |
| Only generic or guessed emails | −1 |
| Training institute or course seller: two or more of "job-oriented courses", "100% placement", "next batch", "our trainers", "diploma in"... | −5 |
| Product company (a YC startup): qualifies on its own, and the site-builder and marketing penalties don't apply, since a startup's marketing site says nothing about how its product is built | +6 |
| Sells its own product: the AI check names the product, and the company's own site backs that up (see [Product companies and agencies](#product-companies-and-agencies)); the same +6, the same penalties dropped | +6 |
| AI check (only when Ollama runs): builds software with backend work | +1 |
| AI check: training institute, staffing agency, IT hardware/CCTV/AMC shop, marketing agency or other non-software business | −4 |
| Large employer (on the excluded-domains list, but stored before it was listed): apply on their careers page instead | −10 |
| Works for clients: an agency (see [Product companies and agencies](#product-companies-and-agencies)) | −4 |
| Hiring now | +2 |
| Has an opening for you: a backend, full-stack or intern role | +3 |
| Signs of funding: a YC startup, a startup on your own list, or investors named on its site | +2 |

The last four count only in fields that define them (`targeting` in [`src/config/fields/`](src/config/fields/)):
software, for now. The others score as they always did.

The training penalty exists because course sellers list every stack they teach plus "internship programmes",
so they'd otherwise look like perfect fits. A company with backend work and a named contact scores 5 and
qualifies with the default `MIN_SCORE=5`. One whose only email is `info@` loses a point and isn't
emailed at all unless a named person's address is found for it. Tune the
points in `SCORE_POINTS` and your field's words in [`src/config/fields/`](src/config/fields/),
and `MIN_SCORE` in `.env`, then run `npm run enrich -- --recalculate` (or **Recalculate scores** on the
Overview page): every stored breakdown is re-priced in seconds, no site is read again, and contacts nobody
reviewed move in or out of the review queue. The UI's score distribution helps pick a threshold. Every
company's breakdown ("+3 Backend tech: Node.js, PostgreSQL...") is stored and shown in the UI.

Each company also gets a **fit score**: the score without the two contact rules, so how well the company
itself fits whatever emails were found. The LinkedIn page uses it, since a company without a good email
can still be a great target there.

### AI fit check

Keywords can't tell a software company from an IT-hardware shop that mentions "backend support", or a
course seller with an unusual website. When Ollama is running, scoring also asks the local model to read
the description and homepage of every company near or above `MIN_SCORE` and answer, as JSON, what kind of
business it is and whether it writes server-side code. Software companies with backend work gain 1
point; training institutes, staffing agencies, hardware/networking/CCTV shops, marketing agencies and
other businesses lose 4. An answer that contradicts itself ("a marketing agency" that "writes
server-side code") counts as unclear and changes nothing. A company only counts as selling its own
product when the model names the product, the company's own site mentions that name, and the model's
reason doesn't describe client work ("custom software for clients"); small models call most software
companies "product" companies otherwise. The verdict and its one-line reason show in
the company's details; it's stored with a hash of the site text, so re-scoring an unchanged site doesn't
ask again, and `--recalculate` re-applies stored verdicts when these rules change. Companies scored before
Ollama was running are caught up with `npm run fitcheck` (or **AI check** on the Overview page). The
prompt and kinds are in each field's file in [`src/config/fields/`](src/config/fields/).

### Product companies and agencies

Keyword scoring favours agencies: they list the stack they sell ("Node.js, Django, Flutter..."), while a
product company's site talks about its product. So while reading a site, scoring also looks for what tells
the two apart ([`src/config/product.ts`](src/config/product.ts), editable):

- **Product signs:** a pricing page or prices by the month or user, a free trial or "book a demo", sign-up or
  login into an app (`app.<domain>`, `/login`; not client or staff portals), developer docs (`docs.<domain>`,
  `/api`), its own app in the Play Store or App Store (the app id carries the company's name, not a client's),
  investors ("backed by Accel", "seed round"), jobs on a startup job board (Lever, Greenhouse, Ashby...).
- **Agency signs:** a services menu, a client portfolio, asking for a quote, "hire dedicated developers" or
  outsourcing, "a custom software development company". "Our clients" is shown but not weighed (product
  companies say it too).

A site with more product signs than agency signs looks like a product's. Such companies get the AI check
whatever their score, and when the model names the product they sell, they count as product companies:
+6 like a YC startup, a **Product** badge, and "Sells Zenskar" on their review card. Both are needed: small models call many agencies product companies, and on a sample of
real sites the signs alone flagged none of 40 agencies. A listing that carries another company's website (a
Calendly booking link, a parent brand) doesn't count either: the site must name the company. The company's
details show the signs found and why it counts or not. Companies scored before this read their sites again
with **Re-read every site** (`npm run enrich -- --reread --no-hunter`); new ones get it as they're scored.

In software, every scored company then has a type, and **the type comes before the score**: companies you added
yourself, then product companies, unclear ones, other lines of business, and agencies last. The score decides only
within each group, so an agency never passes a product company, however many technologies it lists.

| Type | When |
|---|---|
| Product | A YC startup, one on a list you imported as startups, or a product the AI check names and the site backs up |
| Agency | Three clear agency signs, or one when the AI check calls it an agency too. The AI alone is never enough |
| Other | The AI check says it's another line of business (IT support, training, a shop) |
| Unclear | Everything else, and any site not read for these signs yet |
| Big company | On the field's list (Razorpay, Postman, Zoho...): never cold-emailed, see [Openings](#openings) |

Your own answer counts more than all of this: **Product company** or **Agency** on a Review card, or in a company's
details, with an undo. Companies that are unclear only because their site was read before the app looked for these
signs are read again with **Check them now** on the Setup page (`npm run enrich -- --unchecked`), the best first.

### How you know the data is right

- **Companies** come from map and business listings, and are only scored on what their own website says.
  A site that can't be read is recorded (`enrichError`) and scores nothing for its content. When your
  own connection drops (Wi-Fi, a laptop going to sleep), scoring waits for it instead of recording every
  site as unreadable, and stops after 15 minutes offline; companies not scored yet are picked up by the
  next run.
- **Emails** must be on the company's own domain (or published by the company itself), can't be no-reply
  or placeholder addresses, and their domain must be able to receive mail. Each has a confidence and
  "found via" (their website, a listing, GitHub, Hunter, a guess), shown on every review card.
- **Before each send** the domain is checked again, and nothing goes out without your approval.
- **After sending**, bounces come back to your inbox; the inbox check marks those leads `BOUNCED`, and
  sending pauses by itself if more than 8% of recent first emails bounce. Bounces are the real test of an
  address; there's no reliable way to verify a mailbox without sending to it.

Words that are also plain English only count in unambiguous forms: "Node.js" not "node", "Express.js"
not "express", "Spring Boot" not "spring", "MEAN stack" not "mean", and "Go" only inside a list such as
"Node.js, Go, Python".

## Opening lines (personalization)

```bash
npm run personalize                          # every queued lead without an opening line
npm run personalize -- --city "Pune" --limit 20
npm run personalize -- --redo-fallback       # after installing Ollama: rewrite the rule-based lines
npm run personalize -- --force               # rewrite every line except ones you edited
```

Each email says in one line what the company builds: "I saw that Celoxis builds project portfolio
management software for PMOs." For every company with queued leads (scoring `MIN_SCORE`+), the local
model gets the company's name, description, the keywords found on its site and up to 2,000 characters of
homepage text. It only writes the end of the sentence ("builds project portfolio management software
for PMOs"); the code adds "I saw that Celoxis". Asked for a whole sentence, small models summarise the
company's website back to it ("Celoxis offers a range of innovative solutions..."), which reads as
automated.

Every answer is checked before it's used:

- The phrase starts with builds, makes, develops, runs or helps ("helps build X" becomes "builds X").
  It's 3 to 12 words, with no brochure words (solutions, services, various, such as, AI-powered...),
  no "you", "we" or "they", and no long lists.
- The whole line has no `!`, quotes, emojis, brackets or placeholders, and none of the banned phrases
  (flattery, buzzwords, mentioning the internship).
- Every name, product or technology it mentions must appear in what we know about the company,
  which catches made-up facts ("...with React and AWS" when the site never says so).
- At least one specific word from the company's site, not just its name.

A rejected answer gets one retry, with the reason. If that fails too, or Ollama isn't running, the line
falls back to "I saw that {{company}} works on {{topServiceOrTech}} projects.", using the most specific
tech found on the site ("I saw that Mauli Infotech works on Android and iOS projects."). The sentence,
prompt, limits, banned words and fallback wording are in
[`src/config/personalization.ts`](src/config/personalization.ts).

### Installing Ollama

1. Install it from [ollama.com](https://ollama.com) (Windows, macOS, Linux; on Windows also
   `winget install Ollama.Ollama`). It runs in the background on `http://localhost:11434` (`OLLAMA_URL`).
2. `ollama pull llama3.1:8b` (about 4.9 GB, needs ~8 GB of RAM). On a low-RAM machine use
   `ollama pull qwen2.5:3b` and set `OLLAMA_MODEL=qwen2.5:3b`.
3. The Review page shows whether Ollama is reachable. Run "Rewrite rule-based lines" (or
   `npm run personalize -- --redo-fallback`) to upgrade lines written before it was installed, and
   **AI check** on the Overview page (or `npm run fitcheck`) for companies scored before it.

Lines are written in normal sentence case: capitals copied from a website ("Smart Kiosk Software for Hotels")
become small letters, while names and short forms (React Native, SaaS, API) keep theirs. The ordinary words are
listed in [`src/config/ordinaryWords.ts`](src/config/ordinaryWords.ts); a word that isn't there may be a name, and
stays as it is. Each run also fixes lines saved before, except the ones you edited or imported.

Companies are processed one at a time. With a recent NVIDIA GPU (6 GB is enough for the 8B model) expect
1–3 s each; on a laptop CPU, 20–60 s. Only the opening line and the fit check use the model: the rest of
the email is your template, which keeps every email factual.

## Reviewing leads

Nothing is sent without your approval. Use the **Review** page of the UI, or `npm run review` in a
terminal (`--city`, `--min-score`):

- Companies that can be emailed now come first. The rest say why not: their website says they've
  [shut down](#companies-that-have-shut-down), another company
  [with the same email domain](#two-companies-with-the-same-email-domain) comes first, their mail server doesn't confirm the
  mailbox, or it hasn't been checked yet. **Look for someone else** asks the mail server again and looks for
  another person they name; **LinkedIn** opens their page, people and a note. Companies you're in touch
  with, or where someone who can be emailed is already approved, aren't listed; they come back if that
  email bounces.
- One card per company, in the order the emails will go out: in software your own companies, then product companies,
  unclear ones and agencies; within each, best score first; at the same score,
  companies hiring now, then companies with a product of their own, then the most direct contact (a
  named person or founder, then HR). Each card has the company, city,
  website, score, keywords found, the contact (email, name, where it was found, confidence; switch to
  the company's other contact from the same card), and the start of the email as it will be sent: the
  greeting, your introduction, the opening line, and the sentences about the project that fits this
  company best (and why it was picked).
- Edit the opening line, or the name used in "Hi <name>," (empty means "Hi there,"). Edits save when
  you leave the field.
- Every email, follow-ups included, uses a name only when it's surely a person's: you typed it, it came with a surname
  (from the site's team page, for example), or it's a common first name
  ([`src/config/firstNames.ts`](src/config/firstNames.ts)). `enq@` and `link@` read like names too, so any other gets
  "Hi there,". So does a name with a team or page word in it ("Acme Team", "Our Story") or that starts with the
  company's own name, unless you typed it.
- **Preview** shows the full email exactly as it would be sent, plus anything still to
  fill in on the Setup page. **Send me a test** mails that exact
  email, with the resume, to your own address.
- **Approve** (needs an opening line), **reject**, or approve every company scoring at least N
  (by default only those that can be emailed now). Only a
  company's best approved contact is emailed; its other contacts are used only if that one bounces.
- At most `DAILY_LIMIT` (10) new companies a day are emailed, so the order above decides who hears from you first.

Your decisions stick: re-scoring a company never changes a lead you approved, rejected or edited.
With `AUTO_APPROVE_MIN_SCORE` set, leads with a HIGH-confidence contact at companies scoring at least
that are approved automatically once their opening line is written.

### Who to email

In software, the Setup page asks who gets emailed:

- **Every company that qualifies** (the default), or
- **Product companies, and others that are hiring.** Agencies then never get one, even while they're hiring. An
  unclear company waits, even if you approved it, until you say what it is on its Review card, or choose **Email
  anyway** for that one company. A company in another line of business is written to only while it's hiring.

It holds for auto-approve, the autopilot and Send now, and it's asked again just before each email goes out.
Follow-ups obey it too: one to an agency you wrote to before you chose this stays on hold, and the Outreach page shows
which ones and lets you follow up anyway. Companies you add yourself always get theirs. Big companies never
get a cold email under either choice, unless you add the address of a person there yourself; a shared inbox isn't enough.
Before you choose, the page says how many of the companies you approved would wait.

### Companies that have shut down

When a company's own website says that it has shut down ("Acme has shut down.", "We've made the difficult decision to close
Acme"), nobody there gets an email: no first email, also not when you added the company or typed the address in, and no
follow-up. This works in every line of work. The company gets a **Shut down** badge, and its Review card quotes the
sentence. If the website is wrong or was misread, **It's still open** lets its emails go again.

The app looks for this each time it reads a website; **Recalculate scores** looks through the homepages it read before.
"Applications closed", "closed on Sundays", a closed funding round, an office that closed or another company's end don't
count. The words are in [`src/config/closed.ts`](src/config/closed.ts), in English only.

### Two companies with the same email domain

Listings sometimes have one company under two names, or each of its offices as a company of its own. If two companies in
your list have addresses at the same domain (`hr@acme.example` and `press@acme.example`), only one of them gets a first email: the
one you're already in touch with, or else the better one of those you approved. This works in every line of work, and it's
asked again just before each email goes out. The other company's Review card says which one comes first; its turn comes only
if that email bounces. Follow-ups to anyone you already wrote to go on.

Every address the app knows of a company counts, also one you rejected. Domains that all sorts of companies use, such as
`gmail.com` or an internet provider's, don't: they're listed in [`src/config/domains.ts`](src/config/domains.ts).

## Openings

In software, the **Openings** page lists jobs to apply for yourself: backend, full-stack and intern roles, without the senior
and lead ones. Nothing is sent from it.

- **Watch a company:** paste websites or job board links. Greenhouse, Lever and Ashby boards are read once a day
  through their public APIs, without a key. Other boards can't be read: the company stays on the list with a link to
  its careers page.
- **Openings for you:** what's open there now in your country or open to anyone, newest first, with **Apply**, **Mark
  applied** and **Not for me**. Openings in other countries are one click away.
- **Apply on their site:** big companies such as Razorpay, Groww and CRED. The first check puts them on the list, and
  they show up here when they have an opening for you. You can take any of them off.

A watched company that is also in your list gets the openings and the points for them there. In a terminal:

```bash
npm run openings                                       # read every board now
npm run openings -- --add "acme.com https://jobs.lever.co/acme"
```

## Companies you add yourself

For a startup you found yourself, say on Wellfound, YC's job board or a careers page, use **Add a
company** on the Review page. Give any one of:

- the company's **website** (`acme.io`);
- a **job post**: Wellfound, Y Combinator, Lever, Greenhouse, Ashby, Workable, or the company's own
  careers page. Lever, Greenhouse and Ashby posts are read through their public APIs for the role and
  company name. Wellfound and YC pages aren't fetched, so their role is read off the link (check it). The
  company's site is then found from its name;
- the **email** of someone there. It's used as given and goes first among the company's contacts.

Choose what to **ask for**: a full-time job (the default) or an internship. Then type the **role** if
the post names one. Adding runs a short background job that reads the site, looks for the founders'
addresses (and checks your typed one, when `MAILBOX_CHECKS` is on), and writes the opening line. The
company then waits in Review, under the **Added by you** filter, with a "Yours" badge.

How these companies differ from the ones found automatically:

- they get +10 ("Added by you"), and the score penalties (CMS-only site, training company, large
  employer...) are dropped, since you checked the company yourself;
- they're never approved automatically, whatever `AUTO_APPROVE_*` says: you approve each one;
- they have their own daily limit, `PICKS_DAILY_LIMIT` (10), for first emails, on top of `DAILY_LIMIT`, and go
  out first, so they never take the place of the found companies' emails. Their follow-ups count toward `FOLLOWUP_DAILY_LIMIT`;
- an address you typed, or one the app found on their site or through Hunter, gets its first email
  unless its mail server says it doesn't exist, even with `SEND_UNCONFIRMED=false`: you approve each
  one yourself. Addresses guessed from a name or a pattern still need their mail server to confirm them;
- shared inboxes (info@, careers@) are shown for them too, so you can choose. The job log suggests
  adding a founder's address when that's all it found.

Every Review card has an **Asks for** control, so you can switch any company between the internship
email and the job email, and edit the role.

### Job emails

A company asked for a job gets `templates/job-initial.md`, `job-followup1.md` and `job-followup2.md`.
They say when you graduate, if you filled that in ("May 2027"), and that you can start full-time then, or
earlier as an intern. Set `JOB_RESUME_PATH` to attach a resume written for full-time roles. A resume
whose summary says "seeking an internship" doesn't fit a job email. Left empty, `RESUME_PATH` is used.

## Email templates

Change the wording under **Email wording** on the Setup page. The files in `templates/` are the originals it starts from. The first line of
`initial.md` is the subject (`Subject: ...`). Follow-ups reply in the same thread as
"Re: &lt;subject&gt;", so they have no subject line. `linkedin.md` is the LinkedIn connection note.

| Placeholder | Value |
|---|---|
| `{{firstName}}` | the contact's first name, or "there" when it isn't known |
| `{{company}}` | the company's short name ("Grras Solutions", not "Grras Solutions Pvt. Ltd.") |
| `{{personalizedLine}}` | the reviewed opening line |
| `{{projectLine}}` | the one of your work samples that fits this company best (below); with no samples, its paragraph is left out |
| `{{topic}}` | `linkedin.md` only: the most specific tech or service on their site ("Django and Node.js") |
| `{{senderName}}` | `SENDER_NAME` |
| `{{senderFirstName}}` | the first word of `SENDER_NAME` ("I'm Vedant, ...") |
| `{{intro}}` | who you are: "a final-year BBA student" |
| `{{roleName}}`, `{{roleTitle}}` | the kind of work ("marketing"), and with a capital |
| `{{linksLine}}` | your portfolio, GitHub and LinkedIn links in a sentence; left out when you have none |
| `{{graduation}}` | when you graduate ("May 2027") |
| `{{roleWanted}}` | job emails: "Marketing Manager role", or your own kind of role when the company has none set |
| `{{roleLine}}` | job emails: "I'd like to apply for the Marketing Manager role.", or "I'd like to join your team as a marketing executive." |
| `{{role}}` | job emails: the role set for the company, or your job title |

An unknown placeholder, an empty value or a typo like `{company}` stops with a message saying what to
fix, instead of sending a broken email. The first email ends with a one-line opt-out ("If now isn't a
good time, just reply and I won't follow up."). It's polite and keeps spam complaints down; delete it
if you prefer.

### Your work samples (`{{projectLine}}`)

Add them on the Setup page: one sentence each, the tools used, and the kinds of company they suit.

A sample clearly matches a company when:

1. one of its kinds of company is the company's **main business**, in its own words: "Acme is a fintech
   platform". Being on the site isn't enough: "trusted by fintech, healthcare and retail brands", "software for
   fintech startups", a menu or a list of services say nothing about what the company is
   ([`src/config/mainBusiness.ts`](src/config/mainBusiness.ts));
2. or it shares more specific tools with the company than any other sample (Node.js, Django, Spring Boot...
   "REST API" doesn't count; MERN and MEAN count as their parts).

When none does, the email mentions the sample with **Mention this one when no sample clearly matches a
company** switched on. Without one, it's the closest by anything found on the site, then the first one listed.
The sentences say why, and name no tool or topic twice:

- Shared tools: "Like you, I work with Node.js and PostgreSQL. During an internship I built …"
- Its main business: "During an internship I built …, which is close to your fintech work."
- Nothing in common: "Most of my work is in Node.js, Express.js and TypeScript. During my internship I built …",
  naming the specific tools used in most of your samples (left out when the sample itself names the first of them).

The wording is in `PROJECT_LINE` in [`src/config/personalization.ts`](src/config/personalization.ts). Two or
three different samples work much better than one.

## LinkedIn

LinkedIn is never fetched or scraped (that breaks its terms and gets accounts restricted). Instead:

- **Links from the company's own site.** While scoring, the crawler keeps the LinkedIn links on the pages
  it reads: the company page (also from the site's JSON-LD `sameAs`), and people's profiles with the
  name and role printed next to them on team and about pages ("Rahul Sharma · Co-founder, CTO").
  Share buttons and the web agency's own page are ignored. Small firms often have a "personal" profile
  named after the company (`linkedin.com/in/acmeinfotech`); that's used as the company page. Companies
  scored before this existed get links when re-read: **Find LinkedIn links** on the LinkedIn page (for
  the city and fit filters shown) or `npm run enrich -- --min-fit 3`.
- **Searches you open yourself.** For every company: people search for HR, recruiters and talent
  acquisition at that company, and for founders, CEO/CTO and engineering managers
  (`"Acme Infotech" AND (founder OR CTO OR ...)`), plus a company-page search when the site doesn't
  link one. They open in your own logged-in browser.
- **A connection note** from [`templates/linkedin.md`](templates/linkedin.md), greeting the person found
  on the site when there is one, with a counter for the 200-character limit of a free account's note
  (Premium allows 300) and a Copy button.
  Free accounts get a limited number of notes a month; otherwise connect without one and send it as a
  message once they accept.
- **Mark as contacted** to keep track; the LinkedIn page hides contacted companies by default.
- **They replied**, once contacted: starts a [conversation](#after-a-reply) and stops any emails to that company.

**Today** on the LinkedIn page is a list of up to 10 companies a day (`LINKEDIN_A_DAY` in
[`src/config/sending.ts`](src/config/sending.ts)) that qualify but that no email can reach: your email bounced,
no mailbox there can be confirmed, or they only publish a shared inbox. The ones you emailed or approved come
first, then the best scores. You write every message yourself.

**All companies** lists companies by fit score (default: at least 3, i.e. backend work found), and
filters companies without any email ("No email found"), which is where LinkedIn helps most.

## Sending

### Setup

1. Turn on 2-Step Verification for the Google account, then create an App Password
   (Google Account → Security → 2-Step Verification → App passwords).
2. On the Setup page: your name, your resume as a PDF, and Gmail with that App Password. Or by hand in
   `.env`: `SENDER_NAME`, `RESUME_PATH`, `GMAIL_USER` and `GMAIL_APP_PASSWORD`. The Review and Outreach
   pages list whatever is still missing.
3. Stay in dry run (the default) for a first run: every email is written to `logs/dry-run.log` and nothing is sent
   or changed. Read them, use **Send me a test** on a preview, then switch on **Real sending** on the Setup page (`DRY_RUN=false` in `.env`).

Gmail's SMTP and IMAP are used directly (`smtp.gmail.com`, `imap.gmail.com`), not a Google API.

### Running it

```bash
npm run send                 # inbox check, due follow-ups, then first emails to approved leads
npm run send -- --limit 5    # at most 5 emails this run
npm run send -- --dry-run    # write them to logs/dry-run.log instead, whatever DRY_RUN says
npm run followup             # inbox check and due follow-ups only
npm run inbox                # record replies and bounces now
npm run stuck                # contacts an older version left behind after a crash (only lists them)
```

Or the **Outreach** page. One run, once a day (weekday mornings work best), does everything:

1. **Checks the inbox** over IMAP (Gmail's All Mail, so archived replies count too) for messages about
   the emails sent: matched by thread headers, the contact's address, or another address at the same
   company domain. Replies mark the lead `REPLIED`, "remove me"/"unsubscribe" replies `UNSUBSCRIBED`,
   delivery failures `BOUNCED` (delays are ignored); out-of-office answers are recorded but the sequence
   goes on. Each message is stored once as an `InboxEvent`, with a snippet shown on the Outreach page.
   If the inbox can't be read, the run sends no follow-ups.
2. **Sends due follow-ups** (`followup1.md` after `FOLLOWUP_1_DAYS`, `followup2.md` `FOLLOWUP_2_DAYS`
   after that), as replies in the same thread.
3. **Sends first emails** to approved leads, best company first, with the resume attached. Only one
   contact per company is emailed; the company's other approved contact waits, and is only used if the
   first one bounces.

Follow-ups and first emails go out by turns, so a run that is cut short got to both.

### When an email gets lost

Sometimes the connection drops, or the computer goes off, at the very moment an email goes out. Then nobody can
be sure whether Gmail took it. The app never just sends it again. It looks for the email in your Sent folder for
75 minutes, and usually that settles it. Until then the email is under **Emails that need you** on the Outreach
page, where you can decide yourself:

- **It was sent:** it counts as sent, and the follow-ups go on from there.
- **Resend:** it goes out once more, when your sending hours and limits allow it. The app looks in Sent one last
  time before that.

An email that Gmail refused is listed there too, with the reason and **Resend**. Until you decide, nobody else at
that company gets an email.

If Gmail refuses your login, or its own daily limit is reached, all sending stops, and the reason is at the top of
the page. Put it right and press **Resume sending**.

Emails go out through [nodemailer-outbox](https://github.com/Vedanttttt05/nodemailer-outbox), which keeps them in
your database until the mail server has them. How it's used here is in [docs/OUTBOX_PLAN.md](docs/OUTBOX_PLAN.md).
Before that, a crash could leave a contact behind for good: `npm run stuck` lists those, with what to do about
each. It changes nothing.

### After a reply

**Outreach > Replied** has one card per company that answered, by email or on LinkedIn: what they wrote, the
stage (call, test task, interview, offer, closed), a date to remember, and your notes. **Open in Gmail** goes
to their message; the app never answers for you.

The ones waiting for you come first, and the Overview says so when a reply has waited more than two days or a
date is today. An inbox check notices when you answered from Gmail, and when they write again. For an answer
by phone or on LinkedIn, use **I answered**.

### Rules that always apply

- At most `DAILY_LIMIT` (10) first emails and `FOLLOWUP_DAILY_LIMIT` (20) follow-ups a day, counted in `TIMEZONE`.
  Neither takes the other's place. Each company gets up to two follow-ups, so twice as many keep up. There's a
  random `MIN_DELAY_SEC`–`MAX_DELAY_SEC` pause between them, also across a restart. Gmail allows far more;
  staying low keeps the account healthy and gives you time to answer replies.
- A new sender warms up (`SEND_WARMUP=true`, the default): 10 emails a day in the first week of real
  sending and 18 in the second, follow-ups included, then the full limits. Jumping straight to full volume looks like spam.
- Real emails only go out in working hours: `SEND_HOURS` (default `10-17`) in `TIMEZONE`, Monday to
  Friday unless `SEND_WEEKENDS=true`. An email that lands at 3 a.m. or on a Sunday sits under the next
  morning's mail. Outside the window a run only checks the inbox and says when the window opens; a run
  that reaches the end of the window stops there. `--ignore-send-window` overrides it; dry runs and
  "Send me a test" ignore it.
- Nobody gets the same email twice: a lead's first email and each follow-up can only be saved once, and an email
  that may have gone out is only sent again when you say so.
- These rules are checked again just before every attempt, also after a restart and for an email that is tried
  again.
- Only a computer with the `send` task (`AUTOPILOT_TASKS`, all of them by default) sends real emails.
- An address whose domain can't receive mail is marked bounced without sending; one the server refuses
  is marked bounced at once.
- If more than 8% of the last 14 days' first emails bounced (at least 3), sending pauses until you clean
  up the leads (`--ignore-bounce-rate` overrides it). Tune `BOUNCE_GUARD` in
  [`src/config/sending.ts`](src/config/sending.ts), which also holds the reply, opt-out and bounce patterns.
- A wrong App Password or Gmail's daily quota stops all sending until you press **Resume sending**; after a
  network hiccup the email is tried again by itself (three failures in a row stop the run).

## Configuration

All configuration comes from `.env` and is validated on startup with zod. The Setup page writes the settings
you need for sending there; everything else is optional. Invalid values stop the command
with a list of what is wrong. See [`.env.example`](.env.example) for every option. Optional API keys can
stay empty; those sources are skipped and logged.

Sending: `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `SENDER_NAME`, `RESUME_PATH`, `JOB_RESUME_PATH`,
`DAILY_LIMIT` (10 first emails), `FOLLOWUP_DAILY_LIMIT` (20), `PICKS_DAILY_LIMIT` (10, companies you added), `SEND_WARMUP` (true), `MIN_DELAY_SEC`/`MAX_DELAY_SEC` (120/300), `FOLLOWUP_1_DAYS`/`FOLLOWUP_2_DAYS` (4/7),
`SEND_HOURS` (10-17), `SEND_WEEKENDS` (false), `DRY_RUN` (true) and `TIMEZONE` (Asia/Kolkata).

Each field's targeting (name keywords, map categories, scoring words, prompts) is one file in
[`src/config/fields/`](src/config/fields/). What all fields share, such as city aliases and large employers, is in
[`src/config/keywords.ts`](src/config/keywords.ts). Website host rules
are in [`src/config/domains.ts`](src/config/domains.ts). Tune either without touching logic.

## Logs

Human-readable logs go to stderr. JSON logs are appended to `logs/app.log`, which is git-ignored.
Set `LOG_LEVEL=debug` for more detail.

## Development

```bash
npm run ui                                  # web UI on http://localhost:3000
npm test                                    # vitest unit tests
npm run test:db                             # tests against a real database: a throwaway local Postgres
npm run typecheck
npm run db:migrate:dev -- --name <change>   # after editing prisma/schema.prisma
npm run db:studio                           # browse data
```

## Project structure

```
prisma/
  schema.prisma          data model (City, Company, Lead, EmailLog, InboxEvent, Watch, Opening, ApiUsage, AppSetting)
  migrations/
src/
  config/                env validation, targeting keywords, website host rules, product and agency signs,
                         opening-line and project-line rules, AI fit check prompt, sending/inbox rules
  db/                    Prisma client (driver adapter: pg)
  sources/               discovery sources: overpass, overture, geoapify, foursquare, yc, wikidata, hn,
                         mca, list (startup CSVs), github
  services/              geocoder, cities, city membership, companies (dedupe/merge), crawler,
                         email extraction & classification, people and mailbox checks, LinkedIn links,
                         scorer, product signals, company types, who to email, openings, job boards and
                         the watchlist, AI fit check, rescoring, website resolver, enrichment,
                         companies you add (picks), Hunter/GitHub contacts, quota, Ollama client,
                         personalizer, projects, templates, email composer, review, send order (priority),
                         outreach (sending runs, reply stats), the rules for sending, the outbox (what is
                         on its way, failed or lost), mailer (dry run, test emails), inbox (IMAP), shared settings
  jobs/                  discover, enrich, fitcheck, contacts, personalize, pick, openings, send, inbox
  server/                web UI API (Fastify), background job runner, autopilot
  cli/                   interactive commands (city.ts, review.ts), contacts left behind (stuck.ts), running the
                         UI without a terminal (desktop.ts: autostart, desktop shortcut)
  utils/                 logger, HTTP, retry/backoff, rate limiter, normalization, city matching,
                         DNS checks, time zones, keeping the PC awake, lifecycle
templates/               email templates (initial, followups, job-*), LinkedIn note
deploy/                  running the sending on a Linux server
docs/                    ARCHITECTURE.md: how the whole pipeline works; OUTBOX_PLAN.md: how emails go out
public/                  web UI (plain HTML/CSS/JS modules, no build step)
tests/                   vitest unit tests; tests/db: the ones that need a database
```
