"""Package the supplied self-contained film without allowing inline scripts.

The source is preserved unchanged under art/supplied. Only lifecycle integration,
audio unlocking and a 30 fps render cap are added to the served copy.
"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
source = (ROOT / "art/supplied/christmas-tree.html").read_text()
out = ROOT / "dist/easter-eggs/christmas"
out.mkdir(parents=True, exist_ok=True)
styles = re.findall(r"<style>(.*?)</style>", source, re.S)
scripts = re.findall(r"<script>(.*?)</script>", source, re.S)
assert len(styles) == len(scripts) == 1, "Expected the supplied standalone film"
js = scripts[0].strip()

def replace_once(old, new):
    global js
    assert js.count(old) == 1, f"Source changed: {old[:70]}"
    js = js.replace(old, new, 1)

replace_once("  if (dragMoved) return;", "  initAudio(); // A trusted tap can unlock sound after automatic visual playback.\n  if (dragMoved) return;")
replace_once("window.addEventListener('keydown', function (e) {\n  const k = e.key;", "window.addEventListener('keydown', function (e) {\n  initAudio();\n  const k = e.key;")
replace_once("    BUS = AC.createGain();", "    BUS = AC.createGain(); BUS.gain.value = sceneVolume;")
replace_once("function loop(nowMs) {\n  window.requestAnimationFrame(loop);", """// A sandboxed child has no access to the game's DOM, storage or session.
const CHANNEL = 'boost-circuit.christmas.v1';
const parentOrigin = new URL(location.href).origin;
let runId = '', sceneDisposed = false, animationRequest = 0;
let lastRenderAt = -Infinity, sceneVolume = 0;
function notify(type) {
  // Opaque child origin requires '*'; payloads contain only a presentation ID.
  parent.postMessage({channel: CHANNEL, type, id: runId}, '*');
}
function stopScene() {
  sceneDisposed = true;
  cancelAnimationFrame(animationRequest);
  if (AC) AC.close().catch(() => {});
}
window.addEventListener('message', event => {
  const message = event.data;
  if (event.source !== parent || event.origin !== parentOrigin ||
      message?.channel !== CHANNEL || typeof message.id !== 'string' ||
      message.id.length < 1 || message.id.length > 80) return;
  if (message.type === 'start' && !runId && !sceneDisposed) {
    runId = message.id;
    sceneVolume = typeof message.volume === 'number' && Number.isFinite(message.volume)
      ? Math.max(0, Math.min(1, message.volume)) : 0;
    if (BUS) BUS.gain.value = sceneVolume;
    startFilm();
  } else if (message.type === 'stop' && message.id === runId) stopScene();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && runId) {
    event.preventDefault(); notify('exit'); stopScene();
  }
});
window.addEventListener('pagehide', stopScene, {once: true});

function loop(nowMs) {
  if (sceneDisposed) return;
  animationRequest = window.requestAnimationFrame(loop);
  if (nowMs - lastRenderAt < 1000 / 30 - 0.5) return;
  lastRenderAt = nowMs;""")
replace_once("  renderFilm(t);\n}", """  renderFilm(t);
  if (runId && t >= FILM_END) { notify('finished'); stopScene(); }
}""")
replace_once("layout();\nwindow.requestAnimationFrame(loop);", """layout();
notify('ready');
animationRequest = window.requestAnimationFrame(loop);""")

(out / "film.js").write_text(js + "\n")
(out / "film.css").write_text(styles[0].strip() + "\n")
(out / "index.html").write_text('''<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Christmas tree</title>
<link rel="stylesheet" href="film.css">
<script src="film.js" defer></script>
</head><body><canvas id="c" aria-label="Animated Christmas tree"></canvas></body></html>
''')
