/**
 * Regression tests for refresh-token rotation.
 *
 * Refresh tokens used to carry only `{ id }`, signed with a second-resolution `iat`. Two refreshes
 * inside the same second therefore produced the exact same JWT, so rotating the stored token wrote
 * the old value back and a replayed token was still accepted. Each token now carries a unique jti.
 *
 * The secrets are set before the controller is required, because it reads them at import time.
 */
process.env.JWT_SECRET = 'test-access-secret-0123456789abcdef';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret-0123456789abcdef';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { generateTokens } = require('../dist/controllers/trainerController.js');

const REFRESH_SECRET = process.env.REFRESH_TOKEN_SECRET;
const ACCESS_SECRET = process.env.JWT_SECRET;

test('two refreshes in the same second never return the same token', () => {
    const first = generateTokens('trainer-1', 'trainer');
    const second = generateTokens('trainer-1', 'trainer');

    assert.notEqual(first.refreshToken, second.refreshToken);

    const a = jwt.decode(first.refreshToken);
    const b = jwt.decode(second.refreshToken);

    // Same issued-at second, different identity: uniqueness comes from the jti, not from timing.
    assert.equal(a.iat, b.iat);
    assert.notEqual(a.jti, b.jti);
});

test('every issued refresh token is distinct across a burst', () => {
    const tokens = Array.from({ length: 50 }, () => generateTokens('trainer-1', 'trainer').refreshToken);
    assert.equal(new Set(tokens).size, tokens.length);
});

test('refresh tokens carry a jti and still verify with the refresh secret', () => {
    const { refreshToken } = generateTokens('trainer-1', 'trainer');

    const decoded = jwt.verify(refreshToken, REFRESH_SECRET);
    assert.equal(decoded.id, 'trainer-1');
    assert.match(decoded.jti, /^[0-9a-f-]{36}$/i);

    // A refresh token must never be accepted as an access token: different signing secret.
    assert.throws(() => jwt.verify(refreshToken, ACCESS_SECRET));
});

test('access tokens are unaffected and still verify', () => {
    const { accessToken } = generateTokens('trainer-1', 'moderator');

    const decoded = jwt.verify(accessToken, ACCESS_SECRET);
    assert.equal(decoded.id, 'trainer-1');
    assert.equal(decoded.role, 'moderator');
});
