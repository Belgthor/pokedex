/**
 * End-to-end HTTP tests for the backend API.
 *
 * Boots the compiled server (`dist/index.js`) exactly as production does, against a throwaway
 * MongoDB provided by mongodb-memory-server, and drives it over real HTTP. Nothing outside the
 * repository is required: no .env, no database server, no fixtures.
 *
 *   npm run test:e2e
 *
 * The first run downloads a MongoDB binary (~120 MB) into ~/.cache/mongodb-binaries, so it needs
 * network access once. Secrets are fixed test values passed through the environment; dotenv never
 * overrides variables that are already set, so a developer's real .env has no effect here.
 *
 * Covered: registration and the role-escalation guard, login, refresh-token rotation and replay
 * rejection, staff-only creation, and the per-trainer ownership rules on updates.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const BACKEND_ROOT = path.resolve(__dirname, '../..');
const ACCESS_SECRET = 'integration-access-secret-0123456789abcdef';
const REFRESH_SECRET = 'integration-refresh-secret-0123456789abcdef';
const PASSWORD = 'correct-horse-battery';

const ctx = { logs: [] };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Ask the OS for a free port so parallel runs never collide. */
const freePort = () => new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
    });
});

async function api(method, route, { token, body } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(ctx.base + route, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });

    let data = null;
    try { data = await res.json(); } catch { /* empty or non-JSON body */ }
    return { status: res.status, data };
}

const currentPokemon = async () => (await api('GET', `/api/pokemon/${ctx.pokemonId}`)).data;

before(async () => {
    ctx.mongod = await MongoMemoryServer.create({ instance: { dbName: 'pokedex' } });
    ctx.uri = ctx.mongod.getUri('pokedex');

    const port = await freePort();
    ctx.base = `http://127.0.0.1:${port}`;

    ctx.server = spawn(process.execPath, ['dist/index.js'], {
        cwd: BACKEND_ROOT,
        env: {
            ...process.env,
            MONGODB_URI: ctx.uri,
            PORT: String(port),
            JWT_SECRET: ACCESS_SECRET,
            REFRESH_TOKEN_SECRET: REFRESH_SECRET,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    ctx.server.stdout.on('data', chunk => ctx.logs.push(chunk.toString().trim()));
    ctx.server.stderr.on('data', chunk => ctx.logs.push('[stderr] ' + chunk.toString().trim()));

    let ready = false;
    for (let attempt = 0; attempt < 120 && !ready; attempt++) {
        try { ready = (await fetch(`${ctx.base}/api/pokemon`)).ok; } catch { /* not up yet */ }
        if (!ready) await sleep(250);
    }
    if (!ready) throw new Error('backend never became ready:\n' + ctx.logs.join('\n'));

    await mongoose.connect(ctx.uri);
}, { timeout: 180000 });

after(async () => {
    try { if (ctx.server) ctx.server.kill('SIGKILL'); } catch { /* already gone */ }
    try { if (mongoose.connection.readyState) await mongoose.disconnect(); } catch { /* noop */ }
    try { if (ctx.mongod) await ctx.mongod.stop(); } catch { /* noop */ }
});

test('serves the public Pokemon list without a token', async () => {
    const res = await api('GET', '/api/pokemon');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.data));
});

test('registration ignores a client-supplied role', async () => {
    for (const name of ['admin', 'ash', 'misty']) {
        const res = await api('POST', '/api/trainers/register', { body: { name, password: PASSWORD } });
        assert.equal(res.status, 201, `registering ${name}`);
    }

    // The escalation attempt: ask for admin while self-registering.
    const sneaky = await api('POST', '/api/trainers/register', {
        body: { name: 'sneaky', password: PASSWORD, role: 'admin' },
    });
    assert.equal(sneaky.status, 201);

    const login = await api('POST', '/api/trainers/login', {
        body: { name: 'sneaky', password: PASSWORD, deviceId: 'sneaky-device' },
    });
    assert.equal(login.data.trainer.role, 'trainer');
});

test('a trainer promoted in the database reports the new role on login', async () => {
    await mongoose.connection.db.collection('trainers')
        .updateOne({ name: 'admin' }, { $set: { role: 'moderator' } });

    const login = await api('POST', '/api/trainers/login', {
        body: { name: 'admin', password: PASSWORD, deviceId: 'admin-device' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.trainer.role, 'moderator');
    ctx.adminAccess = login.data.token;
});

test('login issues tokens signed with the configured secrets', async () => {
    const res = await api('POST', '/api/trainers/login', {
        body: { name: 'ash', password: PASSWORD, deviceId: 'ash-device' },
    });
    assert.equal(res.status, 200);

    const access = jwt.verify(res.data.token, ACCESS_SECRET);
    assert.equal(access.role, 'trainer');

    const refresh = jwt.verify(res.data.refreshToken, REFRESH_SECRET);
    assert.ok(refresh.jti, 'refresh tokens must carry a unique id');

    ctx.ashAccess = res.data.token;
    ctx.ashRefresh = res.data.refreshToken;
});

test('refresh rotates the token and rejects the previous one', async () => {
    const rotated = await api('POST', '/api/trainers/refresh', {
        body: { refreshToken: ctx.ashRefresh, deviceId: 'ash-device' },
    });
    assert.equal(rotated.status, 200);
    // Regression: two refreshes in the same second used to return the identical string.
    assert.notEqual(rotated.data.refreshToken, ctx.ashRefresh, 'rotation must issue a distinct token');

    const replay = await api('POST', '/api/trainers/refresh', {
        body: { refreshToken: ctx.ashRefresh, deviceId: 'ash-device' },
    });
    assert.equal(replay.status, 403, 'a rotated refresh token must not be reusable');

    ctx.ashAccess = rotated.data.token;
    ctx.ashRefresh = rotated.data.refreshToken;
});

test('back-to-back refreshes never collide', async () => {
    const first = await api('POST', '/api/trainers/refresh', {
        body: { refreshToken: ctx.ashRefresh, deviceId: 'ash-device' },
    });
    const second = await api('POST', '/api/trainers/refresh', {
        body: { refreshToken: first.data.refreshToken, deviceId: 'ash-device' },
    });

    assert.equal(second.status, 200);
    assert.notEqual(first.data.refreshToken, second.data.refreshToken);

    ctx.ashAccess = second.data.token;
    ctx.ashRefresh = second.data.refreshToken;
});

test('only staff can create a dex entry', async () => {
    const payload = {
        dex: 25, name: 'PIKACHU', candy: 'PIKACHU', region: 'KANTO',
        release: true, releaseDate: '2016-07-06T00:00:00.000Z',
        shinyDex: true, releaseShiny: true, mainDex: true,
    };

    const denied = await api('POST', '/api/pokemon', { token: ctx.ashAccess, body: payload });
    assert.equal(denied.status, 403);

    const created = await api('POST', '/api/pokemon', { token: ctx.adminAccess, body: payload });
    assert.equal(created.status, 201);

    ctx.pokemonId = created.data._id;
    assert.ok(ctx.pokemonId);
});

test('a trainer can set a flag on their own entry', async () => {
    const doc = await currentPokemon();
    const res = await api('PUT', `/api/pokemon/${ctx.pokemonId}`, {
        token: ctx.ashAccess,
        body: { ...doc, trainer: [{ name: 'ash', shiny: true }] },
    });
    assert.equal(res.status, 200);

    const after = await currentPokemon();
    assert.equal(after.trainer.find(t => t.name === 'ash').shiny, true);
});

test("a trainer cannot edit another trainer's entry", async () => {
    const doc = await currentPokemon();
    const res = await api('PUT', `/api/pokemon/${ctx.pokemonId}`, {
        token: ctx.ashAccess,
        body: { ...doc, trainer: [{ name: 'ash', shiny: true }, { name: 'misty', shiny: true }] },
    });

    assert.equal(res.status, 403);
    assert.match(res.data.message, /another trainer/i);
});

test('a trainer cannot edit catalogue fields, and nothing is written', async () => {
    const doc = await currentPokemon();
    const res = await api('PUT', `/api/pokemon/${ctx.pokemonId}`, {
        token: ctx.ashAccess,
        body: { ...doc, release: false },
    });

    assert.equal(res.status, 403);
    assert.match(res.data.message, /release/);

    const after = await currentPokemon();
    assert.equal(after.release, true, 'a rejected edit must not persist');
});

test('staff may edit catalogue fields', async () => {
    const doc = await currentPokemon();
    const res = await api('PUT', `/api/pokemon/${ctx.pokemonId}`, {
        token: ctx.adminAccess,
        body: { ...doc, release: false },
    });

    assert.equal(res.status, 200);
    assert.equal((await currentPokemon()).release, false);
});

test('updates require a token and deletes require admin', async () => {
    const doc = await currentPokemon();

    const anonymous = await api('PUT', `/api/pokemon/${ctx.pokemonId}`, { body: { ...doc } });
    assert.equal(anonymous.status, 401);

    const denied = await api('DELETE', `/api/pokemon/${ctx.pokemonId}`, { token: ctx.ashAccess });
    assert.equal(denied.status, 403);
});
