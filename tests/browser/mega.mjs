import assert from 'node:assert/strict';
import {
  browserFixture,
  selectSettingsCategory,
  openPlayTools,
} from './support.mjs';
process.env.BROWSER_RESULTS ||= 'test-results/browser-mega';
const f = await browserFixture();
const preferences = () =>
  localStorage.setItem(
    'boost-circuit.v1',
    JSON.stringify({
      username: 'Mega QA',
      body: 'striker',
      arena: 'coast',
      quality: 'mobile',
      sound: false,
      musicEnabled: false,
      vehicleRevision: 2,
      performanceRevision: 1,
      onlineConnection: 'server',
      network: {region: 'oceania', maxPing: 999, strict: false},
      rendering: {resolutionScale: 50, shadows: 'off', grass: 'off'},
    })
  );
async function ready(p) {
  await p.goto(f.base + '/');
  await p.waitForFunction(() => window.boostCircuit, null, {timeout: 120000});
}
async function online(p, mode) {
  await p.click('#open-online');
  await p.evaluate(
    () => (document.querySelector('#matchmaking-advanced').open = true)
  );
  await p.selectOption('#search-connection', 'server');
  await p.selectOption('#search-mode', 'duel');
  await p.fill('#search-server-url', f.base);
  await p.locator('#search-server-url').dispatchEvent('change');
  await p.selectOption('#search-mode', mode);
}
async function leave(p) {
  await p.click('#pause-button');
  await p.click('#leave-button');
  await p.waitForFunction(() => !boostCircuit.getState().active);
}
async function bounds(p, id) {
  assert.ok(
    await p.locator(id).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.left >= -1 &&
        r.top >= -1 &&
        r.right <= innerWidth + 1 &&
        r.bottom <= innerHeight + 1 &&
        el.scrollWidth <= el.clientWidth + 2
      );
    }),
    id + ' fits the viewport'
  );
}
try {
  await f.run(
    'mega-production-camera-profiles-hitboxes-and-mobile',
    async (p) => {
      await ready(p);
      assert.equal(await p.evaluate(() => boostCircuit.version), '1.37.0');
      await p.click('#settings-button');
      await p.selectOption('#precision-camera-preset', 'close');
      await p.click('#precision-camera-apply');
      await p.waitForFunction(
        () =>
          JSON.parse(localStorage.getItem('boost-circuit.v1')).camera
            .distance === 240
      );
      await p.fill('#precision-camera-name', 'My close camera');
      await p.click('#precision-camera-save');
      await selectSettingsCategory(p, 'controls');
      await p.selectOption('#precision-control-device', 'controller');
      await p.fill('#precision-control-name', 'Controller 1');
      await p.click('#precision-control-save');
      await p.locator('#settings-dialog [data-close]').first().click();
      await p.click('#garage-button');
      await p.selectOption('#precision-hitbox-family', 'dominus');
      await p.click('#precision-hitbox-apply');
      await p.waitForFunction(
        () => boostCircuit.getState().hitboxFamily === 'dominus'
      );
      await p.check('#precision-hitbox-overlay');
      for (const size of [
        {width: 390, height: 844},
        {width: 844, height: 390},
        {width: 320, height: 700},
      ]) {
        await p.setViewportSize(size);
        await bounds(p, '#garage-dialog');
      }
      await p.click('.garage-close');
      await p.click('#home-competition');
      await p.waitForFunction(() =>
        document
          .querySelector('#competition-rating')
          .textContent.includes('SERVER-VERIFIED')
      );
      for (const size of [
        {width: 390, height: 844},
        {width: 844, height: 390},
      ]) {
        await p.setViewportSize(size);
        await bounds(p, '#competition-dialog');
      }
      await p.fill('#competition-create [name=cupName]', 'Browser Cup');
      await p.fill('#competition-create [name=teamName]', 'Browser Team');
      await p.locator('#competition-create button').click();
      await p.waitForFunction(() =>
        document
          .querySelector('#competition-cups')
          .textContent.includes('Browser Cup')
      );
      assert.match(
        await p.locator('#competition-cups').textContent(),
        /1\/1 players/
      );
      await p.screenshot({path: f.out + '/mobile-cups.png'});
      await p.locator('#competition-dialog .competition-close').first().click();
      await p.click('#settings-button');
      await selectSettingsCategory(p, 'camera');
      for (const size of [
        {width: 390, height: 844},
        {width: 844, height: 390},
      ]) {
        await p.setViewportSize(size);
        await bounds(p, '#settings-dialog');
      }
    },
    {init: preferences, mobile: true}
  );

  await f.run(
    'mega-custom-training-share-retry-mirror-and-rewind',
    async (p) => {
      await ready(p);
      await p.click('#open-training');
      await openPlayTools(p);
      await p.click('#custom-training-button');
      await p.click('#training-new');
      await p.fill('#training-pack-name', 'Browser recovery');
      await p.fill('#training-shot-name', 'Left side');
      await p.fill('#training-car-p-x', '3');
      await p.fill('#training-ball-p-x', '4');
      await p.fill('#training-limit', '30');
      await p.click('#training-save');
      await p
        .locator('.precision-pack-card')
        .first()
        .getByRole('button', {name: 'SHARE', exact: true})
        .click();
      const code = await p.inputValue('#training-pack-code');
      assert.ok(code.startsWith('BCT1'));
      await p.fill('#training-pack-code', 'BCT1:not-a-pack');
      await p.click('#training-import');
      assert.ok(
        (await p.locator('#training-library-status').textContent()).length > 0
      );
      await p.fill('#training-pack-code', code);
      await p.click('#training-import');
      assert.equal(await p.locator('.precision-pack-card').count(), 2);
      await p
        .locator('.precision-pack-card')
        .first()
        .getByRole('button', {name: 'PLAY', exact: true})
        .click();
      await p.waitForFunction(
        () =>
          boostCircuit.getState().active && boostCircuit.getAcademy()?.custom,
        null,
        {timeout: 60000}
      );
      await p.waitForFunction(() => boostCircuit.getAcademy().time > 3);
      await p.click('#practice-tools-button');
      await p.check('#training-mirror');
      await p.locator('#training-variation').fill('1');
      await p.locator('#training-variation').dispatchEvent('input');
      await p.click('#training-retry');
      await p.waitForFunction(
        () =>
          boostCircuit.getAcademy().attempt === 2 &&
          boostCircuit.getAcademy().mirror &&
          boostCircuit.getAcademy().randomisation === 1
      );
      await p.waitForFunction(() => boostCircuit.getAcademy().time > 3);
      const before = await p.evaluate(() => boostCircuit.getAcademy().time);
      await p.click('#practice-tools-button');
      await p.locator('#custom-training-controls [data-rewind="2"]').click();
      assert.ok(
        await p.evaluate((t) => boostCircuit.getAcademy().time < t - 1, before)
      );
      await leave(p);
      await p.click('#open-training');
      await p.click('[data-mode=free]');
      await p.click('#play-button');
      await p.waitForFunction(
        () =>
          boostCircuit.getState().active &&
          boostCircuit.getState().mode === 'free'
      );
      for (const action of [
        'possession',
        'dribble',
        'pass',
        'launch',
        'defend',
        'freeze',
      ]) {
        await p.click('#practice-tools-button');
        await p.click(`[data-ball=${action}]`);
        assert.equal(await p.locator('#practice-dialog').isVisible(), false);
      }
      await p.keyboard.down('KeyW');
      await p.waitForFunction(() => boostCircuit.getState().speed > 3);
      await p.keyboard.up('KeyW');
    },
    {init: preferences}
  );

  await f.run(
    'mega-standard-and-original-snowday-arena',
    async (p) => {
      await ready(p);
      for (const mode of ['standard', 'snowday']) {
        await p.click('#open-play');
        await p.click(`[data-mode=${mode}]`);
        await p.click('#play-button');
        await p.waitForFunction(
          (m) =>
            boostCircuit.getState().active &&
            boostCircuit.getState().mode === m,
          mode,
          {timeout: 120000}
        );
        assert.equal(
          await p.evaluate(() => boostCircuit.getState().players.length),
          6
        );
        if (mode === 'snowday') {
          assert.equal(
            await p.evaluate(() => boostCircuit.getState().arena),
            'glacier'
          );
          assert.equal(
            await p.evaluate(() => boostCircuit.getState().ballShape),
            'puck'
          );
        }
        await p.keyboard.down('KeyW');
        await p.waitForFunction(() => boostCircuit.getState().speed > 4);
        await p.keyboard.up('KeyW');
        await p.screenshot({path: f.out + '/' + mode + '.png'});
        await leave(p);
      }
    },
    {init: preferences}
  );

  await f.run(
    'mega-local-practice-and-queue-to-human-match',
    async (p) => {
      await ready(p);
      await online(p, 'free');
      let authRequests = 0;
      p.on('request', (request) => {
        if (/\/api\/(session|ticket)$/.test(new URL(request.url()).pathname))
          authRequests++;
      });
      await p.click('#matchmaking-search');
      await p.waitForFunction(
        () =>
          boostCircuit.getState().active &&
          boostCircuit.getState().mode === 'free'
      );
      assert.equal(authRequests, 0);
      assert.equal(
        await p.evaluate(() => boostCircuit.getState().network),
        null
      );
      await leave(p);
      await online(p, 'duel');
      await p.click('#matchmaking-search');
      await p.locator('#queue-warmup').waitFor({state: 'visible'});
      await p.click('#queue-warmup');
      await p.waitForFunction(
        () =>
          boostCircuit.getState().queuePractice &&
          boostCircuit.getState().active
      );
      await p.keyboard.down('KeyW');
      await p.waitForFunction(() => boostCircuit.getState().speed > 3);
      await p.keyboard.up('KeyW');
      const guest = await f.browser.newContext({
        viewport: {width: 1000, height: 650},
      });
      await guest.addInitScript(preferences);
      const q = await guest.newPage();
      const errors = [];
      q.on('pageerror', (e) => errors.push(e.message));
      try {
        await ready(q);
        await online(q, 'duel');
        await q.click('#matchmaking-search');
        await Promise.all([
          p.waitForFunction(
            () =>
              boostCircuit.getState().active &&
              boostCircuit.getState().mode === 'duel' &&
              boostCircuit.getState().network,
            null,
            {timeout: 60000}
          ),
          q.waitForFunction(
            () =>
              boostCircuit.getState().active &&
              boostCircuit.getState().mode === 'duel' &&
              boostCircuit.getState().network,
            null,
            {timeout: 60000}
          ),
        ]);
        assert.equal(
          await p.evaluate(() => boostCircuit.getState().queuePractice),
          false
        );
        assert.equal(
          await p.locator('#queue-practice-banner').isVisible(),
          false
        );
        assert.equal(
          await p.evaluate(() => boostCircuit.getState().players.length),
          2
        );
        assert.deepEqual(errors, []);
      } finally {
        await guest.close();
      }
    },
    {init: preferences}
  );
} finally {
  await f.close();
}
