import assert from 'node:assert/strict';
import {browserFixture} from './support.mjs';
process.env.BROWSER_RESULTS ||= 'test-results/browser-christmas';
const f = await browserFixture();
const init = () => {
  if (window !== window.top) return;
  localStorage.setItem(
    'boost-circuit.v1',
    JSON.stringify({
      username: 'Christmas QA',
      body: 'striker',
      arena: 'coast',
      quality: 'mobile',
      sound: false,
      musicEnabled: false,
      vehicleRevision: 2,
      performanceRevision: 1,
      rendering: {
        resolutionScale: 50,
        lighting: 'basic',
        grass: 'off',
        shadows: 'off',
        frameLimit: 30,
      },
    })
  );
};
async function ready(p) {
  await p.goto(f.base + '/');
  await p.waitForFunction(() => window.boostCircuit, null, {timeout: 120000});
}
async function send(p, text = 'christmas', button = '#hud-chat-button') {
  await p.click(button);
  await p.fill('#chat-text', text);
  await p.click('#chat-send');
}
async function scene(p) {
  await p.locator('#christmas-scene[open]').waitFor();
  const frame = p.frameLocator('#christmas-scene iframe');
  await frame.locator('#c').waitFor();
  // The actual isolated film must have received its start message.
  await p.waitForFunction(
    () => document.querySelector('#christmas-scene iframe')?.contentWindow
  );
  return frame;
}
async function fixture(p) {
  await p.goto(f.base + '/hub/');
  await p.evaluate(async () => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/easter-eggs/christmas-scene.css';
    document.head.append(css);
    const {ChristmasScene} = await import('/easter-eggs/christmas-scene.js');
    window.testClock = 0;
    window.sceneClosed = [];
    window.scene = new ChristmasScene({
      clock: () => testClock,
      onClose: (reason) => sceneClosed.push(reason),
    });
    scene.receive({text: 'CHRISTMAS'});
  });
  return scene(p);
}
try {
  await f.run('christmas-original-film-finishes-and-cleans-up', async (p) => {
    const frame = await fixture(p);
    await frame.locator('#c').click({position: {x: 10, y: 100}});
    await p.screenshot({path: f.out + '/christmas-playing.png'});
    // Check the isolated iframe cannot read the game session or storage.
    const child = p
      .frames()
      .find((x) => x.url().includes('/easter-eggs/christmas/'));
    assert.equal(
      await child.evaluate(() => {
        try {
          parent.document;
          return false;
        } catch {
          return true;
        }
      }),
      true
    );
    const before = await child.evaluate(() =>
      document.getElementById('c').toDataURL()
    );
    await p.waitForTimeout(1000);
    assert.notEqual(
      await child.evaluate(() => document.getElementById('c').toDataURL()),
      before
    );
    // A forged message from a different Window must not close the real scene.
    await p.evaluate(() =>
      window.postMessage(
        {
          channel: 'boost-circuit.christmas.v1',
          type: 'finished',
          id: scene.cue.id,
        },
        '*'
      )
    );
    assert.equal(await p.locator('#christmas-scene').isVisible(), true);
    await p
      .locator('#christmas-scene')
      .waitFor({state: 'hidden', timeout: 40000});
    assert.deepEqual(await p.evaluate(() => sceneClosed), ['finished']);
    assert.equal(await p.locator('#christmas-scene iframe').count(), 0);
  });
  await f.run(
    'christmas-mobile-exit-and-two-minute-limit',
    async (p) => {
      await p.setViewportSize({width: 390, height: 844});
      await fixture(p);
      const box = await p.locator('.christmas-exit').boundingBox();
      assert.ok(box.x + box.width <= 390 && box.y >= 0 && box.height >= 44);
      assert.equal(
        await p
          .locator('#christmas-scene')
          .evaluate((e) => e.scrollWidth <= innerWidth),
        true
      );
      await p.click('.christmas-exit');
      assert.equal(await p.locator('#christmas-scene iframe').count(), 0);
      assert.equal(
        await p.evaluate(() => scene.receive({text: 'christmas'})),
        false
      );
      await p.evaluate(() => {
        testClock = 120000;
        scene.receive({text: 'christmas'});
      });
      await scene(p);
      await p.evaluate(() => {
        testClock = 240001;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await p.locator('#christmas-scene').waitFor({state: 'hidden'});
      assert.deepEqual(await p.evaluate(() => sceneClosed), [
        'exit',
        'timeout',
      ]);
      assert.equal(await p.locator('#christmas-scene iframe').count(), 0);
      await p.evaluate(() => scene.dispose());
    },
    {mobile: true}
  );
  await f.run(
    'christmas-chat-pauses-offline-and-returns-to-driving',
    async (p) => {
      await ready(p);
      await p.click('#open-training');
      await p.click('#play-button');
      await p.waitForFunction(() => boostCircuit.getState().active, null, {
        timeout: 120000,
      });
      await send(p, 'merry christmas');
      assert.equal(await p.locator('#christmas-scene').isVisible(), false);
      await send(p);
      await scene(p);
      const elapsed = await p.evaluate(() => boostCircuit.getState().elapsed);
      await p.waitForTimeout(1200);
      assert.equal(
        await p.evaluate(() => boostCircuit.getState().elapsed),
        elapsed
      );
      await p.click('.christmas-exit');
      await p.locator('#christmas-scene').waitFor({state: 'hidden'});
      await p.keyboard.down('KeyW');
      await p.waitForFunction(() => boostCircuit.getState().speed > 5);
      await p.keyboard.up('KeyW');
      assert.equal(
        await p.evaluate(() => boostCircuit.getState().paused),
        false
      );
    },
    {init}
  );
  await f.run(
    'christmas-two-client-chat-broadcast-and-independent-exit',
    async (p) => {
      const guest = await f.browser.newContext({
        viewport: {width: 844, height: 650},
      });
      await guest.addInitScript(init);
      const q = await guest.newPage(),
        errors = [];
      q.on('pageerror', (e) => errors.push(e.message));
      q.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      async function party(page) {
        await ready(page);
        await page.click('#open-multiplayer');
        await page.click('#open-custom-lobby');
        await page.selectOption('#party-connection', 'server');
        await page.fill('#party-server-url', f.base);
        await page.locator('#party-server-url').dispatchEvent('change');
      }
      try {
        await party(p);
        await p.selectOption('#party-arena', 'coast');
        await p.click('#party-create');
        await p.waitForFunction(
          () => document.getElementById('party-code').value.length > 5
        );
        const code = await p.inputValue('#party-code');
        await party(q);
        await q.fill('#party-invite-input', code);
        await q.locator('#party-join-form button[type=submit]').click();
        await p.waitForFunction(
          () => boostCircuit.getLobby().members.length === 2
        );
        await q.waitForFunction(
          () => boostCircuit.getLobby().members.length === 2
        );
        await p.selectOption('#party-team', '0');
        await q.selectOption('#party-team', '1');
        await p.click('#party-ready');
        await q.click('#party-ready');
        await p.waitForFunction(
          () => !document.getElementById('party-start').disabled,
          null,
          {timeout: 90000}
        );
        await p.click('#party-start');
        await Promise.all(
          [p, q].map((page) =>
            page.waitForFunction(() => boostCircuit.getState().active, null, {
              timeout: 120000,
            })
          )
        );
        await send(q);
        await Promise.all([scene(p), scene(q)]);
        const elapsed = await p.evaluate(() => boostCircuit.getState().elapsed);
        await q.click('.christmas-exit');
        assert.equal(await p.locator('#christmas-scene').isVisible(), true);
        await q.keyboard.down('KeyW');
        await q.waitForFunction(() => boostCircuit.getState().speed > 5);
        await q.keyboard.up('KeyW');
        assert.ok(
          await p.evaluate((t) => boostCircuit.getState().elapsed > t, elapsed)
        );
        assert.equal(
          await p.evaluate(() => boostCircuit.getState().paused),
          false
        );
        assert.equal(
          await q.evaluate(() => boostCircuit.getState().network.role),
          'guest'
        );
        await p.click('.christmas-exit');
        assert.equal(await p.locator('#christmas-scene iframe').count(), 0);
        assert.deepEqual(errors, []);
      } finally {
        await guest.close();
      }
    },
    {init}
  );
} finally {
  await f.close();
}
