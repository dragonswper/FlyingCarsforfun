import assert from 'node:assert/strict';
import {browserFixture, selectSettingsCategory} from './support.mjs';
process.env.BROWSER_RESULTS ||= 'test-results/browser-settings';
const f = await browserFixture();
const ready = async (p) => {
  await p.goto(f.base + '/');
  await p.waitForFunction(() => window.boostCircuit, null, {timeout: 120000});
  await p.click('#settings-button');
};
const init = () => {
  if (!localStorage.getItem('boost-circuit.v1'))
    localStorage.setItem(
      'boost-circuit.v1',
      JSON.stringify({
        body: 'striker',
        arena: 'coast',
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
};
try {
  await f.run(
    'settings-desktop-search-presets-and-persistence',
    async (p) => {
      await ready(p);
      await selectSettingsCategory(p, 'display');
      assert.equal(
        await p.locator('#advanced-rendering').getAttribute('open'),
        null
      );
      await p.click('[data-graphics-preset=quality]');
      await p.waitForFunction(
        () =>
          boostCircuit.getPerformance().rendering.reflectionProbe ===
          'original-blender'
      );
      assert.equal(
        await p.evaluate(
          () => boostCircuit.getPerformance().rendering.shadowSize
        ),
        2048
      );
      await p.selectOption('#render-cartoon', '1980s');
      await p.locator('#rendering-cartoonStrength').evaluate((el) => {
        el.value = '70';
        el.dispatchEvent(new Event('input', {bubbles: true}));
        el.dispatchEvent(new Event('change', {bubbles: true}));
      });
      await p.click('[data-graphics-preset=performance]');
      const graphics = await p.evaluate(() => boostCircuit.getPerformance());
      assert.equal(graphics.rendering.grassInstances, 0);
      assert.equal(graphics.rendering.reflectionProbe, 'off');
      assert.equal(graphics.rendering.cartoon.preset, '1980s');
      assert.equal(graphics.rendering.cartoon.strength, 70);
      assert.equal(graphics.rendering.cartoon.detail, 'light');
      assert.equal(
        await p.getAttribute(
          '[data-graphics-preset=performance]',
          'aria-pressed'
        ),
        'true'
      );
      assert.match(await p.textContent('#video-perf-resolution'), /\d+ × \d+/);
      await p.fill('#settings-search', 'fov');
      await p.locator('#settings-search-results button').first().click();
      assert.equal(
        await p.evaluate(() => document.activeElement.id),
        'camera-fov'
      );
      assert.equal(
        await p.getAttribute('#tab-camera', 'aria-selected'),
        'true'
      );
      await p.fill('#settings-search', 'shadow');
      await p
        .locator('#settings-search-results button')
        .filter({hasText: 'Shadow Quality'})
        .click();
      assert.equal(
        await p.evaluate(() => document.activeElement.id),
        'render-shadows'
      );
      assert.equal(
        await p.locator('#advanced-rendering').getAttribute('open'),
        ''
      );
      await p.fill('#settings-search', 'zzzznever');
      assert.match(
        await p.textContent('#settings-search-count'),
        /No settings found/
      );
      await p.keyboard.press('Escape');
      assert.equal(await p.inputValue('#settings-search'), '');
      assert.ok(await p.locator('#settings-dialog').isVisible());
      await p.locator('#tab-camera').focus();
      await p.keyboard.press('ArrowDown');
      assert.equal(
        await p.evaluate(() => document.activeElement.id),
        'tab-controls'
      );
      await p.screenshot({
        path: f.out + '/desktop-controls.png',
        timeout: 60000,
      });
      await ready(p);
      await selectSettingsCategory(p, 'display');
      assert.equal(await p.inputValue('#render-cartoon'), '1980s');
      assert.equal(await p.inputValue('#rendering-cartoonStrength'), '70');
      assert.equal(
        await p.getAttribute(
          '[data-graphics-preset=performance]',
          'aria-pressed'
        ),
        'true'
      );
      await p.locator('#settings-dialog [data-close]').first().click();
      await p.click('#open-training');
      await p.click('[data-mode=free]');
      await p.click('#play-button');
      await p.waitForFunction(() => boostCircuit.getState().active);
      await p.keyboard.down('KeyW');
      await p.waitForFunction(
        () =>
          boostCircuit.getState().speed > 5 &&
          boostCircuit.getPerformance().framePacing.samples >= 3,
        null,
        {timeout: 60000}
      );
      await p.keyboard.up('KeyW');
      await p.keyboard.press('Escape');
      await p.click('#pause-settings-button');
      await selectSettingsCategory(p, 'display');
      await p.waitForFunction(() =>
        document.getElementById('video-perf-frame').textContent.includes('ms')
      );
      assert.match(
        await p.textContent('#video-performance-note'),
        /Recent gameplay/
      );
      // Block storage after startup; settings must report the applied-but-unsaved state honestly.
      await p.evaluate(() => {
        Storage.prototype.setItem = function () {
          throw new DOMException('Blocked', 'SecurityError');
        };
      });
      await p.click('[data-graphics-preset=balanced]');
      assert.match(await p.textContent('#settings-status'), /for this visit/);
      await p.screenshot({path: f.out + '/desktop-video.png', timeout: 60000});
    },
    {init}
  );

  await f.run(
    'settings-mobile-navigation-touch-targets-and-cartoon-auto',
    async (p) => {
      await ready(p);
      for (const size of [
        {width: 390, height: 844},
        {width: 844, height: 390},
      ]) {
        await p.setViewportSize(size);
        assert.ok(
          await p.locator('#settings-category').evaluate((el) => {
            const r = el.getBoundingClientRect();
            const target = document.elementFromPoint(
              r.left + r.width / 2,
              r.top + r.height / 2
            );
            return (
              r.top >= 0 &&
              r.bottom <= innerHeight &&
              (target === el || el.contains(target))
            );
          }),
          'the mobile category selector must be visible and tappable'
        );
        await selectSettingsCategory(p, 'display');
        await p.locator('#panel-display').evaluate((el) => (el.scrollTop = 0));
        assert.ok(
          await p.locator('#settings-dialog').evaluate((el) => {
            const r = el.getBoundingClientRect();
            return (
              r.left >= 0 &&
              r.top >= 0 &&
              r.right <= innerWidth + 1 &&
              r.bottom <= innerHeight + 1 &&
              el.scrollWidth <= el.clientWidth + 2
            );
          })
        );
        assert.ok(
          await p
            .locator('.settings-footer [data-close=settings-dialog]')
            .evaluate((el) => {
              const r = el.getBoundingClientRect();
              return r.bottom <= innerHeight && r.height >= 40;
            })
        );
        await p.screenshot({
          path: f.out + `/mobile-${size.width}.png`,
          timeout: 60000,
        });
      }
      await p.click('[data-graphics-preset=quality]');
      await p.selectOption('#render-cartoon', '1990s');
      assert.equal(
        await p.evaluate(
          () => boostCircuit.getPerformance().rendering.cartoon.detail
        ),
        'light'
      );
      await p.fill('#settings-search', 'render scale');
      await p.locator('#settings-search-results button').first().click();
      assert.equal(
        await p.evaluate(() => document.activeElement.id),
        'rendering-resolutionScale'
      );
      assert.equal(
        await p.locator('#advanced-rendering').getAttribute('open'),
        ''
      );
      assert.ok(
        await p.locator('#rendering-resolutionScale').evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth;
        })
      );
    },
    {mobile: true, init}
  );

  await f.run(
    'settings-renderer-keeps-buffer-and-shaders-for-uniform-tweaks',
    async (p) => {
      await p.route('**/__settings-fixture', (r) =>
        r.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><style>body{margin:0}canvas{width:100vw;height:100vh;display:block}</style><canvas></canvas>',
        })
      );
      await p.goto(f.base + '/__settings-fixture');
      await p.evaluate(async () => {
        const [{GameView}, {Simulation}] = await Promise.all([
          import('/scene.js'),
          import('/physics.js'),
        ]);
        const view = new GameView(document.querySelector('canvas'));
        view.quality('low');
        view.setRendering({
          cartoon: '1960s',
          cartoonQuality: 'light',
          grass: 'off',
          lighting: 'basic',
          shadows: 'off',
        });
        await view.loadAssets(undefined, 'coast');
        const world = new Simulation({mode: 'free', arena: 'coast'});
        view.sync(world, '#299bff', 'striker');
        await view.prepare();
        view.update(world, 0, false);
        const target = view.cartoon.target;
        const versions = [...view.cartoon.materials.records.keys()].map(
          (material) => ({
            material,
            version: material.version,
            hook: material.onBeforeCompile,
          })
        );
        let allocations = 0;
        const allocate = view.renderer.setDrawingBufferSize.bind(view.renderer);
        view.renderer.setDrawingBufferSize = (...args) => {
          allocations++;
          return allocate(...args);
        };
        for (const strength of [20, 40, 60, 80, 100]) {
          view.setRendering({
            ...view.renderSettings,
            cartoon: strength < 60 ? '1970s' : '1990s',
            cartoonStrength: strength,
            exposure: 1 + strength / 1000,
          });
          view.resize();
        }
        const retained = versions.every(
          ({material, version, hook}) =>
            material.version === version && material.onBeforeCompile === hook
        );
        view.update(world, 0, false);
        window.settingsFixture = {
          view,
          world,
          result: {
            allocations,
            retained,
            sameTarget: target === view.cartoon.target,
          },
        };
      });
      assert.deepEqual(await p.evaluate(() => settingsFixture.result), {
        allocations: 0,
        retained: true,
        sameTarget: true,
      });
      await p.setViewportSize({width: 844, height: 390});
      await p.evaluate(() => {
        settingsFixture.view.resize();
        settingsFixture.view.update(settingsFixture.world, 0, false);
      });
      const result = await p.evaluate(() => {
        const {view} = settingsFixture;
        const info = view.diagnostics();
        return {
          width: info.resolution.width,
          height: info.resolution.height,
          targetWidth: view.cartoon.target.width,
          targetHeight: view.cartoon.target.height,
          aspect: view.camera.aspect,
        };
      });
      assert.equal(result.width, result.targetWidth);
      assert.equal(result.height, result.targetHeight);
      assert.equal(result.aspect, 844 / 390);
      await p.evaluate(() => settingsFixture.view.dispose());
    }
  );
} finally {
  await f.close();
}
