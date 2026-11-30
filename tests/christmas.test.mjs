import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ChristmasCue,
  CHRISTMAS_LIMIT_MS,
  isChristmasMessage,
} from '../dist/easter-eggs/christmas-cue.js';
import {securityHeadersForPath} from '../server/http/security.mjs';

function fixture() {
  let now = 0,
    next = 0;
  const jobs = new Map(),
    opened = [],
    closed = [];
  const cue = new ChristmasCue({
    clock: () => now,
    makeId: () => String(++next),
    setTimer: (fn, delay) => {
      jobs.set(next, {fn, at: now + delay});
      return next;
    },
    clearTimer: (id) => jobs.delete(id),
    onOpen: () => opened.push(now),
    onClose: (reason) => closed.push(reason),
  });
  return {
    cue,
    jobs,
    opened,
    closed,
    step(ms) {
      now += ms;
      for (const [id, job] of jobs)
        if (job.at <= now) {
          jobs.delete(id);
          job.fn();
        }
    },
  };
}

test('Christmas command accepts only the complete keyword and ordinary chat stays ordinary', () => {
  for (const text of ['christmas', '  CHRISTMAS  ', 'Christmas'])
    assert.equal(isChristmasMessage(text), true);
  for (const text of [
    '',
    undefined,
    null,
    {},
    'merry christmas',
    'christmas!',
    '<b>christmas</b>',
  ])
    assert.equal(isChristmasMessage(text), false);
  const f = fixture();
  assert.equal(f.cue.receive({text: 'Merry Christmas!'}), false);
  assert.deepEqual(f.opened, []);
});
test('scene has a fixed two minute deadline that repeated live messages cannot extend', () => {
  const f = fixture();
  assert.equal(f.cue.receive({text: 'Christmas'}), true);
  f.step(60000);
  assert.equal(f.cue.receive({text: 'christmas'}), false);
  assert.equal(f.cue.remaining, 60000);
  f.step(59999);
  assert.equal(f.cue.active, true);
  f.step(1);
  assert.equal(f.cue.active, false);
  assert.deepEqual(f.closed, ['timeout']);
  assert.equal(f.jobs.size, 0);
  assert.equal(CHRISTMAS_LIMIT_MS, 120000);
});
test('exiting or finishing locally does not close another player and suppresses repeat spam', () => {
  const a = fixture(),
    b = fixture();
  for (const f of [a, b]) f.cue.receive({text: 'christmas'});
  a.step(31000);
  assert.equal(a.cue.close('finished'), true);
  assert.equal(a.cue.close(), false);
  assert.equal(b.cue.active, true);
  assert.equal(a.cue.receive({text: 'christmas'}), false);
  a.step(89000);
  assert.equal(a.cue.receive({text: 'christmas'}), true);
  a.cue.dispose();
  b.cue.dispose();
  assert.equal(a.jobs.size, 0);
  assert.equal(b.jobs.size, 0);
});
test('checking the monotonic deadline closes a scene even if background timers were delayed', () => {
  const f = fixture();
  f.cue.receive({text: 'christmas'});
  f.jobs.clear();
  f.step(130000);
  f.cue.check();
  assert.equal(f.cue.active, false);
  assert.deepEqual(f.closed, ['timeout']);
});
test('only the Christmas presentation may be framed by the game; admin and other paths stay protected', () => {
  for (const path of [
    '/easter-eggs/christmas/',
    '/easter-eggs/christmas/index.html',
  ]) {
    const headers = securityHeadersForPath(path),
      csp = headers['Content-Security-Policy'];
    assert.equal(headers['X-Frame-Options'], 'SAMEORIGIN');
    assert.match(csp, /frame-ancestors 'self'/);
    assert.match(csp, /connect-src 'none'/);
    assert.match(csp, /frame-src 'none'/);
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe/);
  }
  for (const path of [
    '/',
    '/admin',
    '/admin/api',
    '/easter-eggs/christmas/index.html/other',
    '/easter-eggs/christmas/film.js',
  ]) {
    const headers = securityHeadersForPath(path);
    assert.equal(headers['X-Frame-Options'], 'DENY');
    assert.match(headers['Content-Security-Policy'], /frame-ancestors 'none'/);
  }
});
