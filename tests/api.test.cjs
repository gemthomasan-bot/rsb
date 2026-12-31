// Prueft Rechte, Upload und Auslieferung direkt an der Schnittstelle. Aufruf: node tests/api.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { BASE, PRIVATE, admin, client } = require('./helper.cjs');

const step = async (name, check) => { await check(); console.log(`ok  [api] ${name}`); };
const status = async (promise) => (await promise).status;
const file = 'audio/Atmosphaere/Dark/Tiefes%20Verlies.mp3';
const audio = (id) => `api/audio.php?f=${encodeURIComponent(id)}`;

(async () => {
  const guest = await client();
  await step('Einrichtung nur mit richtigem Code, danach geschlossen', async () => {
    const { reason } = await (await guest.raw('api/library.php')).json();
    if (reason === 'first-admin') assert.equal(await status(guest.post('setup', { code: 'FALSCH', name: 'dieb', password: 'x'.repeat(12) })), 400);
    await admin();
    assert.equal(fs.existsSync(`${PRIVATE}/config/setup-code.txt`), false);
    assert.equal(await status(guest.post('setup', { code: '', name: 'dieb', password: 'x'.repeat(12) })), 403);
  });
  const chef = await admin();
  await chef.action('user-create', { name: 'api-nutzer', password: 'geheim-geheim-1', role: 'user' });
  const user = await client({ name: 'api-nutzer', password: 'geheim-geheim-1' });

  await step('Ohne Anmeldung gibt es weder Liste noch Ton', async () => {
    assert.equal(await status(guest.raw('api/library.php')), 401);
    assert.equal(await status(guest.raw(audio(file))), 401);
    assert.equal(await status(guest.post('prefs', { prefs: {} })), 401);
  });

  await step('Benutzer duerfen nichts verwalten', async () => {
    assert.equal(await status(user.raw(audio(file))), 200);
    for (const name of ['users', 'user-create', 'user-update', 'user-delete', 'tags', 'delete', 'restore', 'upload']) {
      assert.equal(await status(user.post(name)), 403, name);
      assert.equal(await status(guest.post(name)), 401, name);
    }
  });

  await step('Fremde Seiten koennen nichts ausloesen (CSRF)', async () => {
    assert.equal(await status(chef.raw('api/action.php?do=users', { method: 'POST' })), 403);
    assert.equal(await status(chef.raw('api/action.php?do=users', { headers: { 'X-RSB': '1' } })), 403);
  });

  await step('Andere Dateien des Servers bleiben unerreichbar', async () => {
    for (const id of ['audio/../database/rsb.sqlite', 'audio/Atmosphaere/..%2f..%2fdatabase%2frsb.mp3', 'audio/Atmosphaere/%2e%2e/x.mp3',
      '/etc/passwd', 'audio/Atmosphaere/Dark/a%00.mp3', 'audio/Fremd/x.mp3', '']) {
      assert.equal(await status(chef.raw(audio(id))), 404, id);
      if (id) assert.equal(await status(chef.post('delete', { ids: [id] })), 404, id);
    }
    assert.equal(await status(chef.post('restore', { batch: '../database' })), 404);
  });

  await step('Teilstuecke (Range) stimmen bytegenau', async () => {
    const whole = Buffer.from(await (await user.raw(audio(file))).arrayBuffer());
    assert.deepEqual(whole, fs.readFileSync(`${PRIVATE}/audio/Atmosphaere/Dark/Tiefes Verlies.mp3`));
    for (const [range, from, to] of [['bytes=0-1', 0, 2], ['bytes=100-', 100, whole.length], ['bytes=-50', whole.length - 50, whole.length]]) {
      const response = await user.raw(audio(file), { headers: { Range: range } });
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('content-range'), `bytes ${from}-${to - 1}/${whole.length}`);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), whole.subarray(from, to));
    }
    assert.equal(await status(user.raw(audio(file), { headers: { Range: `bytes=${whole.length}-` } })), 416);
  });

  await step('Upload in Stuecken: wiederholtes Stueck, falscher Inhalt, doppelter Name, Pfad im Namen', async () => {
    const data = fs.readFileSync(`${PRIVATE}/audio/Ambient/Natur/Regen.mp3`);
    const send = async (id, offset, body, extra = {}) => {
      const query = new URLSearchParams({ do: 'upload', id: id.repeat(32), offset, total: data.length, area: 'ambient', category: 'Api', name: 'Stück.mp3', ...extra });
      const response = await chef.raw(`api/action.php?${query}`, { method: 'POST', headers: { 'X-RSB': '1', 'Content-Type': 'application/octet-stream' }, body });
      return { status: response.status, ...await response.json() };
    };
    assert.equal((await send('a', 0, data.subarray(0, 1000))).received, 1000);
    assert.equal((await send('a', 0, data.subarray(0, 1000))).received, 1000); // Antwort war verloren gegangen
    const done = await send('a', 1000, data.subarray(1000));
    assert.equal(done.done, true);
    assert.deepEqual(Buffer.from(await (await user.raw(audio(done.id))).arrayBuffer()), data);
    assert.equal((await send('b', 0, data)).status, 409);
    assert.equal((await send('c', 0, Buffer.alloc(data.length), { name: 'Leer.mp3' })).status, 400);
    assert.equal((await send('d', 0, data, { name: 'boese.php' })).status, 400);
    const odd = await send('e', 0, data, { name: '../../x.mp3', category: '../..' });
    assert.ok(odd.status === 400 || odd.status === 200 && (odd.id.startsWith('audio/Ambient/') && !odd.id.includes('..%2F')), JSON.stringify(odd));
    assert.equal(fs.existsSync(`${PRIVATE}/x.mp3`), false);
  });

  await step('Leere Favoriten bleiben ein Objekt', async () => {
    await user.action('prefs', { prefs: { favorites: {}, scenes: [], loops: {}, savedAt: 1 } });
    const { prefs } = await (await user.raw('api/library.php')).json();
    assert.deepEqual(prefs, { favorites: {}, scenes: [], loops: {}, savedAt: 1 });
  });

  await step('Soundsets gehoeren nur dem eigenen Konto', async () => {
    const { id } = await user.action('set-save', { adventure: 'A', scene: 'S', items: [file] });
    const mine = async (who) => (await (await who.raw('api/library.php')).json()).sets;
    assert.deepEqual(await mine(user), [{ id, adventure: 'A', scene: 'S', items: [file] }]);
    assert.deepEqual(await mine(chef), []);
    assert.equal(await status(guest.post('set-save', { adventure: 'A', scene: 'S', items: [file] })), 401);
    assert.equal(await status(chef.post('set-save', { id, adventure: 'X', scene: 'X', items: [file] })), 404);
    await chef.action('set-delete', { id });
    assert.equal((await mine(user)).length, 1);
    assert.equal(await status(user.post('set-save', { adventure: 'A', scene: 'T', items: ['audio/../x.mp3'] })), 404);
    assert.equal(await status(user.post('set-save', { adventure: 'A', scene: 'T', items: [] })), 400);
  });

  await step('Letzter Admin bleibt, neues Passwort meldet ueberall ab', async () => {
    const { users } = await chef.action('users');
    const self = users.find(({ name }) => name === 'test-chef');
    const other = users.find(({ name }) => name === 'api-nutzer');
    assert.equal(await status(chef.post('user-delete', { id: self.id })), 400);
    if (users.filter(({ role }) => role === 'admin').length === 1) {
      assert.equal(await status(chef.post('user-update', { ...self, role: 'user', password: '' })), 400);
    }
    assert.equal(await status(chef.post('user-update', { ...other, password: 'kurz' })), 400);
    await chef.action('user-update', { ...other, password: 'neues-passwort-2' });
    assert.equal(await status(user.raw('api/library.php')), 401);
    await client({ name: 'API-Nutzer', password: 'neues-passwort-2' });
  });

  await step('Offen abgelegte Dateien aus Version 1 ziehen um', async () => {
    const open = `${PRIVATE}/../rsb.gemor.de/audio/Ambient/Umzug`;
    fs.mkdirSync(open, { recursive: true });
    fs.copyFileSync(`${PRIVATE}/audio/Ambient/Natur/Wind.mp3`, `${open}/Alt.mp3`);
    const { library } = await (await chef.raw('api/library.php')).json();
    assert.ok(library.ambient.categories.some(({ name, files }) => name === 'Umzug' && files[0].title === 'Alt'));
    assert.equal(fs.existsSync(`${open}/Alt.mp3`), false);
  });

  await step('Passwortraten wird gebremst', async () => {
    let last;
    for (let i = 0; i < 11; i += 1) last = await status(guest.post('login', { name: 'niemand', password: 'x' }));
    assert.equal(last, 429);
  });
  console.log('API-Tests bestanden.');
})().catch((error) => { console.error(error); process.exit(1); });
