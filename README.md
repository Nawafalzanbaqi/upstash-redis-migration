# Upstash Redis Migration Tools

Two zero-dependency Node.js CLI scripts for working with [Upstash Redis](https://upstash.com/) over its REST API:

- **`migrate.js`** — copy keys from one Upstash Redis database to another (account-to-account migration), with type-aware replication and TTL preservation
- **`export-results.js`** — export campaign/contest entries stored in a Redis list to a CSV file ready for Excel

> No `npm install` needed — both scripts use only the built-in `fetch` API. Console output is in Arabic.

## Requirements

- Node.js **18+** (for the global `fetch` API)
- Upstash Redis REST credentials (URL + token) from the Upstash console

## `migrate.js` — database-to-database migration

Replicates keys of any type (STRING, LIST, SET, ZSET, HASH) between two Upstash databases, preserving TTLs, in batched pipeline writes.

### Setup

```bash
export SRC_URL="https://old-xxxx.upstash.io"
export SRC_TOKEN="..."
export DST_URL="https://new-yyyy.upstash.io"
export DST_TOKEN="..."
```

### Usage

```bash
node migrate.js --dry-run              # preview only, no writes (start here)
node migrate.js --prefix guess:        # only keys starting with "guess:" (still dry)
node migrate.js --prefix guess: --go   # actually migrate
node migrate.js --go --overwrite       # delete destination keys before copying
```

| Flag | Effect |
|---|---|
| `--dry-run` | Default behavior — scan and report without writing |
| `--prefix <p>` | Limit migration to keys matching `<p>*` |
| `--go` | Perform the actual writes |
| `--overwrite` | Delete each destination key before copying |

## `export-results.js` — CSV export

Reads entries from a Redis list, deduplicates them, and writes a UTF-8 (BOM) CSV that opens correctly in Excel.

### Setup

```bash
export KV_REST_API_URL="https://xxxx.upstash.io"    # or UPSTASH_REDIS_REST_URL
export KV_REST_API_TOKEN="..."                       # or UPSTASH_REDIS_REST_TOKEN
```

### Usage

```bash
node export-results.js
```

The CSV is written to the current directory.

> ⚠️ **Privacy note**: exported files contain participant personal data (names, phone numbers, emails). They are gitignored by default — keep them out of version control and delete them when no longer needed.

## Security

- No credentials are stored in the code — everything is read from environment variables at runtime.
- `.env*` and `*.csv` are gitignored.

## License

MIT
