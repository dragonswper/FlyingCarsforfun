import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {browserFixture, selectSettingsCategory} from './support.mjs';
process.env.BROWSER_RESULTS ||= 'test-results/browser-cartoon';
const f = await browserFixture();
try {
  await f.run(
    'cartoon-real-game-four-eras-and-off-restores-graphics',
    async (p) => {
      await p.route('**/__cartoon-fixture', (r) =>
        r.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><style>body{margin:0;overflow:hidden}canvas{display:block;width:100vw;height:100vh}aside{position:fixed;top:16px;left:20px;color:white;font:20px sans-serif}</style><canvas></canvas><aside id="hud">BOOST CIRCUIT · 1960s</aside>',
        })
      );
      await p.goto(f.base + '/__cartoon-fixture');
      await p.evaluate(async () => {
        const [{GameView}, {Simulation}] = await Promise.all([
          import('/scene.js'),
          import('/physics.js'),
        ]);
        const view = new GameView(document.querySelector('canvas'));
        view.quality('high');
        view.setRendering({
          cartoon: '1960s',
          grass: 'low',
          resolutionScale: 80,
          motion: 'reduced',
        });
        await view.loadAssets(undefined, 'coast');
        const world = new Simulation({mode: 'free', arena: 'coast'});
        world.cars[0].p.set(0, 0.1701, -18);
        world.ball.p.set(1.8, 0.93, -10);
        view.sync(world, '#168add', 'fennec');
        view.cameraMode = false;
        await view.prepare();
        view.update(world, 0, false);
        window.fixture = {view, world};
      });
      const hashes = new Set();
      const initial = await p.evaluate(() => fixture.world.cars[0].p.toArray());
      for (const era of ['1960s', '1970s', '1980s', '1990s']) {
        await p.evaluate((era) => {
          const {view, world} = fixture;
          view.setRendering({...view.renderSettings, cartoon: era});
          view.update(world, 0, false);
          document.querySelector('#hud').textContent = 'BOOST CIRCUIT · ' + era;
        }, era);
        const info = await p.evaluate(() => fixture.view.diagnostics());
        assert.equal(info.rendering.cartoon.preset, era);
        assert.equal(info.rendering.cartoon.active, true);
        assert.equal(info.rendering.cartoon.buffers, 1);
        assert.ok(info.rendering.cartoon.materials > 10);
        assert.equal(info.rendering.reflectionProbe, 'off');
        assert.equal(info.rendering.grassInstances, 0);
        assert.ok(
          info.drawCalls > 10,
          'include world calls, not just the fullscreen pass'
        );
        // Crop out the DOM label; compare the actual rendered world.
        const rendered = await p.screenshot({
          path: f.out + '/' + era + '.png',
          clip: {x: 0, y: 60, width: 1000, height: 590},
          timeout: 60000,
        });
        hashes.add(createHash('sha256').update(rendered).digest('hex'));
      }
      assert.equal(hashes.size, 4);
      await p.evaluate(async () => {
        const {view, world} = fixture;
        view.setRendering({...view.renderSettings, cartoon: 'off'});
        await view.environmentLighting.prepare();
        view.applyGraphics();
        view.update(world, 0, false);
      });
      const off = await p.evaluate(() => fixture.view.diagnostics());
      assert.equal(off.rendering.cartoon.active, false);
      assert.equal(off.rendering.cartoon.materials, 0);
      assert.equal(off.rendering.cartoon.buffers, 0);
      assert.equal(off.rendering.reflectionProbe, 'original-blender');
      assert.equal(off.rendering.grassInstances, 12000);
      assert.deepEqual(
        await p.evaluate(() => fixture.world.cars[0].p.toArray()),
        initial
      );
      // Night scenery and Hoops use additional material/animation hooks.
      await p.evaluate(async () => {
        const {view, world} = fixture;
        view.setRendering({...view.renderSettings, cartoon: '1990s'});
        await view.ensureArena('city');
        await view.ensureMode('hoops');
        world.options.arena = 'city';
        world.options.mode = 'hoops';
        view.sync(world, '#168add', 'fennec');
        await view.prepare();
        view.update(world, 0, false);
      });
      assert.equal(await p.evaluate(() => fixture.view.sports.mode), 'hoops');
      await p.screenshot({
        path: f.out + '/cartoon-night-hoops.png',
        timeout: 60000,
      });
      // Repeated switching and resize must keep a single bounded buffer.
      await p.setViewportSize({width: 844, height: 390});
      await p.evaluate(() => {
        const {view, world} = fixture;
        view.setRendering({
          ...view.renderSettings,
          cartoon: '1980s',
          cartoonQuality: 'light',
        });
        view.resize();
        view.update(world, 0, false);
      });
      assert.equal(
        await p.evaluate(() => fixture.view.cartoon.target.depthTexture),
        null
      );
      assert.equal(
        await p.evaluate(
          () => fixture.view.diagnostics().rendering.cartoon.buffers
        ),
        1
      );
      await p.evaluate(() => fixture.view.dispose());
      assert.equal(await p.evaluate(() => fixture.view.cartoon.target), null);
    }
  );

  await f.run(
    'cartoon-mobile-settings-save-reload-and-off',
    async (p) => {
      const ready = async () => {
        await p.goto(f.base + '/');
        await p.waitForFunction(() => window.boostCircuit, null, {
          timeout: 120000,
        });
        await p.click('#settings-button');
        await selectSettingsCategory(p, 'display');
      };
      await ready();
      assert.equal(await p.inputValue('#render-cartoon'), 'off');
      await p.selectOption('#render-cartoon', '1970s');
      await p.locator('#rendering-cartoonStrength').evaluate((el) => {
        el.value = '75';
        el.dispatchEvent(new Event('input', {bubbles: true}));
        el.dispatchEvent(new Event('change', {bubbles: true}));
      });
      await p.waitForFunction(
        () => boostCircuit.getPerformance().rendering.cartoon.active
      );
      assert.equal(
        await p.evaluate(
          () => boostCircuit.getPerformance().rendering.cartoon.detail
        ),
        'light'
      );
      for (const size of [
        {width: 390, height: 844},
        {width: 844, height: 390},
      ]) {
        await p.setViewportSize(size);
        await p.locator('#render-cartoon').scrollIntoViewIfNeeded();
        assert.ok(
          await p
            .locator('#settings-dialog')
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 2)
        );
        assert.ok(
          await p.locator('#render-cartoon').evaluate((el) => {
            const r = el.getBoundingClientRect();
            return r.left >= 0 && r.right <= innerWidth && r.height >= 40;
          })
        );
      }
      await ready();
      assert.equal(await p.inputValue('#render-cartoon'), '1970s');
      assert.equal(await p.inputValue('#rendering-cartoonStrength'), '75');
      await p.selectOption('#render-cartoon', 'off');
      await p.waitForFunction(
        () => !boostCircuit.getPerformance().rendering.cartoon.active
      );
      assert.equal(
        await p.evaluate(
          () => boostCircuit.getPerformance().rendering.cartoon.buffers
        ),
        0
      );
    },
    {
      mobile: true,
      init: () =>
        !localStorage.getItem('boost-circuit.v1') &&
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
        ),
    }
  );

  await f.run('cartoon-shader-produces-real-light-bands', async (p) => {
    await p.route('**/__cel-bands', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><canvas width="128" height="128"></canvas>',
      })
    );
    await p.goto(f.base + '/__cel-bands');
    const bands = await p.evaluate(async () => {
      const [T, {CelMaterials}, {CARTOON_PRESETS}] = await Promise.all([
        import('/vendor/three.module.js'),
        import('/graphics/cel-materials.js'),
        import('/graphics/cartoon-presets.js'),
      ]);
      const renderer = new T.WebGLRenderer({
        canvas: document.querySelector('canvas'),
        antialias: false,
        preserveDrawingBuffer: true,
      });
      renderer.setSize(128, 128, false);
      const scene = new T.Scene(),
        camera = new T.PerspectiveCamera(45, 1, 0.1, 10);
      camera.position.set(0, 0, 3);
      camera.lookAt(0, 0, 0);
      const sun = new T.DirectionalLight(0xffffff, 2);
      sun.position.set(1, 1, 1);
      scene.add(sun);
      const material = new T.MeshStandardMaterial({
        color: '#aad1bc',
        roughness: 0.8,
      });
      const sphere = new T.Mesh(new T.SphereGeometry(1, 48, 32), material);
      scene.add(sphere);
      const cel = new CelMaterials(),
        gl = renderer.getContext(),
        bytes = new Uint8Array(128 * 128 * 4);
      const count = () => {
        renderer.render(scene, camera);
        gl.readPixels(0, 0, 128, 128, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        const colors = new Set();
        for (let i = 0; i < bytes.length; i += 4)
          if (bytes[i] + bytes[i + 1] + bytes[i + 2] > 0)
            colors.add(bytes[i] + ',' + bytes[i + 1] + ',' + bytes[i + 2]);
        return colors.size;
      };
      cel.configure(CARTOON_PRESETS['1960s'], 100);
      cel.attach(scene);
      cel.light(camera, sun);
      const three = count();
      cel.configure(CARTOON_PRESETS['1980s'], 100);
      const four = count();
      cel.suspend();
      const regular = count();
      sphere.geometry.dispose();
      material.dispose();
      cel.dispose();
      renderer.dispose();
      return {three, four, regular};
    });
    assert.equal(bands.three, 3);
    assert.equal(bands.four, 4);
    assert.ok(
      bands.regular > 64,
      'normal lighting should return to a smooth gradient'
    );
  });
} finally {
  await f.close();
}
