// Browsertest. Vorher: Demo-Klaenge erzeugen und "php -S 127.0.0.1:8099 -t rsb.gemor.de" starten.
// Aufruf: node tests/app.test.cjs   (braucht Playwright mit Chromium)
// Die Teile sind unabhaengig und laufen parallel; einzeln: node tests/app.test.cjs musik
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { admin, client } = require('./helper.cjs');

const BASE = process.env.RSB_URL ?? 'http://127.0.0.1:8099/';
const OUT = `${__dirname}/out`;
fs.mkdirSync(OUT, { recursive: true });

async function run(part) {
  const browser = await chromium.launch({ args: ['--autoplay-policy=user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  // Jeder Teil hat ein eigenes Konto, damit sich die Favoriten nicht in die Quere kommen.
  const { action: asAdmin } = await admin();
  const role = part === 'verwaltung' ? 'admin' : 'user';
  const login = { name: `test-${part}`, password: 'geheim-geheim-1' };
  await asAdmin('user-create', { ...login, role });
  const { cookie } = await client(login);
  if (part !== 'verwaltung') await context.addCookies([{ name: 'rsb_session', value: cookie.split('=')[1], url: BASE }]);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (/Content Security/i.test(message.text())) errors.push(message.text()); });
  const step = async (name, check) => { await check(); console.log(`ok  [${part}] ${name}`); };
  const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
  const tap = (name) => page.locator('main').getByRole('button', { name, exact: true }).click();
  const row = (title) => page.locator('main .row', { hasText: title });
  const go = async (area, category) => {
    await page.click(`[data-tab="${area}"]:visible`);
    await page.locator(`main[data-area="${area}"]`).waitFor();
    await page.waitForFunction(() => document.querySelector('[data-back]').hidden);
    if (category) {
      await row(category).click();
      await page.waitForFunction((name) => document.querySelector('[data-title]').textContent === name, category);
    }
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
      await page.waitForFunction(() => window.engine.audible.atmosphere.size === 1);
      await go('atmosphere', 'Dark');
      await setting({ fadeSeconds: 2 });
      await page.waitForTimeout(4200); // erste Blende (4 s) auslaufen lassen
      assert.ok(await level('atmosphere') > 0.01);
    });

    await step('Ueberblenden: beide Titel gleichzeitig hoerbar, kein Loch', async () => {
      await page.evaluate(() => { window.old = window.engine.current.atmosphere; });
      await row('Düsterer Wald').click();
      await page.waitForFunction(() => window.old.stopping);
      await page.waitForTimeout(1000);
      const [oldGain, newGain] = await page.evaluate(() => [window.old.main.node.gain.value, window.engine.current.atmosphere.main.node.gain.value]);
      assert.ok(oldGain > 0.2 && newGain > 0.2, `${oldGain} / ${newGain}`);
      assert.ok(await level('atmosphere') > 0.01);
      await page.waitForFunction(() => window.old.dead);
    });

    await step('Sofort wechseln: alter Titel ist gleich weg', async () => {
      await tap('Sofort wechseln');
      await page.evaluate(() => { window.old = window.engine.current.atmosphere; });
      await row('Verlies').click();
      await page.waitForFunction(() => window.old.stopping);
      await page.waitForTimeout(60);
      const [oldGain, newGain] = await page.evaluate(() => [window.old.main.node.gain.value, window.engine.current.atmosphere.main.node.gain.value]);
      assert.ok(oldGain < 0.01 && newGain > 0.99, `${oldGain} / ${newGain}`);
    });

    await step('Schnelles Umschalten hinterlaesst nur einen Titel', async () => {
      await tap('Überblenden');
      await row('Düsterer Wald').click();
      await row('Verlies').click(); // laeuft evtl. noch als aktueller oder neuer Titel
      await row('Düsterer Wald').click();
      await page.waitForTimeout(2600);
      assert.equal(await page.evaluate(() => window.engine.audible.atmosphere.size), 1);
      assert.equal(await page.evaluate(() => window.engine.current.atmosphere.file.title), 'Düsterer Wald #2');
    });

    await step('Zweiter Tipp stoppt nur das Angetippte, alles andere laeuft weiter', async () => {
      const all = [['music', 'Mittelalter', 'Laute'], ['atmosphere', 'Dark', 'Verlies'], ['ambient', 'Natur', 'Regen'], ['ambient', 'Natur', 'Wind'], ['sounds', 'Kampf', 'Explosion']];
      const running = () => page.evaluate(() => window.engine.running().map(({ file }) => file.title));
      await page.click('[data-stop-all]');
      for (const [area, category, title] of all) {
        await go(area, category);
        if (title === 'Explosion') await page.getByLabel('Explosion in Schleife').click();
        await row(title).click();
      }
      await page.waitForFunction(() => window.engine.running().length === 5);
      let left = await running();
      for (const [area, category, title] of all) {
        await go(area, category);
        await row(title).click();
        await page.waitForTimeout(900);
        left = left.filter((name) => !name.includes(title));
        assert.deepEqual(await running(), left);
        for (const other of ['music', 'atmosphere', 'ambient', 'sounds']) {
          const expected = left.some((name) => all.some(([kind, , short]) => kind === other && name.includes(short)));
          assert.equal(await level(other) > 0.001, expected, `${other} nach Tipp auf ${title}`);
        }
      }
    });
  }

  if (part === 'mischung') {
    await go('atmosphere', 'Dark');
    await row('Verlies').click();
    await page.waitForFunction(() => window.engine.audible.atmosphere.size === 1);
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
      await row('Schwerthieb').click();
      await page.waitForFunction(() => window.engine.shots.size === 2);
      await shot('3-sounds');
      await page.waitForFunction(() => window.engine.shots.size === 0);
    });

    await step('Grosse Sounds werden gestreamt', async () => {
      await page.evaluate(() => {
        const file = [...window.engine.buffers.keys()].find((url) => url.includes('Explosion'));
        window.engine.playSound({ id: 'gross', title: 'Gross', url: file, size: 5e6 });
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

    await step('Regler im Kopf stellt nur den eigenen Bereich', async () => {
      await go('ambient', 'Natur');
      const slide = page.getByLabel('Lautstärke Ambient');
      const before = await level('atmosphere');
      await slide.fill('0');
      await page.waitForTimeout(300);
      assert.ok(await level('ambient') < 0.001 && await level('atmosphere') > before / 3);
      await go('sounds');
      assert.equal(await page.getByLabel('Lautstärke Sounds').inputValue(), '0.9');
      await go('ambient');
      assert.equal(await slide.inputValue(), '0');
      await slide.fill('0.7');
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
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((name) => name.startsWith('rsb-settings')))));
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

  if (part === 'schleifen') {
    const loop = (title) => page.getByLabel(`${title} in Schleife`);
    const playing = (n) => page.waitForFunction((count) => window.engine.running().length === count, n, { timeout: 12000 });

    await step('Mehrere Sounds in Schleife, zweiter Tipp stoppt nur diesen', async () => {
      await go('sounds', 'Kampf');
      assert.equal(await loop('Explosion').getAttribute('aria-pressed'), 'false');
      await loop('Explosion').click();
      await loop('Schwerthieb').click();
      await row('Explosion').click();
      await row('Schwerthieb').click();
      await page.waitForTimeout(3500); // laenger als beide Dateien
      assert.equal(await page.evaluate(() => window.engine.shots.size), 2);
      await shot('6-schleifen');
      await row('Explosion').click();
      await playing(1);
      assert.ok(await level('sounds') > 0.0001);
    });

    await step('Schleife im Lauf ausschalten: Sound endet von selbst', async () => {
      await loop('Schwerthieb').click();
      await playing(0);
    });

    await step('Schleife im Lauf einschalten: Sound wiederholt', async () => {
      await loop('Explosion').click(); // war noch an; 2 s lang, das laesst Zeit zum Umschalten
      await row('Explosion').click();
      await page.waitForFunction(() => window.engine.shots.size === 1);
      await loop('Explosion').click();
      await page.waitForTimeout(3500);
      assert.equal(await page.evaluate(() => window.engine.shots.size), 1);
      await row('Explosion').click();
      await playing(0);
    });

    await step('Zweiter Tipp blendet kurz aus und stoppt, in jedem Bereich', async () => {
      // Pegel vor dem Tipp, waehrend der Blende (0,8 s) und danach
      const fades = async (area, title) => {
        await page.waitForTimeout(1100);
        const before = await level(area);
        await row(title).click();
        const during = await level(area);
        await page.waitForTimeout(900);
        const after = await level(area);
        assert.ok(before > 0.005 && during > before * 0.2 && after < 0.0001, `${area}: ${before} / ${during} / ${after}`);
        await playing(0);
      };
      await setting({ mode: 'cut' }); // auch bei "Sofort wechseln" wird beim Stoppen ausgeblendet
      for (const [area, category, title] of [['music', 'Mittelalter', 'Laute'], ['atmosphere', 'Dark', 'Verlies'], ['ambient', 'Natur', 'Wind']]) {
        await go(area, category);
        await row(title).click();
        await playing(1);
        await fades(area, title);
      }
      await setting({ mode: 'fade' });
      await go('sounds', 'Kampf');
      assert.equal(await loop('Explosion').getAttribute('aria-pressed'), 'true');
      await loop('Explosion').click(); // einmalig, 2 s lang
      await row('Explosion').click();
      await playing(1);
      await page.waitForTimeout(300);
      const before = await level('sounds');
      await row('Explosion').click();
      const during = await level('sounds');
      await playing(0);
      await page.waitForTimeout(650);
      const after = await level('sounds'); // von selbst waere er erst nach 2 s zu Ende
      assert.ok(before > 0.005 && during > 0.001 && after < 0.0001, `sounds: ${before} / ${during} / ${after}`);
      await row('Explosion').click(); // dritter Tipp startet wieder
      await playing(1);
      await playing(0);
    });

    await step('Grosser Sound (gestreamt) wiederholt ebenfalls', async () => {
      await page.evaluate(() => {
        const url = [...window.engine.buffers.keys()].find((key) => key.includes('Schwerthieb'));
        window.settings.loops.gross = true;
        window.engine.playSound({ id: 'gross', title: 'Gross', url, size: 5e6 });
      });
      await page.waitForTimeout(3500);
      assert.equal(await page.evaluate(() => window.engine.shots.size), 1);
      await page.click('[data-stop-all]');
      await playing(0);
    });

    await step('Ambient ohne Schleife spielt ganz durch und endet ohne Fehlermeldung', async () => {
      await go('ambient', 'Natur');
      assert.equal(await loop('Regen').getAttribute('aria-pressed'), 'true');
      await loop('Regen').click();
      await row('Regen').click();
      await row('Wind').click();
      await page.waitForFunction(() => window.engine.ambient.size === 2);
      const began = Date.now();
      await playing(1); // Wind laeuft weiter
      assert.ok(Date.now() - began > 8300, `nach ${Date.now() - began} ms beendet`);
      assert.equal(await page.locator('.toast.show').count(), 0);
    });

    await step('Schleifen-Wahl bleibt nach Neuladen', async () => {
      await page.reload();
      await loop('Regen').waitFor();
      assert.equal(await loop('Regen').getAttribute('aria-pressed'), 'false');
      assert.equal(await loop('Wind').getAttribute('aria-pressed'), 'true');
    });
  }

  if (part === 'favoriten') {
    const star = (title) => page.getByLabel(`${title} zu Favoriten`);
    const sheet = page.locator('[data-sheet]');
    const titles = () => page.locator('main .row strong').allTextContents();
    const chip = (name) => page.locator('main .pick', { hasText: name });

    await step('Stern legt Dateien aus allen Bereichen in die Favoriten', async () => {
      await go('atmosphere', 'Dark');
      await star('Tiefes Verlies').click();
      await page.locator('.toast.show button', { hasText: 'Zuordnen' }).click();
      await sheet.getByLabel('Name der Kategorie').fill('Verlies');
      await sheet.getByRole('button', { name: 'Anlegen' }).click();
      await sheet.locator('.pick[aria-pressed="true"]', { hasText: 'Verlies' }).waitFor();
      await page.waitForTimeout(300);
      assert.equal(await sheet.evaluate((el) => el.scrollLeft + el.scrollWidth - el.clientWidth), 0);
      await shot('8-zuordnen');
      await sheet.getByRole('button', { name: 'Fertig' }).click();
      await page.locator('main .chips a', { hasText: 'Happy' }).click(); // direkt zur Nachbarkategorie
      await star('Dorffest').click();
      await go('ambient', 'Natur');
      await star('Wind').click();
      await star('Regen').click();
      await go('favorites');
      assert.deepEqual(await titles(), ['Dorffest', 'Tiefes Verlies', 'Regen', 'Wind']);
    });

    await step('Neue Favoriten landen in der gewaehlten Kategorie, Filter wirkt', async () => {
      await chip('Verlies').click();
      assert.deepEqual(await titles(), ['Tiefes Verlies']);
      await go('sounds', 'Kampf');
      await star('Explosion').click();
      await star('Schwerthieb').click();
      await go('favorites');
      assert.deepEqual(await titles(), ['Tiefes Verlies', 'Explosion', 'Schwerthieb']);
    });

    await step('Bereiche haben verschiedene Farben', async () => {
      await chip('Alle').click();
      const colors = await page.locator('main h2.area').evaluateAll((all) => all.map((el) => getComputedStyle(el).color));
      assert.equal(new Set(colors).size, 3);
    });

    await step('Aus den Favoriten mischen und einzeln stoppen', async () => {
      for (const title of ['Verlies', 'Regen', 'Wind', 'Explosion']) await row(title).click();
      await page.waitForFunction(() => window.engine.running().length === 4 && window.engine.audible.atmosphere.size === 1);
      await shot('7-favoriten');
      const bar = page.locator('[data-running].running');
      const visible = await bar.locator('.chip').evaluateAll((chips) => chips.every((c) => {
        const box = c.getBoundingClientRect(); const area = c.parentElement.getBoundingClientRect();
        return box.bottom <= area.bottom + 1 && box.right <= area.right + 1;
      }));
      assert.ok(visible, 'vier laufende Eintraege muessen ohne Schieben sichtbar sein');
      assert.equal(await page.locator('[data-tab="ambient"]').getAttribute('data-running'), '2');
      await page.getByLabel('Regen stoppen').click();
      await row('Wind').click();
      assert.equal(await page.evaluate(() => window.engine.ambient.size), 0);
      await page.click('[data-stop-all]');
    });

    await step('Entfernen, Kategorie umbenennen und loeschen, Rueckgaengig', async () => {
      await tap('Favoriten bearbeiten');
      await row('Dorffest').click();
      await sheet.getByText('Aus Favoriten entfernen').click();
      await row('Dorffest').waitFor({ state: 'detached' });
      await page.click('.toast.show button');
      await row('Dorffest').waitFor();
      await chip('Verlies').click();
      await tap('Kategorie Verlies bearbeiten');
      await sheet.getByLabel('Name der Kategorie').fill('Kerker');
      await sheet.getByRole('button', { name: 'Umbenennen' }).click();
      assert.equal((await titles()).length, 3);
      await tap('Kategorie Kerker bearbeiten');
      await sheet.getByText('Kategorie löschen').click();
      assert.equal(await chip('Kerker').count(), 0);
      assert.equal((await titles()).length, 6);
      await page.click('.toast.show button');
      await chip('Kerker').waitFor();
    });

    await step('Tablet quer: Bereiche nebeneinander, Laufendes rechts', async () => {
      await page.setViewportSize({ width: 1180, height: 820 });
      await chip('Alle').click();
      await tap('Fertig');
      for (const title of ['Verlies', 'Regen', 'Wind']) await row(title).click();
      await page.waitForFunction(() => window.engine.audible.atmosphere.size === 1);
      await page.waitForTimeout(300);
      await shot('9-favoriten-quer');
      const boxes = await page.locator('.board section').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().toJSON()));
      assert.equal(new Set(boxes.map((b) => b.top)).size, 1);
      const player = await page.locator('[data-player]').boundingBox();
      assert.ok(boxes.every((b) => b.right <= player.x));
      await page.setViewportSize({ width: 844, height: 390 });
      await shot('favoriten-handy-quer');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.click('[data-stop-all]');
    });

    await step('Favoriten folgen dem Konto auf ein anderes Geraet', async () => {
      await page.waitForTimeout(1200); // Abgleich ist leicht verzoegert
      const other = await browser.newContext();
      await other.addCookies([{ name: 'rsb_session', value: cookie.split('=')[1], url: BASE }]);
      const second = await other.newPage();
      await second.goto(BASE);
      await second.locator('main .pick', { hasText: 'Kerker' }).waitFor();
      assert.equal(await second.locator('main .row').count(), 6);
      await other.close();
    });

    await step('Nach Neustart oeffnet die App mit den Favoriten', async () => {
      await page.goto('about:blank');
      await page.goto(BASE);
      await row('Schwerthieb').waitFor();
      assert.equal(await page.locator('[data-title]').textContent(), 'Favoriten');
      await page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) => name.startsWith('rsb-settings'));
        const saved = JSON.parse(localStorage.getItem(key));
        saved.savedAt = Date.now();
        saved.favorites['audio/Sounds/Weg.mp3'] = [saved.scene];
        localStorage.setItem(key, JSON.stringify(saved));
      });
      await page.reload();
      await page.getByText('1 Favorit fehlt').waitFor();
    });
  }

  if (part === 'verwaltung') {
    const sheet = page.locator('[data-sheet]');
    const mp3 = `${process.env.RSB_PRIVATE}/audio/Sounds/Kampf/Schwerthieb.mp3`;

    await step('Anmelden: falsches Passwort wird erklaert, richtiges fuehrt hinein', async () => {
      await page.getByLabel('Name').fill(login.name);
      await page.getByLabel('Passwort').fill('falsch');
      assert.equal(await page.locator('.tabs').isVisible(), false);
      assert.match(await page.locator('.version').textContent(), /^v\d+\.\d+\.\d+$/);
      await shot('10-anmelden');
      await page.click('main button');
      await page.getByText('Name oder Passwort stimmt nicht').waitFor();
      await page.getByLabel('Passwort').fill(login.password);
      await page.click('main button');
      await page.locator('.tabs').waitFor();
    });

    await step('Mehrere Dateien mit Schlagworten in neue Kategorie hochladen', async () => {
      await go('sounds');
      await tap('Dateien hochladen');
      await sheet.getByLabel('Dateien (MP3').setInputFiles([
        { name: 'Türe knarrt.mp3', mimeType: 'audio/mpeg', buffer: fs.readFileSync(mp3) },
        { name: 'Glas.mp3', mimeType: 'audio/mpeg', buffer: Buffer.concat([fs.readFileSync(mp3), Buffer.alloc(3e6)]) }, // mehrere Teilstuecke
        { name: 'Falsch.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('kein Ton') },
      ]);
      await sheet.getByLabel('Kategorie (').fill('Haus & Hof');
      await sheet.getByLabel('Schlagworte (').fill('Taverne, holz');
      await sheet.getByRole('button', { name: 'Hochladen' }).click();
      await sheet.getByText('keine passende Audiodatei').waitFor();
      await page.waitForTimeout(500);
      await shot('11-hochladen');
      await sheet.getByRole('button', { name: 'Schließen' }).click();
      await row('Haus & Hof').click();
      await row('Türe knarrt').waitFor();
      assert.equal(await page.locator('main .row').count(), 2);
      assert.equal(await row('Glas').locator('small').textContent(), 'holz, taverne');
      await row('Türe knarrt').click();
      await page.waitForFunction(() => window.engine.shots.size === 1);
    });

    await step('Suche nach Schlagwort, Teilwort und Platzhalter', async () => {
      await page.click('.search');
      const found = () => page.locator('main .row strong').allTextContents();
      const input = page.getByLabel('Suchbegriff');
      await input.fill('tav');
      assert.deepEqual(await found(), ['Glas', 'Türe knarrt']);
      await shot('12-suche');
      await input.fill('T?re');
      assert.deepEqual(await found(), ['Türe knarrt']);
      await input.fill('taverne glas');
      assert.deepEqual(await found(), ['Glas']);
      await input.fill('(');
      assert.deepEqual(await found(), []);
      await input.fill('');
      await page.locator('main .chips .pick', { hasText: 'holz' }).click();
      assert.equal((await found()).length, 2);
    });

    await step('Schlagworte aendern', async () => {
      await go('sounds', 'Haus & Hof');
      await tap('Dateien verwalten');
      await row('Glas').click();
      await page.getByRole('button', { name: 'Schlagworte' }).click();
      await sheet.getByLabel('Neues Schlagwort').fill('Scherben');
      await sheet.getByRole('button', { name: 'Hinzufügen' }).click();
      await sheet.locator('.pick[aria-pressed="true"]', { hasText: 'scherben' }).waitFor();
      await sheet.locator('.pick', { hasText: 'holz' }).click();
      await sheet.locator('.pick[aria-pressed="false"]', { hasText: 'holz' }).waitFor();
      await sheet.getByRole('button', { name: 'Fertig' }).click();
      assert.equal(await row('Glas').locator('small').textContent(), 'scherben, taverne');
      await shot('13-verwalten');
    });

    await step('Loeschen mit Rueckfrage und Rueckgaengig', async () => {
      await tap('Alle auswählen');
      await page.getByRole('button', { name: 'Löschen (2)' }).click();
      await sheet.getByRole('button', { name: 'Löschen' }).click();
      await page.getByText('Diese Kategorie gibt es nicht mehr').waitFor();
      await page.click('.toast.show button');
      await row('Türe knarrt').waitFor();
      assert.equal(await row('Glas').locator('small').textContent(), 'scherben, taverne');
    });

    await step('Benutzer anlegen und loeschen', async () => {
      await go('settings');
      await page.click('text=Benutzer verwalten');
      await tap('Benutzer anlegen');
      await sheet.getByLabel('Name').fill('Mitspieler');
      assert.match(await sheet.getByLabel('Startpasswort').inputValue(), /^[a-z0-9-]{19}$/);
      await sheet.getByRole('button', { name: 'Anlegen' }).click();
      await row('Mitspieler').waitFor();
      await shot('14-benutzer');
      await row('Mitspieler').click();
      await sheet.getByText('Benutzer löschen').click();
      await sheet.getByText('wirklich löschen').click();
      await row('Mitspieler').waitFor({ state: 'detached' });
    });

    await step('Abmelden sperrt die App, auch nach Neuladen', async () => {
      await go('settings');
      await page.click('text=Abmelden');
      await page.getByLabel('Passwort').waitFor();
      await page.reload();
      await page.getByLabel('Passwort').waitFor();
      assert.equal(await page.locator('.tabs').isVisible(), false);
    });
  }

  if (part === 'soundsets') {
    const sheet = page.locator('[data-sheet]');
    const pickFile = async (area, title) => {
      await page.locator(`main .areas [data-area="${area}"]`).click();
      await row(title).click();
    };
    const running = () => page.evaluate(() => window.engine.running().map(({ file }) => file.title).sort());

    await step('Soundset aus allen Bereichen zusammenstellen und speichern', async () => {
      await go('sets');
      await tap('Neues Soundset');
      await page.getByLabel('Abenteuer', { exact: true }).fill('Fluch des Moores');
      await page.click('[data-save]');
      await page.locator('.toast.show', { hasText: 'Die Szene braucht' }).waitFor(); // Fehler verliert keine Eingabe
      await page.getByLabel('Szene', { exact: true }).fill('Ankunft im Dorf');
      await pickFile('music', 'Laute');
      await pickFile('atmosphere', 'Dorffest');
      await pickFile('atmosphere', 'Verlies');
      await page.getByLabel('Dateien filtern').fill('natur');
      await pickFile('ambient', 'Regen');
      await page.getByLabel('Dateien filtern').fill('');
      await pickFile('sounds', 'Explosion');
      await pickFile('ambient', 'Wind');
      await page.getByLabel('Wind anhören').click();
      await page.waitForFunction(() => window.engine.ambient.size === 1);
      await page.waitForTimeout(5000);
      await shot('15-soundset-bauen');
      await page.getByLabel('Wind anhören').click();
      await page.click('[data-save]');
      await page.getByRole('button', { name: 'Szene starten', exact: true }).waitFor();
      assert.deepEqual(await page.locator('main .row strong').allTextContents(), ['Laute', 'Dorffest', 'Tiefes Verlies', 'Regen', 'Wind', 'Explosion']);
      assert.deepEqual(await running(), []);
    });

    await step('Ein Tipp startet Musik und Ambient, Sounds einzeln', async () => {
      await page.click('.launch');
      await page.waitForFunction(() => window.engine.audible.atmosphere.size === 1);
      assert.deepEqual(await running(), ['Dorffest', 'Laute', 'Regen', 'Wind']);
      await row('Explosion').click();
      await page.waitForFunction(() => window.engine.shots.size === 1);
      await page.waitForTimeout(3000);
      assert.ok(await level('music') > 0.01 && await level('atmosphere') > 0.01, 'Musik und Atmosphaere laufen nebeneinander');
      await shot('16-soundset');
    });

    await step('Laufendes als zweite Szene speichern', async () => {
      await page.getByLabel('Wind stoppen').click();
      await page.getByLabel('Laute stoppen').click();
      await go('atmosphere', 'Dark');
      await row('Verlies').click();
      await page.waitForFunction(() => window.engine.current.atmosphere.file.title === 'Tiefes Verlies');
      await go('sets');
      await tap('Laufendes als Soundset');
      assert.equal(await page.getByLabel('Abenteuer', { exact: true }).inputValue(), 'Fluch des Moores');
      await page.getByLabel('Szene', { exact: true }).fill('ankunft im dorf');
      await page.click('[data-save]');
      await page.locator('.toast.show', { hasText: 'gibt es in diesem Abenteuer schon' }).waitFor();
      await page.getByLabel('Szene', { exact: true }).fill('Im Moor');
      await page.click('[data-save]');
      await page.getByRole('button', { name: 'Szene stoppen', exact: true }).waitFor(); // genau diese Mischung laeuft ja
    });

    await step('Szenenwechsel ueber die Nachbar-Szene loest die alte ab', async () => {
      await page.evaluate(() => { window.settings.fadeSeconds = 1; });
      await page.locator('main .chips a', { hasText: 'Ankunft' }).click();
      await page.getByRole('button', { name: 'Szene starten', exact: true }).waitFor();
      await page.click('.launch');
      // "Verlies" gehoert auch zur ersten Szene und laeuft deshalb weiter
      assert.deepEqual(await running(), ['Laute', 'Regen', 'Tiefes Verlies', 'Wind']);
      await go('sets');
      await page.getByLabel('Szene Im Moor starten').click();
      assert.deepEqual(await running(), ['Regen', 'Tiefes Verlies']);
      await page.waitForTimeout(5000);
      await shot('17-soundsets');
      await page.getByLabel('Szene Im Moor starten').click();
      assert.deepEqual(await running(), []);
    });

    await step('Bearbeiten, umbenennen, loeschen, Rueckgaengig', async () => {
      await tap('Abenteuer umbenennen');
      await sheet.getByLabel('Name').fill('Moorhexe');
      await sheet.getByRole('button', { name: 'Umbenennen' }).click();
      await page.locator('main h2', { hasText: 'Moorhexe' }).waitFor();
      await row('Im Moor').click();
      await tap('Soundset bearbeiten');
      await pickFile('atmosphere', 'Verlies');
      await page.click('[data-save]');
      await page.getByRole('button', { name: 'Soundset bearbeiten', exact: true }).waitFor();
      assert.deepEqual(await page.locator('main .row strong').allTextContents(), ['Regen']);
      await tap('Soundset bearbeiten');
      await tap('Soundset löschen');
      await sheet.getByRole('button', { name: 'Löschen' }).click();
      await row('Im Moor').waitFor({ state: 'detached' });
      await page.click('.toast.show button');
      await row('Im Moor').waitFor();
    });

    await step('Nach Neustart da, quer nebeneinander, auch ohne Netz sichtbar', async () => {
      await page.goto('about:blank');
      await page.goto(BASE);
      await row('Ankunft im Dorf').click();
      await page.setViewportSize({ width: 1180, height: 820 });
      await page.click('.launch');
      await page.waitForTimeout(400);
      await shot('18-soundset-quer');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.click('[data-stop-all]');
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await row('Regen').waitFor();
      await context.setOffline(true);
      await page.reload();
      await row('Regen').waitFor();
    });
  }

  if (part === 'musikzeile') {
    const now = page.locator('[data-now]');
    const title = () => page.evaluate(() => window.engine.current.music?.file.title);
    // Kurz vor das Ende springen; die Testdateien sind 20 s lang
    const nearEnd = () => page.evaluate(() => {
      const deck = window.engine.current.music;
      deck.parts[deck.active].el.currentTime = 17.5;
    });

    await step('Continuous Play ist an; Spielzeit und Restzeit erscheinen in jedem Bereich', async () => {
      await go('music', 'Mittelalter');
      assert.equal(await page.getByRole('button', { name: 'Continuous Play' }).getAttribute('aria-pressed'), 'true');
      assert.equal(await now.isVisible(), false);
      await setting({ fadeSeconds: 1 });
      await row('Laute').click();
      await page.waitForFunction(() => window.engine.audible.music.size === 1);
      await page.waitForTimeout(1600);
      await shot('19-musik');
      for (const area of ['ambient', 'settings', 'favorites']) {
        await go(area);
        assert.match(await now.innerText(), /Laute\s+0:0\d\s+noch 0:1\d/);
      }
    });

    await step('Pause haelt an derselben Stelle an, nur die Musik', async () => {
      await go('ambient', 'Natur');
      await row('Regen').click();
      await page.getByLabel('Musik anhalten').click();
      await page.waitForTimeout(600);
      const time = () => page.evaluate(() => window.engine.current.music.times().elapsed);
      const stopped = await time();
      await row('Wind').click(); // eine andere Beruehrung weckt die Musik nicht auf
      await page.waitForTimeout(700);
      assert.equal(await time(), stopped);
      assert.ok(await level('music') < 0.0001 || await page.evaluate(() => window.engine.musicGate.node.gain.value) < 0.0001);
      assert.ok(await level('ambient') > 0.01);
      await shot('20-pause');
      await page.getByLabel('Musik weiterspielen').click();
      await page.waitForTimeout(800);
      const later = await time();
      assert.ok(later > stopped && later < stopped + 2, `${stopped} -> ${later}`);
      assert.ok(await level('music') > 0.01);
    });

    await step('Zufaellig weiter: alle drei Titel kommen, keiner doppelt hintereinander', async () => {
      const heard = [await title()];
      for (let i = 0; i < 4; i += 1) {
        await nearEnd();
        await page.waitForFunction((old) => window.engine.current.music.file.title !== old, heard.at(-1), { timeout: 5000 });
        heard.push(await title());
        await page.waitForTimeout(1200);
      }
      assert.equal(new Set(heard.slice(0, 3)).size, 3, heard.join(', '));
      assert.match(await now.innerText(), new RegExp(heard.at(-1)));
    });

    await step('Pause mitten in der Ueberblendung ist still und geht danach weiter', async () => {
      await setting({ fadeSeconds: 6 });
      await go('music', 'Mittelalter');
      const other = (await title()) === 'Laute' ? 'Fidel' : 'Laute';
      await row(other).click();
      await page.waitForTimeout(500);
      await page.getByLabel('Musik anhalten').click();
      await page.waitForTimeout(500);
      assert.ok(await page.evaluate(() => window.engine.musicGate.node.gain.value) < 0.0001);
      await page.getByLabel('Musik weiterspielen').click();
      await page.waitForTimeout(700);
      assert.ok(await level('music') > 0.005);
      assert.equal(await title(), other);
    });

    await step('Neuer Titel waehrend der Pause spielt sofort', async () => {
      await setting({ fadeSeconds: 1 });
      await page.getByLabel('Musik anhalten').click();
      await page.waitForTimeout(500);
      await row('Trommel').click();
      await page.waitForTimeout(1500);
      assert.ok(await level('music') > 0.01);
      assert.equal(await page.getByLabel('Musik anhalten').count(), 1);
    });

    await step('Einmal: Titel spielt ganz aus, dann verschwindet die Zeile', async () => {
      await page.getByRole('button', { name: 'Einmal' }).click();
      await nearEnd();
      await page.waitForTimeout(1900); // 0,6 s vor Schluss, also innerhalb der Blendzeit
      assert.equal(await title(), 'Trommel');
      await now.waitFor({ state: 'hidden', timeout: 4000 });
    });

    await step('Tablet quer und Handy quer', async () => {
      await row('Laute').click();
      await page.setViewportSize({ width: 1180, height: 820 });
      await page.waitForTimeout(600);
      await shot('21-musik-quer');
      await page.setViewportSize({ width: 844, height: 390 });
      await shot('22-musik-handy-quer');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.getByLabel('Laute stoppen').click();
      await now.waitFor({ state: 'hidden' });
    });
  }

  if (part === 'oberflaeche') {
    await step('Titelende: naechster Titel der Kategorie', async () => {
      await setting({ afterTrack: { music: 'next', atmosphere: 'next' } });
      await go('atmosphere', 'Happy');
      await row('Dorffest').click();
      await page.waitForFunction(() => window.engine.current.atmosphere?.file.title === 'Gute Reise', null, { timeout: 30000 });
      await page.locator('main .row.on', { hasText: 'Gute Reise' }).waitFor();
    });

    await page.click('[data-stop-all]');
    await step('Kein seitliches Scrollen, Tablet-Ansicht', async () => {
      for (const [name, width, height] of [['klein', 320, 568], ['5-tablet-quer', 1180, 820], ['tablet-klein-quer', 1024, 768], ['tablet-hoch', 820, 1180], ['handy-quer', 844, 390]]) {
        await page.setViewportSize({ width, height });
        for (const area of ['sets', 'favorites', 'music', 'atmosphere', 'ambient', 'sounds', 'settings']) {
          await go(area);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${area} ${width}`);
        const logo = await page.evaluate(() => {
          const { x, y, width: w, height: h } = document.querySelector('.brand img').getBoundingClientRect();
          return { x, y, onTop: document.elementFromPoint(x + w / 2, y + h / 2)?.closest('.brand') !== null };
        });
        const volume = page.locator('[data-volume]');
        assert.equal(await volume.isVisible(), ['music', 'atmosphere', 'ambient', 'sounds'].includes(area));
        if (await volume.isVisible()) {
          const [slide, name, lens] = await Promise.all(['[data-volume]', '[data-title]', '.search'].map((part) => page.locator(part).boundingBox()));
          assert.ok(slide.width >= 56 && name.x + name.width <= slide.x && slide.x + slide.width <= lens.x, `Regler im Kopf, ${area} ${width}`);
          assert.equal(await page.locator('[data-title]').evaluate((el) => el.scrollWidth <= el.clientWidth), true, `Name ganz lesbar, ${area} ${width}`);
        }
        const corner = await page.locator('.version').boundingBox();
        assert.ok(corner.x < 40 && height - corner.y - corner.height < 12, `Version links unten, ${width}`);
        if (width >= 360 || !await volume.isVisible()) assert.ok(logo.onTop && logo.x < 40 && logo.y < 40, `Logo links oben, ${width}`);
        }
        await go('atmosphere', 'Dark');
        await row('Verlies').click();
        await page.waitForFunction(() => window.engine.audible.atmosphere.size === 1);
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

const parts = process.argv[2] ? [process.argv[2]] : ['musik', 'mischung', 'schleifen', 'favoriten', 'verwaltung', 'soundsets', 'musikzeile', 'oberflaeche'];
admin().then(() => Promise.all(parts.map(run)))
  .then(() => console.log('Alle Tests bestanden.'))
  .catch((error) => { console.error(error); process.exit(1); });
