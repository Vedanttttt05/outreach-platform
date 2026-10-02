# cold-email

A self-hosted cold-email pipeline for backend internship outreach:

```
discover companies → enrich (website, emails, tech stack) → score → personalize
  → review/approve → send → check replies → follow up → stats
```

Built with Node.js, TypeScript, PostgreSQL and Prisma. It deliberately avoids Google APIs, Google Maps
scraping, LinkedIn scraping and cloud LLMs. Discovery uses OpenStreetMap (plus optional free-tier APIs),
and personalization runs on a local [Ollama](https://ollama.com) model.

> **Status:** under active development. Phase 1 is done: schema, config, and city management.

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
npm run city:add -- "Navi Mumbai"            # geocodes via OpenStreetMap Nominatim, asks before saving
npm run city:add -- "Aurangabad, Maharashtra" # add a region to disambiguate; saved as "Aurangabad"
npm run city:add -- "Pune" --radius 20       # radius (km) for radius-based sources, default 15
npm run city:list
npm run city:disable -- "Pune"               # keep data, skip in discovery
npm run city:enable -- "Pune"
npm run city:remove -- "Pune"                # only allowed while the city has no companies
```

City names are case-insensitive in every command. `city:remove` refuses when a city has companies,
so lead history (and the "never email the same person twice" guarantee) is never lost. Disable the
city instead.

## Configuration

All configuration comes from `.env` and is validated on startup with zod. Invalid values stop the command
with a list of what is wrong. See [`.env.example`](.env.example) for every option. Optional API keys can
stay empty; those sources are skipped and logged.

Targeting keywords (company-name patterns, and later the scoring terms) live in
[`src/config/keywords.ts`](src/config/keywords.ts) so you can tune them without touching logic.

## Logs

Human-readable logs go to stderr. JSON logs are appended to `logs/app.log`, which is git-ignored.
Set `LOG_LEVEL=debug` for more detail.

## Development

```bash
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
  config/                env validation (env.ts), editable keyword lists (keywords.ts)
  db/                    Prisma client (driver adapter: pg)
  services/              geocoder (Nominatim), cities
  cli/                   interactive commands (city.ts)
  utils/                 logger, retry/backoff, rate limiter, HTTP, lifecycle/shutdown
```
