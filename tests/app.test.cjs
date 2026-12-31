// Browsertest. Vorher: Demo-Klaenge erzeugen und "php -S 127.0.0.1:8099 -t rsb.gemor.de" starten.
// Aufruf: node tests/app.test.cjs   (braucht Playwright mit Chromium)
// Die drei Teile sind unabhaengig und laufen parallel; einzeln: node tests/app.test.cjs musik
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const BASE = process.env.RSB_URL ?? 'http://127.0.0.1:8099/';
const OUT = `${__dirname}/out`;
fs.mkdirSync(OUT, { recursive: true });

async function run(part) {
  const browser = await chromium.launch({ args: ['--autoplay-policy=user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/Content Security/i.test(message.text())) errors.push(message.text()); });
  const step = async (name, check) => { await check(); console.log(`ok  [${part}] ${name}`); };
  const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
  const row = (title) => page.locator('main .row', { hasText: title });
  const go = async (area, category) => {
    await page.click(`[data-tab="${area}"]`);
    if (category) await row(category).click();
  };

  await page.goto(BASE);
  await page.evaluate(async () => {
    const { engine, settings } = await import(document.querySelector('script[type=module]').src);
    Object.assign(window, { engine, settings });
    // Pegel in dB am Ausgang eines Bereichs, ueber 200 ms
    window.level = async (bus) => {
      const node = engine.ctx.createAnalyser();
      node.fftSize = 8192;
      (bus === 'out' ? engine.limiter : engine.buses[bus]).connect(node);
      await new Promise((done) => setTimeout(done, 250));
      const data = new Float32Array(8192);
      node.getFloatTimeDomainData(data);
      node.disconnect();
      return Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length);
    };
  });
  const level = (bus) => page.evaluate((name) => window.level(name), bus);
  const setting = (values) => page.evaluate((v) => Object.assign(window.settings, v), values);

  if (part === 'musik') {
    await step('Kategorien erscheinen, Titel erst nach Auswahl', async () => {
      await row('Dark').waitFor();
      assert.equal(await row('Verlies').count(), 0);
      await shot('1-kategorien');
      await row('Happy').click();
      assert.deepEqual(await page.locator('main .row strong').allTextContents(), ['Dorffest', 'Gute Reise']);
    });

    await step('Musik startet, Umlaut und # im Dateinamen funktionieren', async () => {
      await row('Dorffest').click();
      await page.waitForFunction(() => window.engine.audibleMusic.size === 1);
      await go('atmosphere', 'Dark');
      await setting({ fadeSeconds: 2 });
      await page.waitForTimeout(4200); // erste Blende (4 s) auslaufen lassen
      assert.ok(await level('atmosphere') > 0.01);
    });

    await step('Ueberblenden: beide Titel gleichzeitig hoerbar, kein Loch', async () => {
      await page.evaluate(() => { window.old = window.engine.music; });
      await row('Düsterer Wald').click();
      await page.waitForFunction(() => window.old.stopping);
      await page.waitForTimeout(1000);
      const [oldGain, newGain] = await page.evaluate(() => [window.old.main.node.gain.value, window.engine.music.main.node.gain.value]);
      assert.ok(oldGain > 0.2 && newGain > 0.2, `${oldGain} / ${newGain}`);
      assert.ok(await level('atmosphere') > 0.01);
      await page.waitForFunction(() => window.old.dead);
    });

    await step('Sofort wechseln: alter Titel ist gleich weg', async () => {
      await page.click('text=Sofort wechseln');
      await page.evaluate(() => { window.old = window.engine.music; });
      await row('Verlies').click();
      await page.waitForFunction(() => window.old.stopping);
      await page.waitForTimeout(60);
      const [oldGain, newGain] = await page.evaluate(() => [window.old.main.node.gain.value, window.engine.music.main.node.gain.value]);
      assert.ok(oldGain < 0.01 && newGain > 0.99, `${oldGain} / ${newGain}`);
    });

    await step('Schnelles Umschalten hinterlaesst nur einen Titel', async () => {
      await page.click('text=Überblenden');
      await row('Düsterer Wald').click();
      await row('Verlies').click(); // laeuft evtl. noch als aktueller oder neuer Titel
      await row('Düsterer Wald').click();
      await page.waitForTimeout(2600);
      assert.equal(await page.evaluate(() => window.engine.audibleMusic.size), 1);
      assert.equal(await page.evaluate(() => window.engine.music.file.title), 'Düsterer Wald #2');
    });
  }

  if (part === 'mischung') {
    await go('atmosphere', 'Dark');
    await row('Verlies').click();
    await page.waitForFunction(() => window.engine.audibleMusic.size === 1);
    await step('Mehrere Ambient-Klaenge laufen zur Musik und wiederholen lueckenlos', async () => {
      await go('ambient', 'Natur');
      await row('Regen').click();
      await row('Wind').click();
      await page.waitForTimeout(1500);
      assert.equal(await page.evaluate(() => window.engine.ambient.size), 2);
      assert.ok(await level('atmosphere') > 0.01);
      let quietest = 1;
      for (let i = 0; i < 40; i += 1) quietest = Math.min(quietest, await level('ambient')); // > 10 s, Dateien sind 9 s lang
      assert.ok(quietest > 0.02, `leisester Moment ${quietest}`);
      assert.equal(await page.evaluate(() => [...window.engine.ambient.values()].some((d) => d.active === 1)), true);
      await shot('2-ambient');
    });

    await step('Sounds ueberlagern sich', async () => {
      await go('sounds', 'Kampf');
      await row('Explosion').click();
      await row('Explosion').click();
      await row('Schwerthieb').click();
      await page.waitForFunction(() => window.engine.shots.size === 3);
      await shot('3-sounds');
      await page.waitForFunction(() => window.engine.shots.size === 0);
    });

    await step('Grosse Sounds werden gestreamt', async () => {
      await page.evaluate(() => {
        const file = [...window.engine.buffers.keys()].find((url) => url.includes('Explosion'));
        window.engine.playSound({ title: 'Gross', url: file, size: 5e6 });
      });
      await page.waitForTimeout(500);
      assert.ok(await level('sounds') > 0.001);
      await page.waitForFunction(() => window.engine.shots.size === 0);
    });

    await step('Defekte Datei meldet sich, der Rest laeuft weiter', async () => {
      await row('Defekt').click();
      await page.locator('.toast.show', { hasText: 'Defekt' }).waitFor();
      assert.equal(await page.evaluate(() => window.engine.running().length), 3);
    });

    await step('Regler wirken getrennt und bleiben gespeichert', async () => {
      await go('settings');
      const slide = (label, value) => page.getByLabel(label, { exact: true }).evaluate((el, v) => {
        el.value = v;
        el.dispatchEvent(new Event('input'));
        el.dispatchEvent(new Event('change'));
      }, value);
      await slide('Ambient', 0);
      await page.waitForTimeout(300);
      assert.ok(await level('ambient') < 0.001);
      assert.ok(await level('atmosphere') > 0.01);
      await slide('Ambient', 0.6);
      await slide('Regen', 0.4);
      await page.waitForTimeout(5000); // Meldung ausblenden lassen
      await page.screenshot({ path: `${OUT}/4-einstellungen.png` });
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('rsb-settings')));
      assert.equal(saved.volumes.ambient, 0.6);
      assert.deepEqual(Object.values(saved.layers), [0.4]);
    });

    await step('Alles aus: Stille', async () => {
      await page.click('[data-stop-all]');
      await page.waitForTimeout(500);
      assert.equal(await level('out'), 0);
      assert.equal(await page.locator('[data-player]').isVisible(), false);
    });
  }

  if (part === 'oberflaeche') {
    await step('Titelende: naechster Titel der Kategorie', async () => {
      await setting({ afterTrack: 'next' });
      await go('atmosphere', 'Happy');
      await row('Dorffest').click();
      await page.waitForFunction(() => window.engine.music?.file.title === 'Gute Reise', null, { timeout: 30000 });
      await page.locator('main .row.on', { hasText: 'Gute Reise' }).waitFor();
    });

    await page.click('[data-stop-all]');
    await step('Kein seitliches Scrollen, Tablet-Ansicht', async () => {
      for (const [name, width, height] of [['klein', 320, 568], ['5-tablet', 1180, 820]]) {
        await page.setViewportSize({ width, height });
        for (const area of ['atmosphere', 'ambient', 'sounds', 'settings']) {
          await go(area);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${area} ${width}`);
        }
        await go('atmosphere', 'Dark');
        await row('Verlies').click();
        await page.waitForFunction(() => window.engine.audibleMusic.size === 1);
        await shot(name);
        await page.click('[data-stop-all]');
      }
    });

    await step('Oberflaeche startet auch ohne Netz', async () => {
      await go('atmosphere');
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await row('Dark').waitFor();
      await context.setOffline(true);
      await page.reload();
      await row('Dark').waitFor();
    });
  }

  assert.deepEqual(errors, []);
  await browser.close();
}

const parts = process.argv[2] ? [process.argv[2]] : ['musik', 'mischung', 'oberflaeche'];
Promise.all(parts.map(run))
  .then(() => console.log('Alle Tests bestanden.'))
  .catch((error) => { console.error(error); process.exit(1); });
