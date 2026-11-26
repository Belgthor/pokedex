/**
 * Startup guard tests.
 *
 * The server must refuse to start when a signing secret is missing, too short, a leftover
 * placeholder, or identical across the two tokens. Each case runs the real entry point in a child
 * process, because the guard is deliberately a process-level failure.
 *
 * The child runs from the OS temp directory so dotenv cannot find a developer's backend/.env and
 * quietly supply the value the test is trying to withhold.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const ENTRY = path.resolve(__dirname, '../dist/index.js');
const VALID_ACCESS = 'unit-access-secret-0123456789abcdef';
const VALID_REFRESH = 'unit-refresh-secret-0123456789abcdef';

/** Environment with the secrets removed, so each test opts in to exactly what it provides. */
const cleanEnv = () => {
    const env = { ...process.env };
    delete env.JWT_SECRET;
    delete env.REFRESH_TOKEN_SECRET;
    delete env.MONGODB_URI;
    delete env.PORT;
    return env;
};

const start = env => spawnSync(process.execPath, [ENTRY], {
    cwd: os.tmpdir(),
    env,
    encoding: 'utf8',
    timeout: 15000,
});

const refusal = (label, env, pattern) => {
    const result = start(env);
    const output = `${result.stdout || ''}${result.stderr || ''}`;

    assert.equal(result.status, 1, `${label}: expected exit code 1, got ${result.status}`);
    assert.match(output, pattern, `${label}: unexpected message:\n${output}`);
};

test('refuses to start without JWT_SECRET', () => {
    const env = cleanEnv();
    env.REFRESH_TOKEN_SECRET = VALID_REFRESH;
    refusal('missing access secret', env, /JWT_SECRET is not set/);
});

test('refuses to start without REFRESH_TOKEN_SECRET', () => {
    const env = cleanEnv();
    env.JWT_SECRET = VALID_ACCESS;
    refusal('missing refresh secret', env, /REFRESH_TOKEN_SECRET is not set/);
});

test('refuses to start when a secret is still a placeholder', () => {
    const env = cleanEnv();
    env.JWT_SECRET = 'your_super_secret_key_change_this';
    env.REFRESH_TOKEN_SECRET = VALID_REFRESH;
    refusal('placeholder access secret', env, /JWT_SECRET still looks like a placeholder/);
});

test('refuses to start when a secret is too short', () => {
    const env = cleanEnv();
    env.JWT_SECRET = 'short-secret';
    env.REFRESH_TOKEN_SECRET = VALID_REFRESH;
    refusal('short access secret', env, /JWT_SECRET is too short/);
});

test('refuses to start when both secrets are identical', () => {
    const env = cleanEnv();
    env.JWT_SECRET = VALID_ACCESS;
    env.REFRESH_TOKEN_SECRET = VALID_ACCESS;
    refusal('identical secrets', env, /must be different/);
});
