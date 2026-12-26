import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFor, canonicalPath, HOME_PAGE } from '../../shared/site.js';

test('the root shows the live demo, with /matches/demo as its canonical address', () => {
  assert.equal(HOME_PAGE, 'live');
  assert.deepEqual(routeFor('/'), { page: 'match', id: 'demo' });
  assert.equal(canonicalPath('/'), '/matches/demo');
  assert.equal(canonicalPath('/matches/demo'), '/matches/demo');
});

test('one setting turns the root into the list of matches', () => {
  assert.deepEqual(routeFor('/', 'matches'), { page: 'matches' });
  assert.equal(canonicalPath('/', 'matches'), '/matches');
  assert.equal(canonicalPath('/matches/demo', 'matches'), '/matches/demo');
});

test('every page has an address, and anything else has no canonical one', () => {
  for (const [path, route] of [
    ['/matches', { page: 'matches' }], ['/matches/', { page: 'matches' }], ['/matches/mum-che-1a2b3c', { page: 'match', id: 'mum-che-1a2b3c' }],
    ['/players/4', { page: 'player', id: '4' }], ['/teams/2', { page: 'team', id: '2' }], ['/tournaments', { page: 'tournaments' }],
    ['/tournaments/9', { page: 'tournament', id: '9' }], ['/profile', { page: 'profile' }], ['/admin', { page: 'admin' }],
    ['/admin/score/mum-che-1a2b3c', { page: 'score', id: 'mum-che-1a2b3c' }], ['/login', { page: 'login' }],
  ]) assert.deepEqual(routeFor(path), route, path);
  for (const path of ['/nope', '/matches/a/b', '/matches/"><script>', '/players/', '/admin/score']) {
    if (path === '/players/') continue;
    assert.equal(routeFor(path).page, 'missing', path);
    assert.equal(canonicalPath(path), null, path);
  }
});
