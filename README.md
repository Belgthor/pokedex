# Catch Club

A shared Pokémon GO collection tracker for a group of trainers. Each trainer signs in
with their own account, logs the shinies and costume forms they have caught, and every
other trainer sees the change live. **All trainer and Pokémon data lives in MongoDB.**

Sprites come from [PokeMiners/pogo_assets](https://github.com/PokeMiners/pogo_assets)
(addressable 256×256 icons), converted losslessly to WebP in `public/sprites`.

## What it tracks

- **Shinies** — every species and costume form has its own shiny tick. A shiny always
  also marks the plain form, because catching one means you own the Pokémon.
- **Costumes** — every costume and alternate form the game has shipped, grouped under
  its species (Season 2023 Pikachu, GO Fest 2025 Squirtle, …).
- **The squad** — a merged view shows what the group owns. Each form lists the trainers
  who have it.

## MongoDB

The Worker connects with the official `mongodb` driver over TCP. Hyperdrive does not
support MongoDB, so each request opens one client (`maxPoolSize: 1`) and closes it again.

| Collection | Contents |
| --- | --- |
| `trainers` | `_id` = the signed-in `sub`, display name, join date, last seen |
| `catches` | one document per trainer + form + shiny tick (`_id` is the composite key) |
| `events` | append-only change feed with a `seq` from `counters`, drives the live stream and activity list |
| `counters` | `{ _id: "events", seq }` so every change gets an ordered revision |

Indexes are created on first use. Everything is scoped by the authenticated `sub`;
reads are shared inside the group.

### Environment

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | Connection string. Use the standard `mongodb://host1,host2` seed list, or `mongodb+srv://…` where SRV DNS works. |
| `MONGODB_DB` | Database name, defaults to `catchclub`. |

Locally, copy `.dev.vars.example` to `.dev.vars` (gitignored):

```sh
cp .dev.vars.example .dev.vars
```

## Start and check

```sh
bun install
bun run dev     # http://localhost:3001
bun test
bun run typecheck
bun run build
```

`bun run dev` runs the Worker in workerd through `@cloudflare/vite-plugin` and reads
`.dev.vars`. On a loopback origin with no auth configuration, one clearly labelled local
preview trainer is used; hosted origins require a real Freebuff sign-in.

```sh
# Run the MongoDB integration test against a real server:
MONGODB_TEST_URI=mongodb://127.0.0.1:27017 bun test
```

## How it works

- `src/shared/catalog.json` — 929 species / 1,485 forms, generated from the sprite list
  by `node scripts/build-catalog.mjs` (names cached in `scripts/pokedex-names.json`).
- `src/worker/store.ts` — the storage contract and shared validation.
- `src/worker/mongo.ts` — the MongoDB implementation (per-request client, index setup,
  ordered change sequence).
- `src/worker/app.ts` — the API: `GET /api/collection`, `POST /api/catches`,
  `POST /api/trainer`, `GET /api/activity`, `GET /api/stream`.
- `GET /api/stream` is a server-sent event stream that watches the `counters` sequence
  and tells every open browser when anything changes.
- `src/client/` — React views: collection grid, species drawer with per-form toggles,
  trainers leaderboard, live activity rail.

`vite.config.ts` contains one workaround: MongoDB's connection-string parser pulls in
`tr46`, which does a CJS `require("punycode/")` that workerd cannot call at runtime, so
the dev dependency optimizer is taught to resolve that specifier.

## Sprites

`scripts/asset-names.txt` lists the exact PokeMiners files used. To refresh the art:

```sh
# download every .icon.png listed into public/sprites, then:
python3 -m venv .venv && .venv/bin/pip install pillow
.venv/bin/python scripts/optimize-sprites.py   # lossless WebP, ~3.7k files
node scripts/build-catalog.mjs
```

## Publish with Freebuff

1. Create a site and target the preview environment.
2. `sites_enable_auth` for Sign in with Freebuff.
3. Add `MONGODB_URI` (and optionally `MONGODB_DB`) as a Sites secret for that site, or
   add the deployment's IP ranges to your Atlas network access list.
4. `bun run build`, then deploy with `deploy.json`.

`FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER` and `APP_ORIGIN` are injected by Sites. There is
no client secret.
