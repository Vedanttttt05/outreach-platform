# cold-email

A self-hosted cold-email pipeline for backend internship outreach:

```
discover companies → enrich (website, emails, tech stack) → score → personalize
  → review/approve → send → check replies → follow up → stats
```

Built with Node.js, TypeScript, PostgreSQL and Prisma. It deliberately avoids Google APIs, Google Maps
scraping, LinkedIn scraping and cloud LLMs. Discovery uses OpenStreetMap (plus optional free-tier APIs),
and personalization runs on a local [Ollama](https://ollama.com) model.

> **Status:** under active development. Done so far: schema, config, city management, and company
> discovery. Enrichment, personalization, review, sending and follow-ups are next.

## Requirements

- Node.js ≥ 22.12
- PostgreSQL 14+ (local install or Docker)

## Setup

```bash
npm install                 # also generates the Prisma client
cp .env.example .env        # then edit DATABASE_URL (other values can wait)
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
```

The target is small IT, software, web and app development companies and agencies. Each source
returns raw companies. These are cleaned and de-duplicated, then stored without overwriting anything
already known. Re-running discovery is safe: existing companies only get their empty fields filled in.

| Source | Needs | What it does |
|---|---|---|
| `overpass` | nothing | OpenStreetMap via the Overpass API. Finds places whose name matches the keyword list, or tagged `office=it/company/software/telecommunication` or `craft=software`. One query per 10 s. Retries move to a mirror when the main server is busy. |
| `overture` | nothing | [Overture Maps](https://overturemaps.org) Places: open business listings from Meta, Microsoft, AWS, TomTom and others. This is the largest source by far. DuckDB reads the latest release straight from its public S3 bucket, fetching only the data around the city, in about 20 s. Keeps software/IT/web-design categories, plus keyword-named offices. |
| `geoapify` | `GEOAPIFY_API_KEY` | Geoapify Places (office and commercial-building categories). IT and company offices are kept; other categories need a keyword name. Mostly OSM data, so it adds little on top of `overpass` + `overture`. It is slow (10–45 s per page). Free plan: 3,000 credits/day; one city costs at most 100. |
| `foursquare` | `FOURSQUARE_API_KEY` | Foursquare Places in the Software Company, IT Service, Technology Business, Tech Startup and Website Designer categories, plus searches for "software company", "web development", "IT services" and "app development". Chains are excluded, as are repair shops and retail. About 10 API calls per city. Uses the 2025+ API, so the key must be a **service key**. |
| `mca` | `--file` | A "Company Master Data" CSV you download from [data.gov.in](https://data.gov.in). Keeps active companies with keyword names, registered in the last 8 years, whose registered address mentions a saved city. Old city names such as Bangalore and Bombay are understood. Both known header styles are supported. |
| `github` | `GITHUB_TOKEN` | GitHub organizations whose profile location is the city. Requires a website, skips student clubs, colleges and communities, and stores the org's top repo languages and public email. |

Sources without their key are skipped with a log line. A failing source doesn't stop the others.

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

That is far more than you can email at 25 a day. Scoring (next phase) is what picks the best ones,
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

### De-duplication

Names are normalized (lowercase, punctuation removed, and `pvt`, `ltd`, `private limited`, `llp`,
`opc` dropped), so "ACME INFOTECH PRIVATE LIMITED" and "Acme Infotech Pvt. Ltd." are the same company.
A company is matched by normalized name within the same city, then by website domain anywhere. Matching
records are merged. Empty fields are filled in, tech stacks and found emails are combined, and existing
values are never overwritten.

### What gets filtered out

Most of these live in [`src/config/keywords.ts`](src/config/keywords.ts), so you can tune them:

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

## Configuration

All configuration comes from `.env` and is validated on startup with zod. Invalid values stop the command
with a list of what is wrong. See [`.env.example`](.env.example) for every option. Optional API keys can
stay empty; those sources are skipped and logged.

Targeting rules live in [`src/config/keywords.ts`](src/config/keywords.ts): the company-name
keywords, OSM tags, API categories and queries, exclusion lists and city aliases. Website host rules
are in [`src/config/domains.ts`](src/config/domains.ts). Tune either without touching logic.

## Logs

Human-readable logs go to stderr. JSON logs are appended to `logs/app.log`, which is git-ignored.
Set `LOG_LEVEL=debug` for more detail.

## Development

```bash
npm test                                    # vitest unit tests
npm run typecheck
npm run db:migrate:dev -- --name <change>   # after editing prisma/schema.prisma
npm run db:studio                           # browse data
```

## Project structure

```
prisma/
  schema.prisma          data model (City, Company, Lead, EmailLog, ApiUsage)
  migrations/
src/
  config/                env validation, targeting keywords, website host rules
  db/                    Prisma client (driver adapter: pg)
  sources/               discovery sources: overpass, overture, geoapify, foursquare, mca, github
  services/              geocoder (Nominatim), cities, companies (normalize, dedupe, merge)
  jobs/                  discover
  cli/                   interactive commands (city.ts)
  utils/                 logger, HTTP, retry/backoff, rate limiter, normalization, city matching, lifecycle
tests/                   vitest unit tests
```
