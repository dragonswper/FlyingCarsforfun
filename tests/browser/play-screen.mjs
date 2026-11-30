import assert from 'node:assert/strict';
import {browserFixture, openPlayTools} from './support.mjs';
process.env.BROWSER_RESULTS ||= 'test-results/browser-play-screen';
const f = await browserFixture();
const init = () =>
  localStorage.setItem(
    'boost-circuit.v1',
    JSON.stringify({
      body: 'striker',
      arena: 'yuletide',
      mode: 'duel',
      duration: 120,
      difficulty: 'expert',
      quality: 'low',
      musicEnabled: false,
      sound: false,
      vehicleRevision: 2,
      performanceRevision: 1,
      rendering: {
        lighting: 'basic',
        grass: 'off',
        shadows: 'off',
        frameLimit: 30,
      },
    })
  );
const ready = async (p) => {
  await p.goto(f.base + '/');
  await p.waitForFunction(
    () => window.boostCircuit || !document.getElementById('error').hidden,
    null,
    {timeout: 120000}
  );
  assert.equal(
    await p.locator('#error').isVisible(),
    false,
    await p.textContent('#error-detail')
  );
};
const inside = (el) => {
  const r = el.getBoundingClientRect();
  return (
    r.width > 0 &&
    r.left >= 0 &&
    r.top >= 0 &&
    r.right <= innerWidth + 1 &&
    r.bottom <= innerHeight + 1
  );
};
try {
  await f.run(
    'play-setup-clear-hierarchy-tools-and-mode-memory',
    async (p) => {
      await p.setViewportSize({width: 607, height: 1068});
      await ready(p);
      await p.click('#open-play');
      assert.equal(
        await p.locator('#play-screen [data-mode]:visible').count(),
        4
      );
      assert.equal(await p.locator('#play-more').getAttribute('open'), null);
      assert.equal(await p.locator('#cup-button').isVisible(), false);
      assert.match(
        await p.textContent('#play-summary'),
        /1v1.*2 minutes.*Expert/
      );
      assert.ok(await p.locator('#play-button').evaluate(inside));
      assert.equal(
        await p.locator('#arena-select option:checked').textContent(),
        'Yuletide Market'
      );
      await p.mouse.move(1, 1);
      await p.screenshot({
        path: f.out + '/clean-exhibition.png',
        timeout: 60000,
      });
      await openPlayTools(p);
      for (const id of [
        'overdrive-modes',
        'cup-button',
        'open-competition',
        'academy-button',
        'custom-training-button',
        'replay-studio-button',
      ])
        assert.equal(await p.locator('#play-more #' + id).count(), 1);
      for (const [button, dialog] of [
        ['overdrive-modes', 'arcade-dialog'],
        ['cup-button', 'cup-dialog'],
        ['academy-button', 'academy-dialog'],
        ['custom-training-button', 'training-packs-dialog'],
        ['replay-studio-button', 'replay-library'],
        ['open-competition', 'competition-dialog'],
      ]) {
        await p.click('#' + button);
        await p.locator('#' + dialog).waitFor({state: 'visible'});
        await p.keyboard.press('Escape');
        await p.locator('#' + dialog).waitFor({state: 'hidden'});
      }
      await p
        .locator('#play-content')
        .evaluate((el) => (el.scrollTop = el.scrollHeight));
      assert.ok(await p.locator('#play-button').evaluate(inside));
      await p.click('[data-mode=standard]');
      await p.click('#play-back');
      await p.click('#open-play');
      assert.equal(
        await p.getAttribute('[data-mode=standard]', 'aria-pressed'),
        'true'
      );
      await p.click('#play-back');
      await p.click('#open-training');
      assert.equal(
        await p.locator('#play-screen [data-mode]:visible').count(),
        2
      );
      assert.equal(await p.locator('[data-mode=standard]').isVisible(), false);
      assert.equal(await p.locator('[data-mode=snowday]').isVisible(), false);
      assert.equal(await p.locator('#duration').isVisible(), false);
      await p.click('#play-back');
      await p.click('#open-play');
      assert.equal(
        await p.getAttribute('[data-mode=standard]', 'aria-pressed'),
        'true'
      );
      await p.setViewportSize({width: 1280, height: 800});
      await p.locator('#play-content').evaluate((el) => (el.scrollTop = 0));
      await p.screenshot({
        path: f.out + '/desktop-exhibition.png',
        timeout: 60000,
      });
    },
    {init}
  );
  await f.run(
    'play-setup-mobile-action-stays-reachable',
    async (p) => {
      await ready(p);
      await p.click('#open-play');
      for (const size of [
        {width: 390, height: 844},
        {width: 844, height: 390},
      ]) {
        await p.setViewportSize(size);
        await p.locator('#play-content').evaluate((el) => (el.scrollTop = 0));
        assert.ok(await p.locator('#play-screen').evaluate(inside));
        assert.ok(await p.locator('#play-button').evaluate(inside));
        assert.ok(
          await p
            .locator('#play-content')
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 2)
        );
        assert.ok(
          await p.locator('#play-button').evaluate((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.height >= 44 &&
              document.elementFromPoint(
                r.left + r.width / 2,
                r.top + r.height / 2
              ) === el
            );
          })
        );
        await p.mouse.move(1, 1);
        await p.screenshot({
          path: f.out + `/mobile-${size.width}.png`,
          timeout: 60000,
        });
        await p.locator('#play-screen .mutator-options > summary').click();
        await p
          .locator('#play-content')
          .evaluate((el) => (el.scrollTop = el.scrollHeight));
        assert.ok(
          await p
            .locator('#play-content')
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 2)
        );
        assert.ok(await p.locator('#play-button').evaluate(inside));
        await p.locator('#play-screen .mutator-options > summary').click();
      }
    },
    {mobile: true, init}
  );
  await f.run(
    'play-setup-snowday-and-practice-launch-real-modes',
    async (p) => {
      await ready(p);
      await p.click('#open-play');
      assert.equal(
        await p.getAttribute('#arena-select', 'aria-describedby'),
        null
      );
      await p.click('[data-mode=snowday]');
      assert.equal(
        await p.getAttribute('#arena-select', 'aria-describedby'),
        'arena-mode-note'
      );
      assert.equal(await p.inputValue('#arena-select'), 'glacier');
      assert.equal(await p.locator('#arena-select').isDisabled(), true);
      assert.match(
        await p.textContent('#arena-mode-note'),
        /Snow Day uses Glacier/
      );
      assert.match(await p.textContent('#play-summary'), /3v3 hockey/);
      await p.click('#play-button');
      await p.waitForFunction(
        () =>
          boostCircuit.getState().active &&
          boostCircuit.getState().mode === 'snowday',
        null,
        {timeout: 120000}
      );
      const snow = await p.evaluate(() => boostCircuit.getState());
      assert.equal(snow.arena, 'glacier');
      assert.equal(snow.players.length, 6);
      assert.equal(snow.remaining, 120);
      await p.click('#pause-button');
      await p.click('#leave-button');
      await p.click('#open-training');
      assert.equal(await p.locator('#arena-select').isDisabled(), false);
      await p.click('[data-mode=free]');
      await p.click('#play-button');
      await p.waitForFunction(
        () =>
          boostCircuit.getState().active &&
          boostCircuit.getState().mode === 'free',
        null,
        {timeout: 120000}
      );
      await p.keyboard.down('KeyW');
      await p.waitForFunction(() => boostCircuit.getState().speed > 3);
      await p.keyboard.up('KeyW');
    },
    {init}
  );
} finally {
  await f.close();
}
