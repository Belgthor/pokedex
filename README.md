# Catch Club

A shared Pokémon GO collection tracker for a group of trainers. Each trainer signs in
with an email and password, logs the shinies and costume forms they have caught, and every
other trainer sees the change live. **Accounts, sessions and every caught Pokémon live in
MongoDB** — there is no third-party sign-in.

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
| `accounts` | one per login: unique email, trainer name, PBKDF2 password hash |
| `sessions` | hashed session tokens and their expiry; a TTL index clears expired ones |
| `trainers` | `_id` = the account id, display name, join date, last seen |
| `catches` | one document per trainer + form + shiny tick (`_id` is the composite key) |
| `events` | append-only change feed with a `seq` from `counters`, drives the live stream and activity list |
| `counters` | `{ _id: "events", seq }` so every change gets an ordered revision |

Indexes are created on first use (including the unique email index and the session TTL).
Everything is scoped by the authenticated account id; reads are shared inside the group.

### Environment

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | Connection string. Use the standard `mongodb://host1,host2` seed list, or `mongodb+srv://…` where SRV DNS works. |
| `MONGODB_DB` | Database name, defaults to `catchclub`. |
| `APP_ORIGIN` | Public origin, e.g. `https://pokedex.netfamily.ca`. Used for the CSRF check and the `Secure` cookie; comma separate several origins. Optional on loopback. |

Workers run on Cloudflare's network, so `MONGODB_URI` must be reachable from the
public internet (MongoDB Atlas, or a host with auth + TLS). A private LAN address such as
`192.168.x.x` only works when the app itself runs on that network, not when it is deployed.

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
`.dev.vars`. The first visit shows the sign-in form with a "Create account" tab; the
account is written to MongoDB and you are signed in immediately.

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
- `src/worker/auth.ts` — password hashing (PBKDF2-HMAC-SHA256, 210k rounds), session
  tokens and the session cookie.
- `src/worker/app.ts` — the API: `POST /api/auth/register`, `POST /api/auth/login`,
  `POST /api/auth/logout`, `GET /api/session`, `GET /api/collection`, `POST /api/catches`,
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

## Host it yourself

The app is a Cloudflare Worker (workerd), so it can run on your own machine next to your
MongoDB and be exposed on your own domain.

1. Copy `.dev.vars.example` to `.dev.vars` and set `MONGODB_URI` and `MONGODB_DB=catchclub`.
   Without authentication that is `mongodb://192.168.8.111:27017`; with it, percent-encode
   the password and name the user's database, e.g.
   `mongodb://homelab:YOUR_ENCODED_PASSWORD@192.168.8.111:27017/catchclub?authSource=admin`
   (`@` becomes `%40`, `!` becomes `%21`). `curl http://localhost:3001/api/health` then
   answers `"connected":true` once the app can really reach the server.
2. `bun install && bun run start` builds the Worker and serves it on `0.0.0.0:3001` with
   workerd. The Worker runs on your network, so it can reach a private MongoDB. Open the
   site and create the first trainer account.
3. Put it behind your tunnel or reverse proxy for your domain, for example a Cloudflare
   Tunnel pointing at `http://localhost:3001`.

### Accounts on your own domain

Trainers sign in with an email and a password you store yourself:

- `POST /api/auth/register` — checks the email is unique and the password is at least 8
  characters, stores a PBKDF2-SHA256 hash (210,000 rounds, random salt) in `accounts`,
  creates the trainer and returns an HttpOnly session cookie.
- `POST /api/auth/login` / `POST /api/auth/logout` — start a fresh 30-day session, or
  delete it and clear the cookie. Every write also needs a matching `Origin` header.
- `sessions` holds only SHA-256 hashes of the tokens, so a database dump cannot be
  replayed; the TTL index removes expired rows.

Set `APP_ORIGIN=https://pokedex.netfamily.ca` (exact origin, https) in `.dev.vars` so the
CSRF check and the `Secure` cookie match your domain. Registration is open to anyone who
can load the page, so keep the URL within the squad or put the site behind your tunnel's
access control.

Every write is checked against the browser's `Origin` header. If a proxy in front of the
app rewrites `Host` (nginx's `proxy_pass` does by default) the browser's `Sec-Fetch-Site`
header still proves the request came from your own page, so sign-in keeps working. A
`Cross-origin request refused.` answer means something else is calling the API with a
foreign `Origin`; the Worker logs the origin and hosts it saw, e.g.
`wrangler dev` output or your process log. If your proxy forwards `X-Forwarded-Host`,
its value is accepted as well.

### On your own Cloudflare account

```sh
bun run build
wrangler login
wrangler deploy --config dist/web_app/wrangler.json
wrangler secret put MONGODB_URI --config dist/web_app/wrangler.json
```

Set `MONGODB_DB` and `APP_ORIGIN` as vars or secrets on that Worker as well. A Worker deployed to Cloudflare cannot reach a private LAN
address, so a self-hosted MongoDB needs to be publicly reachable in that setup.
