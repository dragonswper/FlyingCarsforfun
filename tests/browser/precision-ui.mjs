import assert from 'node:assert/strict';
import {browserFixture} from './support.mjs';
process.env.BROWSER_RESULTS ||= 'test-results/browser-precision-ui';
const f = await browserFixture();
try {
  await f.run('precision-camera-controls-and-hitbox', async (p) => {
    await p.route('**/__precision-ui-fixture', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head><meta name=viewport content="width=device-width,initial-scale=1"></head><body></body></html>',
      })
    );
    await p.goto(f.base + '/__precision-ui-fixture');
    await p.evaluate(async () => {
      const [
        {mountPrecisionUI},
        {normalizeCamera, normalizeControls, normalizeBindings},
        {gamepadPreferences},
        {touchPreferences},
        {Scene},
      ] = await Promise.all([
        import('/precision-ui/index.js'),
        import('/preferences.js'),
        import('/gamepad-preferences.js'),
        import('/touch-controls.js'),
        import('/vendor/three.module.js'),
      ]);
      document.body.replaceChildren();
      document.body.style.cssText =
        'margin:0;padding:10px;box-sizing:border-box;overflow:auto;background:#071522';
      const stylesheet = document.createElement('link');
      stylesheet.rel = 'stylesheet';
      stylesheet.href = '/precision-ui/style.css';
      document.head.append(stylesheet);
      for (const id of [
        'camera-fixture',
        'controls-fixture',
        'garage-fixture',
      ]) {
        const section = document.createElement('section');
        section.id = id;
        section.style.cssText = 'max-width:650px;margin:0 auto;min-width:0';
        document.body.append(section);
      }
      const settings = {
        camera: normalizeCamera(),
        controls: normalizeControls(),
        bindings: normalizeBindings(),
        gamepad: gamepadPreferences(),
        touch: touchPreferences({sensitivity: 1.3}),
        hitboxFamily: 'octane',
      };
      const state = {settings, storageWrites: 0, applied: [], block: false};
      const ui = mountPrecisionUI({
        cameraContainer: document.querySelector('#camera-fixture'),
        controlsContainer: document.querySelector('#controls-fixture'),
        garageContainer: document.querySelector('#garage-fixture'),
        settings,
        scene: new Scene(),
        save: () => {
          state.storageWrites++;
          return true;
        },
        applyCamera: (value) => state.applied.push(['camera', value]),
        applyControls: (value) => state.applied.push(['controls', value]),
        applyHitbox: (value) => {
          if (state.block) return false;
          state.applied.push(['hitbox', value]);
        },
      });
      state.ui = ui;
      window.precisionFixture = state;
      const draw = () => {
        ui.draw();
        requestAnimationFrame(draw);
      };
      draw();
    });
    await p.locator('#precision-camera-preset').selectOption('close');
    assert.equal(
      await p.evaluate(() => precisionFixture.settings.camera.distance),
      270
    );
    await p.waitForFunction(
      () => precisionFixture.ui.cameraView.renderer?.info.render.calls > 0
    );
    await p.click('#precision-camera-apply');
    await p.waitForFunction(
      () => precisionFixture.settings.camera.distance === 240
    );
    await p.fill('#precision-camera-name', 'Training close');
    await p.click('#precision-camera-save');
    await p.locator('#precision-camera .precision-transfer summary').click();
    await p.click('#precision-camera-export');
    const camera = JSON.parse(await p.inputValue('#precision-camera-code'));
    assert.equal(camera.camera.distance, 240);
    assert.equal(camera.name, 'Training close');
    await p.fill('#precision-camera-code', '{"format":"wrong"}');
    await p.click('#precision-camera-import');
    await p.waitForFunction(() =>
      document
        .querySelector('#precision-camera-status')
        .textContent.includes('not a supported')
    );
    await p.click('#precision-camera-load');
    assert.equal(
      await p.evaluate(() => precisionFixture.ui.cameraView.settings.distance),
      240
    );
    await p.selectOption('#precision-control-device', 'mobile');
    await p.fill('#precision-control-name', 'Thumb profile');
    await p.click('#precision-control-save');
    await p.evaluate(() => {
      precisionFixture.settings.touch.sensitivity = 1.8;
    });
    await p.click('#precision-control-apply');
    await p.waitForFunction(
      () => precisionFixture.settings.touch.sensitivity === 1.3
    );
    await p.locator('#precision-controls .precision-transfer summary').click();
    await p.click('#precision-control-export');
    const control = JSON.parse(await p.inputValue('#precision-control-code'));
    assert.deepEqual(Object.keys(control.profile), ['touch']);
    assert.equal(control.device, 'mobile');
    await p.selectOption('#precision-hitbox-family', 'merc');
    assert.equal(
      await p.evaluate(() => precisionFixture.settings.hitboxFamily),
      'octane'
    );
    await p.click('[data-hitbox-angle=front]');
    assert.equal(
      await p.getAttribute('[data-hitbox-angle=front]', 'aria-pressed'),
      'true'
    );
    await p.click('#precision-hitbox-apply');
    await p.waitForFunction(
      () => precisionFixture.settings.hitboxFamily === 'merc'
    );
    await p.evaluate(() => {
      precisionFixture.block = true;
    });
    await p.selectOption('#precision-hitbox-family', 'breakout');
    await p.click('#precision-hitbox-apply');
    await p.waitForFunction(() =>
      document
        .querySelector('#precision-hitbox-status')
        .textContent.includes('Leave the current match')
    );
    assert.equal(
      await p.evaluate(() => precisionFixture.settings.hitboxFamily),
      'merc'
    );
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [844, 390],
    ]) {
      await p.setViewportSize({width, height});
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      );
      for (const selector of [
        '#precision-camera-apply',
        '#precision-control-save',
        '#precision-hitbox-apply',
      ]) {
        const box = await p.locator(selector).boundingBox();
        assert.ok(
          box &&
            box.x >= 0 &&
            box.x + box.width <= width + 1 &&
            box.height >= 44,
          selector
        );
      }
    }
    await p.locator('#precision-hitbox-family').scrollIntoViewIfNeeded();
    await p.screenshot({path: f.out + '/precision-hitbox-mobile.png'});
  });
} finally {
  await f.close();
}
