import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import en from '../../client/src/i18n/en.js';
import hi from '../../client/src/i18n/hi.js';
import { codeFor, ERRORS } from '../../shared/errors.js';
import * as schemas from '../../server/src/schemas.js';

const placeholders = (value) => [...new Set([...JSON.stringify(value).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
const files = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : [path];
});

test('both languages have every key, with the same placeholders and plural forms', () => {
  assert.deepEqual(Object.keys(hi).sort(), Object.keys(en).sort());
  for (const key of Object.keys(en)) {
    assert.deepEqual(placeholders(hi[key]), placeholders(en[key]), key);
    assert.equal(typeof hi[key], typeof en[key], key);
    assert.ok(typeof hi[key] === 'string' ? hi[key] : hi[key].other, key);
  }
});

test('every key the screens ask for exists', () => {
  const used = files('client/src').filter((f) => /\.jsx?$/.test(f) && !f.includes('i18n'))
    .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\b(?:t|rich)\('([\w.]+)'/g)].map((m) => [f, m[1]]));
  assert.ok(used.length > 200);
  assert.deepEqual(used.filter(([, key]) => !(key in en)), []);
});

test('every error the server can send has a code to translate', () => {
  const literals = files('server/src').filter((f) => f.endsWith('.js')).flatMap((f) => {
    const source = readFileSync(f, 'utf8');
    return [...source.matchAll(/(?:HttpError\(\d{3}, |\bfail\()(['`])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2]);
  });
  assert.ok(literals.length > 60);
  const unknown = literals.map((text) => text.replace(/\$\{[^}]+\}/g, 'X')).filter((text) => !codeFor(text));
  assert.deepEqual(unknown, []);
});

test('so does every message a schema can give', () => {
  // The schemas the routes check against; the others only describe the API.
  const used = new Set(files('server/src').filter((f) => f.endsWith('.js') && !f.endsWith('schemas.js'))
    .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\bcheck\((\w+),/g)].map((m) => m[1])));
  assert.ok(used.size > 25, `${used.size}`);
  const bad = [undefined, null, '', 'x'.repeat(2000), -1, 1.5, 1e12, [], {}, ['nope'], true];
  const messages = new Set();
  for (const name of used) {
    const schema = schemas[name];
    for (const key of Object.keys(schema.shape)) {
      for (const value of bad) {
        const result = schema.safeParse({ [key]: value });
        for (const issue of result.error?.issues ?? []) messages.add(issue.message);
      }
    }
  }
  assert.deepEqual([...messages].filter((message) => !codeFor(message)), []);
});

test('a message with a name in it gives the code and the name', () => {
  assert.deepEqual(codeFor('Aarav Mehta is not in the batting side'), { code: 'notBatting', vars: { name: 'Aarav Mehta' } });
  assert.deepEqual(codeFor('Team not found'), { code: 'teamMissing', vars: {} });
  assert.equal(codeFor('something else entirely'), null);
  for (const [code, template] of Object.entries(ERRORS)) assert.equal(codeFor(template.replace(/\{\w+\}/g, '7'))?.code, code, template);
});
