import assert from 'node:assert/strict';
import {browserFixture, selectSettingsCategory} from './support.mjs';
process.env.BROWSER_RESULTS ||= 'test-results/browser-graphics';
const f = await browserFixture();
const prefs = () =>
  localStorage.setItem(
    'boost-circuit.v1',
    JSON.stringify({
      username: 'Graphics QA',
      body: 'striker',
      arena: 'coast',
      quality: 'balanced',
      musicEnabled: false,
      sound: false,
      vehicleRevision: 2,
      performanceRevision: 1,
      rendering: {frameLimit: 30},
    })
  );
const ready = async (p) => {
  await p.goto(f.base + '/');
  await p.waitForFunction(() => window.boostCircuit, null, {timeout: 120000});
};
try {
  await f.run(
    'graphics-real-hdr-day-night-and-soft-shadow-shaders',
    async (p) => {
      let downloads = 0;
      p.on('request', (r) => {
        if (r.url().endsWith('stadium-reflections.hdr')) downloads++;
      });
      await p.route('**/__graphics-fixture', (r) =>
        r.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html><style>body{margin:0;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas></html>',
        })
      );
      await p.goto(f.base + '/__graphics-fixture');
      await p.evaluate(async () => {
        const [{GameView}, {Simulation}] = await Promise.all([
          import('/scene.js'),
          import('/physics.js'),
        ]);
        const view = new GameView(document.querySelector('canvas'));
        view.quality('high');
        view.setRendering({
          grass: 'low',
          resolutionScale: 80,
          exposure: 1.1,
          motion: 'reduced',
        });
        await view.loadAssets(undefined, 'coast');
        const world = new Simulation({mode: 'free', arena: 'coast'});
        world.cars[0].p.set(0, 0.1701, -18);
        world.ball.p.set(1.8, 0.93, -10);
        view.sync(world, '#168add', 'fennec');
        view.cameraMode = false;
        await view.prepare();
        for (let i = 0; i < 2; i++) view.update(world, 1 / 60, false);
        window.graphicsFixture = {view, world};
      });
      const before = await p.evaluate(() => ({
        position: graphicsFixture.world.cars[0].p.toArray(),
        performance: graphicsFixture.view.diagnostics(),
        probe: graphicsFixture.view.scene.environment.uuid,
      }));
      assert.equal(
        before.performance.rendering.reflectionProbe,
        'original-blender'
      );
      assert.equal(before.performance.rendering.shadowSize, 2048);
      assert.ok(before.performance.drawCalls < 90);
      assert.ok(before.performance.triangles < 350000);
      assert.equal(downloads, 1);
      await p.screenshot({path: f.out + '/sunset-coast.png', timeout: 60000});
      await p.evaluate(async () => {
        const {view, world} = graphicsFixture;
        await view.ensureArena('city');
        world.options.arena = 'city';
        view.sync(world, '#168add', 'fennec');
        view.cameraMode = false;
        await view.prepare();
        view.update(world, 1 / 60, false);
      });
      assert.deepEqual(
        await p.evaluate(() => graphicsFixture.world.cars[0].p.toArray()),
        before.position
      );
      assert.equal(
        await p.evaluate(() => graphicsFixture.view.scene.environment.uuid),
        before.probe
      );
      assert.equal(downloads, 1);
      assert.equal(
        await p.evaluate(
          () => graphicsFixture.view.environmentLighting.cache.size
        ),
        0
      );
      await p.screenshot({path: f.out + '/neon-city.png', timeout: 60000});
      await p.evaluate(() => {
        graphicsFixture.view.dispose();
        document.querySelector('canvas').remove();
      });
    }
  );
  await f.run(
    'graphics-production-options-local-driving-and-lighting-overrides',
    async (p) => {
      await ready(p);
      assert.equal(await p.evaluate(() => boostCircuit.version), '1.37.0');
      await p.waitForFunction(
        () =>
          boostCircuit.getPerformance().rendering.reflectionProbe ===
          'original-blender'
      );
      await p.click('#settings-button');
      await selectSettingsCategory(p, 'display');
      await p.locator('#advanced-rendering > summary').click();
      await p.selectOption('#render-lighting', 'basic');
      await p.waitForFunction(
        () => !boostCircuit.getPerformance().rendering.enhanced
      );
      assert.equal(
        await p.evaluate(
          () => boostCircuit.getPerformance().rendering.reflectionProbe
        ),
        'off'
      );
      await p.selectOption('#render-lighting', 'enhanced');
      await p.waitForFunction(
        () =>
          boostCircuit.getPerformance().rendering.reflectionProbe ===
          'original-blender'
      );
      await p.selectOption('#render-shadows', 'off');
      await p.locator('#settings-dialog [data-close]').first().click();
      await p.click('#open-training');
      await p.click('[data-mode=free]');
      await p.click('#play-button');
      await p.waitForFunction(() => boostCircuit.getState().active);
      await p.keyboard.down('KeyW');
      await p.waitForFunction(() => boostCircuit.getState().speed > 5);
      await p.keyboard.up('KeyW');
      assert.equal(
        await p.evaluate(() => boostCircuit.getState().network),
        null
      );
    },
    {init: prefs}
  );
  await f.run(
    'graphics-mobile-default-keeps-expensive-options-off',
    async (p) => {
      let downloads = 0;
      p.on('request', (r) => {
        if (r.url().endsWith('stadium-reflections.hdr')) downloads++;
      });
      await ready(p);
      const graphics = await p.evaluate(
        () => boostCircuit.getPerformance().rendering
      );
      assert.equal(graphics.enhanced, false);
      assert.equal(graphics.shadowSize, 0);
      assert.equal(graphics.grassInstances, 0);
      assert.equal(graphics.edgeSmoothing, 'off');
      assert.equal(downloads, 0);
      await p.click('#settings-button');
      await selectSettingsCategory(p, 'display');
      for (const size of [
        {width: 390, height: 844},
        {width: 844, height: 390},
      ]) {
        await p.setViewportSize(size);
        assert.ok(
          await p.locator('#settings-dialog').evaluate((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.left >= 0 &&
              r.right <= innerWidth + 1 &&
              r.top >= 0 &&
              r.bottom <= innerHeight + 1 &&
              el.scrollWidth <= el.clientWidth + 2
            );
          })
        );
      }
    },
    {
      mobile: true,
      init: () => {
        localStorage.setItem(
          'boost-circuit.v1',
          JSON.stringify({
            body: 'striker',
            arena: 'coast',
            quality: 'mobile',
            musicEnabled: false,
            sound: false,
            vehicleRevision: 2,
            performanceRevision: 1,
            rendering: {frameLimit: 30},
          })
        );
      },
    }
  );
} finally {
  await f.close();
}
