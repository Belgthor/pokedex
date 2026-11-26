/**
 * Regression tests for the ownership guard on PUT /api/pokemon/:id.
 *
 * The guard lives in `buildOwnedUpdate`, which decides what a non-staff trainer is allowed to
 * write. It is the only thing standing between a logged-in trainer and every other trainer's
 * collection, so it is tested directly rather than through the HTTP layer (which would need a
 * live MongoDB and a real login).
 *
 * Run with `npm test` (compiles first, then executes the compiled controller).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildOwnedUpdate } = require('../dist/controllers/pokemonController.js');

/** A stored document shaped like the real ones: Dates, a costume string, two trainer entries. */
const stored = {
    _id: 'p1',
    dex: 25,
    name: 'PIKACHU',
    candy: 'PIKACHU',
    region: 'KANTO',
    release: true,
    releaseDate: new Date('2016-07-06T00:00:00.000Z'),
    shinyDex: true,
    releaseShiny: true,
    mainDex: true,
    costume: '',
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-01T00:00:00.000Z'),
    trainer: [
        { name: 'ash', shiny: false, lucky: false },
        { name: 'misty', shiny: true },
    ],
};

/** What the Angular client actually sends: the whole document as JSON, one flag flipped. */
const echo = () => JSON.parse(JSON.stringify(stored));
const ash = { name: 'ash' };

test('applies the caller’s own flag and keeps the other entries', () => {
    const body = echo();
    body.trainer[0].shiny = true;

    const result = buildOwnedUpdate(stored, body, ash);

    assert.ok(result.update, `unexpected rejection: ${result.error}`);
    assert.equal(result.update.trainer.length, 2);
    assert.equal(result.update.trainer.find(t => t.name === 'ash').shiny, true);
    assert.equal(result.update.trainer.find(t => t.name === 'misty').shiny, true);
});

test('rejects a change to another trainer’s entry', () => {
    const body = echo();
    body.trainer[1].shiny = false;

    const result = buildOwnedUpdate(stored, body, ash);

    assert.match(result.error ?? '', /another trainer/i);
    assert.equal(result.update, undefined);
});

test('rejects edits to catalogue fields and names the offending field', () => {
    const body = echo();
    body.release = false;
    body.trainer[0].lucky = true;

    const result = buildOwnedUpdate(stored, body, ash);

    assert.match(result.error ?? '', /rejected: release/);
    assert.equal(result.update, undefined);
});

test('rejects a body that does not contain the caller’s own entry', () => {
    const body = echo();
    body.trainer = [{ name: 'misty', shiny: true }];

    const result = buildOwnedUpdate(stored, body, ash);

    assert.match(result.error ?? '', /your own collection status/i);
});

test('adds an entry for a trainer who has none yet', () => {
    const body = echo();
    body.trainer = [{ name: 'brock', perfect: true }];

    const result = buildOwnedUpdate(stored, body, { name: 'brock' });

    assert.ok(result.update, `unexpected rejection: ${result.error}`);
    assert.equal(result.update.trainer.length, 3);
    assert.equal(result.update.trainer.find(t => t.name === 'brock').perfect, true);
});

test('tolerates echoed read-only fields and ISO dates', () => {
    const body = echo();
    body.id = 'p1';
    body.releaseDate = '2016-07-06T00:00:00.000Z';
    body.trainer[0].lucky = true;

    const result = buildOwnedUpdate(stored, body, ash);

    assert.ok(result.update, `unexpected rejection: ${result.error}`);
    assert.equal(result.update.trainer.find(t => t.name === 'ash').lucky, true);
});

test('never copies a non-allowlisted field from the request body', () => {
    const body = echo();
    body.trainer[0].evil = true;
    body.trainer[0].shiny = 'yes'; // wrong type: must not be written

    const result = buildOwnedUpdate(stored, body, ash);

    assert.ok(result.update, `unexpected rejection: ${result.error}`);
    const entry = result.update.trainer.find(t => t.name === 'ash');
    assert.equal(entry.evil, undefined);
    assert.equal(entry.shiny, false);
});

test('matches the caller’s name case-insensitively', () => {
    const body = echo();
    body.trainer[0].shiny = true;

    const result = buildOwnedUpdate(stored, body, { name: 'ASH' });

    assert.ok(result.update, `unexpected rejection: ${result.error}`);
    assert.equal(result.update.trainer.find(t => t.name.toLowerCase() === 'ash').shiny, true);
});
