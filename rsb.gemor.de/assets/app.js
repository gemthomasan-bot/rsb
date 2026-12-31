import { CHANNELS, Engine, fileKey } from './engine.js';

const VERSION = document.body.dataset.version;
const STORE = 'rsb-settings';
const AREAS = {
  music: { label: 'Musik', item: ['Titel', 'Titel'] },
  atmosphere: { label: 'Atmosphäre', item: ['Titel', 'Titel'] },
  ambient: { label: 'Ambient', item: ['Klang', 'Klänge'] },
  sounds: { label: 'Sounds', item: ['Sound', 'Sounds'] },
};
const PRELOAD_LIMIT = 6e6; // Bytes, die beim Oeffnen einer Sound-Kategorie vorgeladen werden

const $ = (name) => document.querySelector(`[data-${name}]`);
const main = $('main');

// --- Einstellungen: Lautstaerken je Geraet, Favoriten und Schleifen je Benutzerkonto ---

const defaults = () => ({
  volumes: { master: 0.9, music: 0.7, atmosphere: 0.8, ambient: 0.7, sounds: 0.9 },
  mode: 'fade', fadeSeconds: 4, afterTrack: { music: 'shuffle', atmosphere: 'repeat' }, wakeLock: true, layers: {}, loops: {},
  favorites: {}, // Dateischluessel -> Liste eigener Kategorien
  scenes: [], scene: null, // eigene Kategorien und die gerade gewaehlte (null = alle)
  adventure: null, // gewaehltes Abenteuer bei den Soundsets (null = alle)
  savedAt: 0, // letzte Aenderung an dem, was zum Konto gehoert
});
const settings = defaults();
const engine = new Engine(settings);
let session = null; // { user, chunk } nach der Anmeldung
let store = null;
let syncedState = '';
let syncTimer;

const accountState = () => JSON.stringify([settings.favorites, settings.scenes, settings.loops]);
const readStore = (key) => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};

function save() {
  if (accountState() !== syncedState) {
    syncedState = accountState();
    settings.savedAt = Date.now();
    clearTimeout(syncTimer);
    syncTimer = setTimeout(pushPrefs, 800);
  }
  try { localStorage.setItem(store, JSON.stringify(settings)); } catch { /* privater Modus */ }
}

function pushPrefs() {
  clearTimeout(syncTimer);
  syncTimer = null;
  const { favorites, scenes, loops, savedAt } = settings;
  // Ohne Netz bleibt der Stand auf dem Geraet und geht beim naechsten Start mit.
  api('prefs', { prefs: { favorites, scenes, loops, savedAt } }, { keepalive: true }).catch(() => {});
}

/** Einstellungen des angemeldeten Kontos laden; der juengere Stand von Geraet und Server gewinnt. */
function useAccount(user, prefs) {
  store = `rsb-settings-${user.id}`;
  const saved = readStore(store) ?? readStore('rsb-settings') ?? {}; // zweites: Stand vor der Benutzerverwaltung
  try { localStorage.removeItem('rsb-settings'); } catch { /* egal */ }
  const fresh = defaults();
  Object.assign(settings, fresh, saved, {
    volumes: { ...fresh.volumes, ...saved.volumes },
    // bis Version 2.0 gab es nur einen Wert, den fuer die Atmosphaere
    afterTrack: { ...fresh.afterTrack, ...(typeof saved.afterTrack === 'string' ? { atmosphere: saved.afterTrack } : saved.afterTrack) },
  });
  if (settings.afterTrack.music === 'next') settings.afterTrack.music = 'shuffle'; // Voreinstellung bis Version 2.2
  for (const [name, level] of Object.entries(settings.volumes)) engine.setVolume(name, level);
  const newer = prefs && prefs.savedAt >= settings.savedAt;
  if (newer) Object.assign(settings, prefs);
  syncedState = accountState();
  save();
  if (!newer && syncedState !== '[{},[],{}]') pushPrefs();
}

// --- Verbindung zum Server ---

async function readAnswer(response) {
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const error = new Error(data.error ?? 'Der Server antwortet nicht wie erwartet.');
  error.reason = data.reason;
  if (response.status === 401) lock(data.reason);
  throw error;
}

async function api(action, body = {}, options = {}) {
  let response;
  try {
    response = await fetch(`api/action.php?do=${action}`, {
      method: 'POST', headers: { 'X-RSB': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...options,
    });
  } catch {
    throw new Error('Der Server ist nicht erreichbar. Prüfe die Verbindung.');
  }
  return readAnswer(response);
}

let gate = null; // 'login' oder 'first-admin', solange niemand angemeldet ist

function lock(reason) {
  if (gate) return;
  gate = reason === 'first-admin' ? reason : 'login';
  engine.stopAll(); // zuerst: aktualisiert die Anzeige, die noch die Liste braucht
  session = null;
  library = null;
  sets = [];
  draft = null;
  if ($('sheet').open) $('sheet').close();
  render();
}

const isAdmin = () => session?.user.role === 'admin';

let library = null;
let sets = [];     // Soundsets: { id, adventure, scene, items: [Dateischluessel] }
let draft = null;  // Soundset in Bearbeitung, bleibt beim Blaettern erhalten
let index = new Map(); // Dateischluessel -> { area, file }
let editing = false;    // Favoriten bearbeiten
let loadError = null; // Meldung, wenn die Liste nicht geladen werden konnte
let managing = null; // Menge ausgewaehlter Dateischluessel, solange ein Admin verwaltet

// --- Kleine Helfer ---

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, '');
    else if (value !== false && value != null) el.setAttribute(key, value);
  }
  el.append(...children.filter((child) => child != null));
  return el;
}

function icon(path) {
  const span = h('span', { class: 'icon', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 24 24">${path}</svg>`; // nur feste Pfade aus dieser Datei
  return span;
}
const ICONS = {
  // Bereichs-Icons stehen nur einmal in der Navigation, damit sie ueberall gleich sind.
  ...Object.fromEntries([...document.querySelectorAll('[data-tab]')].map((tab) => [tab.dataset.tab, tab.querySelector('svg').innerHTML])),
  chevron: '<path d="M9 5l7 7-7 7"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  loop: '<path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  close: '<path d="M7 7l10 10M17 7L7 17"/>',
  shuffle: '<path d="M16 4h4v4M4 20L20 4M20 16v4h-4M14.5 14.5L20 20M4 4l5.5 5.5"/>',
  repeatOne: '<path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3M11 10.5l1.5-1v5"/>',
  once: '<path d="M4 12h12M11 7l5 5-5 5M20 5v14"/>',
  next: '<path d="M6 5l9 7-9 7zM19 5v14"/>',
  fade: '<path d="M3 6c9 0 9 12 18 12M3 18c9 0 9-12 18-12"/>',
  cut: '<path d="M3 18h9V6h9"/>',
  edit: '<path d="M4 20l1-5L16 4l4 4L9 19zM14 6l4 4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  keep: '<path d="M6 4h12v16l-6-4-6 4zM12 7v5M9.5 9.5h5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 16v4h16v-4"/>',
  select: '<path d="M3.5 6.5L5 8l3-3.5M3.5 14.5L5 16l3-3.5M12 6.5h8M12 14.5h8"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8zM7.5 8.5v.01"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  all: '<path d="M2 13l4 4 8-9M12 16l1 1 8-9"/>',
};

/** Knopf nur mit Icon; die Bezeichnung steht fuer Screenreader und als Tooltip dran. */
function iconButton(name, label, onclick, { kind = '', number = 0, ...props } = {}) {
  return h('button', { class: `tool ${kind}`.trim(), type: 'button', title: label, 'aria-label': label, onclick: onclick ?? (() => {}), ...props },
    icon(ICONS[name]), number ? h('small', {}, String(number)) : null);
}

/** Kopfzeile einer Seite: links Kategorien oder Schalter, rechts die Werkzeuge. */
const bar = (left, ...tools) => (left || tools.some(Boolean) ? h('div', { class: 'bar' }, left ?? h('span', {}), h('div', { class: 'tools' }, ...tools.filter(Boolean))) : null);

let toastTimer;
function toast(text, actionLabel, action) {
  const el = $('toast');
  const [message, button] = el.children;
  message.textContent = text;
  button.hidden = !action;
  button.textContent = actionLabel ?? '';
  button.onclick = () => { el.classList.remove('show'); action(); };
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}

const count = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;

// --- Bibliothek ---

async function loadLibrary() {
  try {
    const answer = await readAnswer(await fetch('api/library.php'));
    if (session?.user.id !== answer.user.id) useAccount(answer.user, answer.prefs);
    session = { user: answer.user, chunk: answer.chunk };
    library = answer.library;
    sets = answer.sets ?? [];
    gate = null;
    index = new Map(Object.entries(library).flatMap(([area, { files, categories }]) => [...files, ...categories.flatMap((c) => c.files)]
      .map((file) => [fileKey(file), { area, file }])));
    loadError = null;
  } catch (error) {
    loadError = error.reason ? error.message : 'Prüfe die Verbindung zum Server und versuche es noch einmal.';
  }
  return !loadError;
}

// --- Seiten ---

function route() {
  const [area, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  let category = null;
  try { category = rest.length ? decodeURIComponent(rest.join('/')) : null; } catch { /* kaputte Adresse */ }
  if (AREAS[area] || area === 'sets') return { area, category };
  if (['settings', 'favorites', 'search', 'users'].includes(area)) return { area, category: null };
  if (sets.length) return { area: 'sets', category: null };
  return { area: Object.keys(settings.favorites).length ? 'favorites' : 'atmosphere', category: null };
}

let lastPage = 'favorites'; // wohin die Suche zurueckfuehrt

function render() {
  document.body.classList.toggle('locked', gate !== null || !session);
  if (gate) {
    $('title').textContent = gate === 'login' ? 'Anmelden' : 'Einrichten';
    $('back').hidden = true;
    showVolume(null);
    main.dataset.area = 'login';
    main.replaceChildren(gate === 'login' ? loginPage() : setupPage());
    return;
  }
  const { area, category } = route();
  const inCategory = category !== null;
  if (area !== 'favorites') editing = false;
  $('save').hidden = !(area === 'sets' && (category === 'new' || category === 'edit') && library);
  $('title').textContent = area === 'sets' ? setsTitle(category) : inCategory ? category : AREAS[area]?.label ?? { settings: 'Einstellungen', users: 'Benutzer', search: 'Suchen' }[area] ?? 'Favoriten';
  $('back').hidden = !inCategory && area !== 'users' && area !== 'search';
  for (const tab of document.querySelectorAll('[data-tab]')) {
    if (tab.dataset.tab === (area === 'users' ? 'settings' : area)) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  showVolume(area);
  main.dataset.area = area;
  if (area !== 'search') lastPage = location.hash.replace(/^#\/?/, '') || area;
  const page = { settings: settingsPage, favorites: favoritesPage, search: searchPage, users: usersPage, sets: () => setsPage(category) }[area] ?? (() => areaPage(area, category));
  main.replaceChildren(...page().filter(Boolean));
  window.scrollTo(0, 0);
  refresh();
}

function waiting() {
  return loadError
    ? [notice('Die Dateiliste konnte nicht geladen werden.', loadError,
      h('button', { class: 'btn', onclick: reload }, 'Erneut laden'))]
    : [h('p', { class: 'muted' }, 'Dateien werden geladen …')];
}

/** Regler des Bereichs in der Kopfzeile; derselbe Wert wie in den Einstellungen. */
function showVolume(area) {
  const input = $('volume');
  input.hidden = !AREAS[area];
  if (input.hidden) return;
  input.dataset.area = area;
  input.value = settings.volumes[area];
  input.setAttribute('aria-label', `Lautstärke ${AREAS[area].label}`);
  input.setAttribute('aria-valuetext', percent(settings.volumes[area]));
}

function areaPage(area, categoryName) {
  if (!library) return waiting();
  const { label, item } = AREAS[area];
  const { files, categories } = library[area];
  const page = [];
  const modes = CHANNELS.includes(area) ? modeBar(area) : null;

  if (categoryName !== null) {
    const category = categories.find(({ name }) => name === categoryName);
    if (!category) return [notice('Diese Kategorie gibt es nicht mehr.', `Gehe zurück zu ${label}.`)];
    if (area === 'sounds') preload(category.files);
    // Direkt zwischen Kategorien springen, ohne den Umweg ueber die Uebersicht
    const tools = adminTools(area, category.name, category.files);
    if (categories.length > 1) {
      page.push(bar(h('nav', { class: 'chips', 'aria-label': 'Kategorien' }, ...categories.map(({ name }) => h('a', {
        class: 'pick', href: `#/${area}/${encodeURIComponent(name)}`, 'aria-current': name === categoryName ? 'page' : null,
      }, name))), ...tools), modes);
    } else {
      page.push(bar(modes, ...tools));
    }
    page.push(category.files.length ? fileList(area, category.files)
      : notice('Diese Kategorie ist noch leer.', isAdmin() ? 'Lade über das Upload-Symbol oben die ersten Dateien hoch.' : 'Ein Admin kann hier Dateien hochladen.'));
    return page;
  }
  page.push(bar(modes, ...adminTools(area, '', files)));
  if (categories.length) {
    page.push(h('ul', { class: 'list' }, ...categories.map(({ name, files: inside }) => h('li', {},
      h('a', { class: 'row', href: `#/${area}/${encodeURIComponent(name)}`, 'data-category': name },
        h('span', { class: 'tile' }, icon(ICONS[area])),
        h('span', { class: 'text' }, h('strong', {}, name),
          h('small', {}, inside.length ? count(inside.length, item) : 'noch leer')),
        h('span', { class: 'badge', hidden: true }, 'läuft'),
        icon(ICONS.chevron))))));
  }
  if (files.length) {
    if (categories.length) page.push(h('h2', {}, 'Ohne Kategorie'));
    page.push(fileList(area, files));
  }
  if (!categories.length && !files.length) {
    page.push(notice('Hier ist noch nichts.', isAdmin() ? 'Lade über das Upload-Symbol oben die ersten Dateien hoch und lege dabei eine Kategorie an, zum Beispiel „Dark“.' : 'Ein Admin kann hier Dateien hochladen.'));
  }
  return page;
}

const notice = (title, text, action) => h('div', { class: 'notice' }, h('strong', {}, title), h('p', {}, text), action);

/** Startflaeche einer Datei: Icon in der Bereichsfarbe, gefuellt solange sie laeuft. */
function playButton(area, file, files, { onclick = () => press(area, file, files), withTags = true } = {}) {
  return h('button', { class: 'row', type: 'button', 'data-id': file.id, 'data-area': area, onclick },
    h('span', { class: 'tile' }, icon(ICONS[area])),
    h('span', { class: 'text' }, h('strong', {}, file.title), withTags && file.tags.length ? h('small', {}, file.tags.join(', ')) : null));
}

function fileList(area, files) {
  if (managing) return manageList(area, files);
  return h('ul', { class: 'list' }, ...files.map((file) => h('li', { class: 'item', 'data-area': area },
    playButton(area, file, files),
    CHANNELS.includes(area) ? null : loopButton(area, file),
    starButton(file))));
}

function loopButton(area, file) {
  const button = h('button', {
    class: 'side loop', type: 'button', title: 'Schleife',
    'aria-label': `${file.title} in Schleife`, 'aria-pressed': String(engine.loops(area, file)), 'data-loop': fileKey(file),
    onclick: () => {
      const on = !engine.loops(area, file);
      button.setAttribute('aria-pressed', String(on));
      engine.setLoop(file, on);
      save();
    },
  }, icon(ICONS.loop));
  return button;
}

/** Schleifen-Taste der Liste nachziehen, wenn im Blatt umgeschaltet wurde. */
function syncLoop(file) {
  const button = [...main.querySelectorAll('[data-loop]')].find((el) => el.dataset.loop === fileKey(file));
  button?.setAttribute('aria-pressed', String(engine.loops(index.get(fileKey(file)).area, file)));
}

function press(area, file, files) {
  if (area === 'sounds') engine.playSound(file);
  else if (area === 'ambient') engine.toggleAmbient(file, settings.layers[fileKey(file)] ?? 1);
  else if (engine.current[area]?.file.id === file.id) engine.stopTrack(area);
  else engine.playTrack(area, file, files);
}

/** Kurze Sounds vorladen, damit sie beim Antippen ohne Verzoegerung kommen. */
let preloadFiles = [];
async function preload(files) {
  preloadFiles = files;
  if (!engine.ctx) return; // vor der ersten Beruehrung nicht moeglich, wird dann nachgeholt
  let budget = PRELOAD_LIMIT;
  for (const file of files) {
    budget -= file.size;
    if (budget < 0 || preloadFiles !== files) return;
    await engine.loadSound(file).catch(() => {});
  }
}

// --- Favoriten: Dateien aus allen Bereichen, sortiert nach eigenen Kategorien ---

const isFavorite = (file) => fileKey(file) in settings.favorites;

function starButton(file) {
  const button = h('button', {
    class: 'side star', type: 'button', title: 'Favorit',
    onclick: () => {
      if (isFavorite(file)) { favoriteSheet(file, update); return; }
      // Ein Tipp genuegt: landet in der zuletzt gewaehlten Kategorie, Aendern ueber die Meldung.
      settings.favorites[fileKey(file)] = settings.scene === null ? [] : [settings.scene];
      save();
      update();
      toast(settings.scene === null ? 'Zu den Favoriten hinzugefügt.' : `Zu „${settings.scene}“ hinzugefügt.`,
        'Zuordnen', () => favoriteSheet(file, update));
    },
  }, icon(ICONS.favorites));
  const update = () => {
    button.setAttribute('aria-pressed', String(isFavorite(file)));
    button.setAttribute('aria-label', isFavorite(file) ? `Favorit ${file.title} bearbeiten` : `${file.title} zu Favoriten`);
  };
  update();
  return button;
}

/** Merkt den Stand der Favoriten und liefert eine Funktion zum Wiederherstellen. */
function snapshot() {
  const { favorites, scenes, scene } = settings;
  const copy = JSON.stringify({ favorites, scenes, scene });
  return () => { Object.assign(settings, JSON.parse(copy)); save(); render(); };
}

function favoritesPage() {
  if (!library) return waiting();
  const keys = Object.keys(settings.favorites);
  if (!keys.length && !settings.scenes.length) {
    return [notice('Noch keine Favoriten.', 'Tippe in Musik, Atmosphäre, Ambient oder Sounds auf den Stern neben einer Datei. Hier findest du dann alles für den Spieleabend zusammen.')];
  }
  const scene = settings.scenes.includes(settings.scene) ? settings.scene : null;
  const pick = (name) => { settings.scene = name; save(); render(); };
  const chip = (name, text) => h('button', { class: 'pick', type: 'button', 'aria-pressed': String(scene === name), onclick: () => pick(name) }, text);
  const wanted = keys.filter((key) => scene === null || settings.favorites[key].includes(scene));
  const found = wanted.map((key) => index.get(key)).filter(Boolean);
  const missing = wanted.filter((key) => !index.has(key));

  const page = [
    bar(h('div', { class: 'chips', role: 'group', 'aria-label': 'Eigene Kategorien' },
      chip(null, 'Alle'), ...settings.scenes.map((name) => chip(name, name))),
    iconButton('plus', 'Neue Kategorie', () => sceneSheet(null)),
    editing && scene !== null ? iconButton('folder', `Kategorie ${scene} bearbeiten`, () => sceneSheet(scene)) : null,
    iconButton(editing ? 'check' : 'edit', editing ? 'Fertig' : 'Favoriten bearbeiten', () => { editing = !editing; render(); }, { kind: editing ? 'on' : '' })),
  ];
  const groups = [];
  for (const area of Object.keys(AREAS)) {
    const files = found.filter((entry) => entry.area === area).map(({ file }) => file)
      .sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true }));
    if (area === 'sounds') preload(files);
    if (!files.length) continue;
    groups.push(h('section', {}, h('h2', { class: 'area', 'data-area': area }, icon(ICONS[area]), AREAS[area].label),
      h('ul', { class: 'list tiles' }, ...files.map((file) => h('li', { class: 'item', 'data-area': area },
      playButton(area, file, files, editing ? { onclick: () => favoriteSheet(file, render), withTags: false } : { withTags: false }))))));
  }
  page.push(h('div', { class: 'board' }, ...groups));
  if (!found.length) page.push(notice('Hier ist noch nichts.', `Tippe bei einer Datei auf den Stern, um sie ${scene === null ? 'aufzunehmen' : `„${scene}“ zuzuordnen`}.`));
  if (missing.length) {
    page.push(h('p', { class: 'muted' }, `${count(missing.length, ['Favorit fehlt', 'Favoriten fehlen'])} auf dem Server (umbenannt, verschoben oder gelöscht).`));
  }
  if (editing) page.push(h('p', { class: 'muted' }, 'Tippe auf eine Datei, um sie zuzuordnen oder zu entfernen.'));
  if (editing && missing.length) {
    page.push(h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => {
      const undo = snapshot();
      missing.forEach((key) => delete settings.favorites[key]);
      save(); render(); toast('Fehlende Favoriten entfernt.', 'Rückgängig', undo);
    } }, 'Fehlende entfernen')));
  }
  return page;
}

// --- Soundsets: Dateien aller Bereiche, geordnet nach Abenteuer und Szene ---

const byName = (a, b) => a.localeCompare(b, 'de', { numeric: true, sensitivity: 'base' });
const adventures = () => [...new Set(sets.map(({ adventure }) => adventure))].sort(byName);
const scenesOf = (adventure) => sets.filter((set) => set.adventure === adventure).sort((a, b) => byName(a.scene, b.scene));
const setById = (id) => sets.find((set) => String(set.id) === id);

/** Vorhandene Dateien eines Sets nach Bereich, in der Reihenfolge der Auswahl. */
function setFiles({ items }) {
  const files = Object.fromEntries(Object.keys(AREAS).map((area) => [area, []]));
  for (const id of items) {
    const entry = index.get(id);
    if (entry) files[entry.area].push(entry.file);
  }
  return files;
}

/** Sounds starten nur einzeln; mit nur Sounds gibt es nichts gemeinsam zu starten. */
const startable = (files) => files.music.length + files.atmosphere.length + files.ambient.length > 0;

const ownIds = (files) => new Set(Object.values(files).flat().map(({ id }) => id));

/** Eine Szene laeuft, wenn alles Zugehoerige laeuft und nichts Fremdes dazu (Sounds zaehlen nicht). */
function setRuns(files) {
  const own = ownIds(files);
  return startable(files)
    && CHANNELS.every((area) => !files[area].length || engine.current[area])
    && !(files.music.length && engine.musicPaused)
    && files.ambient.every(({ url }) => engine.ambient.has(url))
    && engine.running().every(({ area, file }) => area === 'sounds' || own.has(file.id));
}

/** Startet Musik, Atmosphaere und Ambient der Szene gemeinsam und loest ab, was sonst noch laeuft. */
function startSet(files) {
  const own = ownIds(files);
  for (const { area, file, stop } of engine.running()) {
    // Musik und Atmosphaere loest playTrack selbst ab, damit sie ueberblenden
    if (!own.has(file.id) && !(CHANNELS.includes(area) && files[area].length)) stop();
  }
  if (files.music.length && engine.musicPaused && own.has(engine.current.music?.file.id)) engine.toggleMusicPause();
  for (const area of CHANNELS) {
    if (files[area].length && !own.has(engine.current[area]?.file.id)) engine.playTrack(area, files[area][0], files[area]);
  }
  for (const file of files.ambient) {
    if (!engine.ambient.has(file.url)) engine.toggleAmbient(file, settings.layers[fileKey(file)] ?? 1);
  }
}

function stopSet(files) {
  const own = ownIds(files);
  for (const { file, stop } of engine.running()) if (own.has(file.id)) stop();
}

function toggleSet(set) {
  const files = setFiles(set);
  if (setRuns(files)) stopSet(files); else startSet(files);
}

/** Start-Knopf eines Sets an den Mischer anpassen. */
function markSet(button) {
  const on = setRuns(setFiles(setById(button.dataset.set)));
  button.setAttribute('aria-pressed', String(on));
  button.querySelector('.icon').replaceWith(icon(ICONS[on ? 'stop' : 'play']));
  if (button.classList.contains('launch')) {
    button.setAttribute('aria-label', on ? 'Szene stoppen' : 'Szene starten');
    button.title = on ? 'Szene stoppen' : 'Szene starten';
  }
}

function setsTitle(category) {
  if (category === null) return 'Soundsets';
  if (category === 'new') return 'Neues Soundset';
  if (category === 'edit') return 'Bearbeiten';
  return setById(category)?.scene ?? 'Soundsets';
}

function setsPage(category) {
  if (!library) return waiting();
  if (category === 'new' || category === 'edit') return setEditor(category);
  return category === null ? setsOverview() : setPage(setById(category));
}

function setTools(adventure) {
  const begin = (items) => {
    draft = { id: 0, adventure: adventure ?? '', scene: '', items };
    draft.before = draftState();
    location.hash = '#/sets/new';
  };
  return [
    iconButton('plus', 'Neues Soundset', () => begin([])),
    iconButton('keep', 'Laufendes als Soundset', () => {
      const items = engine.running().map(({ file }) => file.id);
      if (items.length) begin(items); else toast('Gerade läuft nichts, das sich als Soundset speichern lässt.');
    }),
    adventure ? iconButton('edit', 'Abenteuer umbenennen', () => adventureSheet(adventure)) : null,
  ];
}

function setsOverview() {
  const all = adventures();
  if (!all.length) {
    return [bar(null, ...setTools(null)), notice('Noch keine Soundsets.', 'Tippe oben auf das Plus. Stelle für jede Szene deines Abenteuers Musik, Atmosphäre, Ambient und Sounds zusammen. Im Spiel startest du die Szene dann mit einem Tipp.')];
  }
  const chosen = all.includes(settings.adventure) ? settings.adventure : null;
  const chip = (name, text) => h('button', {
    class: 'pick', type: 'button', 'aria-pressed': String(chosen === name), onclick: () => { settings.adventure = name; save(); render(); },
  }, text);
  return [
    bar(all.length > 1 ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Abenteuer' }, chip(null, 'Alle'), ...all.map((name) => chip(name, name))) : h('h2', {}, all[0]),
      ...setTools(chosen ?? (all.length === 1 ? all[0] : null))),
    ...all.filter((name) => chosen === null || name === chosen).flatMap((name) => [
      all.length > 1 ? h('h2', {}, name) : null,
      h('ul', { class: 'list' }, ...scenesOf(name).map((set) => {
        const files = setFiles(set);
        return h('li', { class: 'item', 'data-area': 'sets' },
          h('a', { class: 'row', href: `#/sets/${set.id}` }, h('span', { class: 'text' }, h('strong', {}, set.scene),
            h('small', { class: 'mix' }, ...Object.entries(files).filter(([, list]) => list.length).map(([area, list]) => h('span', {
              'data-area': area, 'aria-label': `${AREAS[area].label}: ${list.length}`,
            }, icon(ICONS[area]), String(list.length)))))),
          startable(files) ? h('button', {
            class: 'side start', type: 'button', 'data-set': set.id, 'aria-label': `Szene ${set.scene} starten oder stoppen`, onclick: () => toggleSet(set),
          }, icon(ICONS.play)) : null);
      })),
    ]),
  ];
}

/** Dateien nach Bereichen nebeneinander bzw. untereinander als Kacheln. */
const board = (files) => h('div', { class: 'board' }, ...Object.entries(files).filter(([, list]) => list.length).map(([area, list]) => h('section', {},
  h('h2', { class: 'area', 'data-area': area }, icon(ICONS[area]), AREAS[area].label),
  h('ul', { class: 'list tiles' }, ...list.map((file) => h('li', { class: 'item', 'data-area': area }, playButton(area, file, list, { withTags: false })))))));

function setPage(set) {
  if (!set) return [notice('Dieses Soundset gibt es nicht mehr.', 'Gehe zurück zu den Soundsets.')];
  const files = setFiles(set);
  const missing = set.items.filter((id) => !index.has(id)).length;
  const siblings = scenesOf(set.adventure);
  preload(files.sounds);
  return [
    bar(h('div', { class: 'scene' }, startable(files) ? h('button', { class: 'launch', type: 'button', 'data-set': set.id, onclick: () => toggleSet(set) }, icon(ICONS.play)) : null,
      h('span', { class: 'muted' }, set.adventure)),
    iconButton('edit', 'Soundset bearbeiten', () => {
      draft = { ...set, items: [...set.items] };
      draft.before = draftState();
      location.hash = '#/sets/edit';
    })),
    siblings.length > 1 ? h('nav', { class: 'chips', 'aria-label': 'Szenen' }, ...siblings.map(({ id, scene }) => h('a', {
      class: 'pick', href: `#/sets/${id}`, 'aria-current': id === set.id ? 'page' : null,
    }, scene))) : null,
    board(files),
    missing ? h('p', { class: 'muted' }, `${count(missing, ['Datei fehlt', 'Dateien fehlen'])} auf dem Server (umbenannt, verschoben oder gelöscht).`) : null,
  ];
}

// --- Soundset zusammenstellen ---

const draftState = () => JSON.stringify([draft.adventure, draft.scene, draft.items]);
const draftChanged = () => draft !== null && draftState() !== draft.before;
const picker = { area: 'music', text: '' };

function setEditor(category) {
  if (!draft || (category === 'edit') !== (draft.id !== 0)) {
    if (category === 'edit') return [notice('Hier ist nichts in Bearbeitung.', 'Öffne ein Soundset und wähle „Soundset bearbeiten“.')];
    draft = { id: 0, adventure: '', scene: '', items: [] };
    draft.before = draftState();
  }
  const known = adventures();
  const chips = known.map((name) => h('button', { class: 'pick', type: 'button', onclick: () => { draft.adventure = adventure.value = name; mark(); } }, name));
  const mark = () => chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(known[i] === draft.adventure)));
  const adventure = h('input', { type: 'text', class: 'field', maxlength: 60, value: draft.adventure, placeholder: 'z. B. Fluch des Moores', autocomplete: 'off', oninput: () => { draft.adventure = adventure.value; mark(); } });
  const scene = h('input', { type: 'text', class: 'field', maxlength: 60, value: draft.scene, placeholder: 'z. B. Ankunft im Dorf', autocomplete: 'off', oninput: () => { draft.scene = scene.value; } });
  mark();

  const list = h('div', {});
  const tabs = Object.keys(AREAS).map((area) => h('button', { type: 'button', 'data-area': area, onclick: () => { picker.area = area; showTabs(); showFiles(); } }));
  const showTabs = () => Object.keys(AREAS).forEach((area, i) => {
    const number = draft.items.filter((id) => index.get(id)?.area === area).length;
    tabs[i].setAttribute('aria-pressed', String(picker.area === area));
    tabs[i].setAttribute('aria-label', `${AREAS[area].label}, ${number} ausgewählt`);
    tabs[i].replaceChildren(icon(ICONS[area]), ...(number ? [h('small', {}, String(number))] : []));
  });
  const heading = h('h3', { class: 'area' });
  const showFiles = () => {
    const { area } = picker;
    heading.dataset.area = area;
    heading.textContent = AREAS[area].label;
    const matches = fileMatcher(picker.text);
    const groups = [{ name: '', files: library[area].files }, ...library[area].categories]
      .map(({ name, files }) => ({ name, files: files.filter((file) => matches(file, name)) })).filter(({ files }) => files.length);
    list.replaceChildren(...(groups.length ? groups.flatMap(({ name, files }) => [
      h('h3', {}, name || 'Ohne Kategorie'),
      h('ul', { class: 'list' }, ...files.map((file) => h('li', { class: 'item', 'data-area': area },
        h('label', { class: 'row' },
          h('input', { type: 'checkbox', checked: draft.items.includes(file.id), onchange: () => {
            draft.items = draft.items.includes(file.id) ? draft.items.filter((id) => id !== file.id) : [...draft.items, file.id];
            showTabs();
          } }),
          h('span', { class: 'text' }, h('strong', {}, file.title), file.tags.length ? h('small', {}, file.tags.join(', ')) : null)),
        h('button', { class: 'side listen', type: 'button', 'data-listen': file.id, 'data-area': area, 'aria-label': `${file.title} anhören oder stoppen`, onclick: () => press(area, file, [file]) }, icon(ICONS.play))))),
    ]) : [h('p', { class: 'muted' }, picker.text ? 'Nichts gefunden.' : 'In diesem Bereich gibt es noch keine Dateien.')]));
    refresh();
  };
  const filter = h('input', { type: 'search', class: 'field', value: picker.text, placeholder: 'Titel, Schlagwort oder Kategorie', 'aria-label': 'Dateien filtern', autocomplete: 'off', oninput: () => { picker.text = filter.value; showFiles(); } });
  showTabs();
  showFiles();

  const missing = draft.items.filter((id) => !index.has(id));
  return [
    bar(h('span', { class: 'muted' }, 'Speichern oben rechts'),
      draft.id ? iconButton('trash', 'Soundset löschen', deleteSetSheet, { kind: 'danger' }) : null,
      iconButton('close', 'Abbrechen, ohne zu speichern', () => {
        const { id } = draft;
        draft = null;
        location.hash = id ? `#/sets/${id}` : '#/sets';
      })),
    h('div', { class: 'stack' },
      h('label', {}, 'Abenteuer', adventure),
      known.length ? h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'Vorhandene Abenteuer' }, ...chips) : null,
      h('label', {}, 'Szene', scene)),
    h('h2', {}, 'Dateien auswählen'),
    h('div', { class: 'segmented areas', role: 'group', 'aria-label': 'Bereich' }, ...tabs),
    heading, filter, list,
    missing.length ? h('p', { class: 'muted' }, `${count(missing.length, ['ausgewählte Datei fehlt', 'ausgewählte Dateien fehlen'])} auf dem Server. `,
      h('button', { class: 'btn', type: 'button', onclick: () => { draft.items = draft.items.filter((id) => index.has(id)); render(); } }, 'Aus der Auswahl nehmen')) : null,
  ];
}

async function saveDraft() {
  const button = $('save');
  button.disabled = true;
  try {
    const { id, adventure, scene, items } = draft;
    const answer = await api('set-save', { id, adventure, scene, items });
    sets = answer.sets;
    draft = null;
    location.hash = `#/sets/${answer.id}`;
  } catch (error) { toast(error.message); }
  button.disabled = false;
}

function deleteSetSheet() {
  const { id } = draft;
  const { adventure, scene, items } = setById(String(id));
  const message = h('p', { class: 'error', role: 'alert' });
  openSheet(`„${scene}“ löschen?`, [
    h('p', {}, 'Nur die Zusammenstellung verschwindet. Die Audiodateien bleiben.'), message,
    h('button', { class: 'btn danger', type: 'button', onclick: async () => {
      try {
        ({ sets } = await api('set-delete', { id }));
        draft = null;
        $('sheet').close();
        location.hash = '#/sets';
        toast(`Soundset „${scene}“ gelöscht.`, 'Rückgängig', async () => {
          try { ({ sets } = await api('set-save', { adventure, scene, items })); render(); } catch (error) { toast(error.message); }
        });
      } catch (error) { message.textContent = error.message; }
    } }, 'Löschen'),
  ], null, 'Abbrechen');
}

function adventureSheet(from) {
  const name = h('input', { type: 'text', class: 'field', maxlength: 60, value: from, autocomplete: 'off', required: true });
  openSheet('Abenteuer umbenennen', [accountForm([['Name', name]], 'Umbenennen', async () => {
    ({ sets } = await api('adventure-rename', { from, to: name.value }));
    if (settings.adventure === from) settings.adventure = name.value.trim();
    save();
    $('sheet').close();
    render();
  })], null, 'Abbrechen');
}

function openSheet(title, content, onclose, closeLabel = 'Fertig') { // closeLabel: was das Kreuz bzw. der Haken bedeutet
  const sheet = $('sheet');
  sheet.replaceChildren(
    h('div', { class: 'bar' }, h('h2', { id: 'sheet-title' }, title),
      iconButton(closeLabel === 'Fertig' ? 'check' : 'close', closeLabel, () => sheet.close(), { kind: closeLabel === 'Fertig' ? 'on' : '' })),
    ...content.filter(Boolean),
  );
  sheet.onclose = () => {
    if (!sheet.open) sheet.replaceChildren(); // keine Passwoerter im Hintergrund stehen lassen
    onclose?.();
  };
  sheet.onclick = (event) => { if (event.target === sheet) sheet.close(); }; // Tipp daneben schliesst
  if (!sheet.open) sheet.showModal();
}

/** Eingabezeile fuer Kategorienamen; meldet leere und doppelte Namen direkt am Feld. */
function nameForm(value, label, onsubmit) { // Plus zum Anlegen, Haken zum Umbenennen
  const input = h('input', { type: 'text', maxlength: 40, value, placeholder: 'z. B. Taverne', 'aria-label': 'Name der Kategorie', autocomplete: 'off' });
  input.addEventListener('input', () => input.setCustomValidity(''));
  return h('form', { class: 'name', onsubmit: (event) => {
    event.preventDefault();
    const name = input.value.trim();
    const taken = settings.scenes.some((other) => other !== value && other.toLowerCase() === name.toLowerCase());
    if (!name || taken) {
      input.setCustomValidity(name ? 'Diese Kategorie gibt es schon.' : 'Bitte einen Namen eingeben.');
      input.reportValidity();
      return;
    }
    onsubmit(name);
  } }, input, iconButton(value ? 'check' : 'plus', label, null, { type: 'submit' }));
}

function favoriteSheet(file, onclose) {
  const key = fileKey(file);
  const { area } = index.get(key);
  const redraw = () => favoriteSheet(file, onclose);
  const undo = snapshot();
  const assigned = settings.favorites[key];
  const looped = h('input', {
    type: 'checkbox', role: 'switch', checked: engine.loops(area, file),
    onchange: () => { engine.setLoop(file, looped.checked); save(); syncLoop(file); },
  });
  openSheet(file.title, [
    settings.scenes.length ? h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'Kategorien zuordnen' }, ...settings.scenes.map((name) => h('button', {
      class: 'pick', type: 'button', 'aria-pressed': String(assigned.includes(name)),
      onclick: ({ currentTarget }) => {
        const list = settings.favorites[key];
        const on = !list.includes(name);
        settings.favorites[key] = on ? [...list, name] : list.filter((other) => other !== name);
        currentTarget.setAttribute('aria-pressed', String(on));
        save();
      },
    }, name))) : h('p', { class: 'muted' }, 'Lege eine Kategorie an, zum Beispiel für eine Szene des Abends.'),
    nameForm('', 'Anlegen', (name) => {
      settings.scenes.push(name);
      settings.favorites[key] = [...settings.favorites[key], name];
      save();
      redraw();
    }),
    CHANNELS.includes(area) ? null : h('label', { class: 'check' }, h('span', {}, 'In Schleife abspielen'), looped),
    h('button', { class: 'btn danger', type: 'button', onclick: () => {
      delete settings.favorites[key];
      save();
      $('sheet').close();
      toast(`„${file.title}“ ist kein Favorit mehr.`, 'Rückgängig', undo);
    } }, 'Aus Favoriten entfernen'),
  ], onclose);
}

function sceneSheet(scene) {
  const undo = snapshot();
  const finish = () => { save(); $('sheet').close(); render(); };
  openSheet(scene === null ? 'Neue Kategorie' : 'Kategorie bearbeiten', [
    nameForm(scene ?? '', scene === null ? 'Anlegen' : 'Umbenennen', (name) => {
      if (scene === null) settings.scenes.push(name);
      else {
        settings.scenes = settings.scenes.map((other) => (other === scene ? name : other));
        for (const [key, list] of Object.entries(settings.favorites)) settings.favorites[key] = list.map((other) => (other === scene ? name : other));
      }
      settings.scene = name;
      finish();
    }),
    scene === null ? null : h('button', { class: 'btn danger', type: 'button', onclick: () => {
      settings.scenes = settings.scenes.filter((other) => other !== scene);
      for (const [key, list] of Object.entries(settings.favorites)) settings.favorites[key] = list.filter((other) => other !== scene);
      settings.scene = null;
      finish();
      toast(`Kategorie „${scene}“ gelöscht. Die Dateien bleiben Favoriten.`, 'Rückgängig', undo);
    } }, 'Kategorie löschen'),
  ]);
}

// --- Suche nach Titel, Schlagwort und Kategorie ---

const search = { text: '', tags: new Set() };

/** Ein Suchwort: "*" steht fuer beliebig viele Zeichen, "?" fuer genau eines, sonst Teiltreffer. */
function wordPattern(word) {
  const wild = /[*?]/.test(word);
  const body = word.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(wild ? `^${body}$` : body, 'iu');
}

/** Prueft Dateien gegen einen Suchtext: jedes Wort muss in Titel, Schlagwort oder Kategorie vorkommen. */
function fileMatcher(text) {
  const patterns = text.normalize('NFC').split(/\s+/).filter(Boolean).map(wordPattern);
  return (file, category) => {
    const words = [file.title, ...file.title.split(/\s+/), ...file.tags, category].map((word) => word.normalize('NFC'));
    return patterns.every((pattern) => words.some((word) => pattern.test(word)));
  };
}

function findFiles() {
  if (!search.text.trim() && !search.tags.size) return null;
  const matches = fileMatcher(search.text);
  return Object.entries(library).flatMap(([area, { files, categories }]) => [{ name: '', files }, ...categories]
    .flatMap(({ name, files: inside }) => inside
      .filter((file) => [...search.tags].every((tag) => file.tags.includes(tag)) && matches(file, name))
      .map((file) => ({ area, file }))));
}

function allTags() {
  const counts = new Map();
  for (const { file } of index.values()) for (const tag of file.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b, 'de'));
}

function searchPage() {
  if (!library) return waiting();
  const tags = allTags();
  for (const tag of search.tags) if (!tags.includes(tag)) search.tags.delete(tag);
  const results = h('div', { role: 'region', 'aria-label': 'Treffer' });
  const show = () => {
    const found = findFiles();
    const groups = Object.keys(AREAS).map((area) => [area, (found ?? []).filter((hit) => hit.area === area).map(({ file }) => file)]).filter(([, files]) => files.length);
    results.replaceChildren(...(found?.length ? [h('p', { class: 'muted', role: 'status' }, count(found.length, ['Treffer', 'Treffer'])),
      h('div', {}, ...groups.map(([area, files]) => h('section', {}, h('h2', { class: 'area', 'data-area': area }, icon(ICONS[area]), AREAS[area].label), fileList(area, files))))]
      : [found ? notice('Nichts gefunden.', 'Versuche ein kürzeres Wort oder weniger Schlagworte.')
        : h('p', { class: 'muted' }, 'Suche nach Titel, Schlagwort oder Kategorie. * steht für beliebig viele Zeichen, ? für genau eines.')]));
    refresh();
  };
  const input = h('input', {
    type: 'search', class: 'field', value: search.text, placeholder: 'z. B. Wald', 'aria-label': 'Suchbegriff', autocomplete: 'off', enterkeyhint: 'search',
    oninput: () => { search.text = input.value; show(); },
  });
  show();
  setTimeout(() => { if (input.isConnected && !search.text && !search.tags.size) input.focus(); });
  return [input, tags.length ? h('div', { class: 'chips', role: 'group', 'aria-label': 'Schlagworte' }, ...tags.map((tag) => h('button', {
    class: 'pick', type: 'button', 'aria-pressed': String(search.tags.has(tag)),
    onclick: ({ currentTarget }) => {
      if (!search.tags.delete(tag)) search.tags.add(tag);
      currentTarget.setAttribute('aria-pressed', String(search.tags.has(tag)));
      show();
    },
  }, tag))) : null, results];
}

// --- Dateien verwalten (nur Admin; der Server prueft das noch einmal) ---

function adminTools(area, category, files) {
  if (!isAdmin()) return [];
  if (!managing) {
    return [
      iconButton('upload', 'Dateien hochladen', () => uploadSheet(area, category)),
      files.length ? iconButton('select', 'Dateien verwalten', () => { managing = new Set(); render(); }) : null,
    ];
  }
  const all = managing.size === files.length;
  const number = managing.size;
  return [
    iconButton('all', all ? 'Keine auswählen' : 'Alle auswählen', () => { managing = all ? new Set() : new Set(files.map(fileKey)); redrawKeepingScroll(); }),
    iconButton('tag', 'Schlagworte', () => tagSheet([...managing]), { disabled: !number }),
    iconButton('trash', `Löschen (${number})`, () => deleteSheet([...managing]), { disabled: !number, number, kind: 'danger' }),
    iconButton('check', 'Fertig', () => { managing = null; render(); }, { kind: 'on' }),
  ];
}

function redrawKeepingScroll() {
  const { scrollY } = window;
  render();
  window.scrollTo(0, scrollY);
}

function manageList(area, files) {
  return h('ul', { class: 'list' }, ...files.map((file) => h('li', { class: 'item', 'data-area': area },
    h('label', { class: 'row' },
      h('input', {
        type: 'checkbox', checked: managing.has(file.id),
        onchange: () => { if (!managing.delete(file.id)) managing.add(file.id); redrawKeepingScroll(); },
      }),
      h('span', { class: 'text' }, h('strong', {}, file.title), h('small', {}, file.tags.join(', ') || 'keine Schlagworte'))))));
}

const byIds = (ids) => ids.map((id) => index.get(id)?.file).filter(Boolean);

function tagSheet(ids) {
  const files = byIds(ids);
  const message = h('p', { class: 'error', role: 'alert' });
  const change = async (tag, on) => {
    try {
      await api('tags', { ids, add: on ? [tag] : [], remove: on ? [] : [tag] });
      await loadLibrary();
      redrawKeepingScroll();
      tagSheet(ids);
    } catch (error) { message.textContent = error.message; }
  };
  const input = h('input', { type: 'text', maxlength: 40, placeholder: 'z. B. wald', 'aria-label': 'Neues Schlagwort', autocomplete: 'off', autocapitalize: 'none' });
  openSheet(files.length === 1 ? files[0].title : `Schlagworte für ${files.length} Dateien`, [
    allTags().length ? h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'Schlagworte' }, ...allTags().map((tag) => {
      const on = files.every((file) => file.tags.includes(tag));
      return h('button', { class: 'pick', type: 'button', 'aria-pressed': String(on), onclick: () => change(tag, !on) }, tag);
    })) : null,
    h('form', { class: 'name', onsubmit: (event) => { event.preventDefault(); if (input.value.trim()) change(input.value.trim(), true); } },
      input, iconButton('plus', 'Hinzufügen', null, { type: 'submit' })),
    message,
  ]);
}

function deleteSheet(ids) {
  const files = byIds(ids);
  const message = h('p', { class: 'error', role: 'alert' });
  openSheet(files.length === 1 ? `„${files[0].title}“ löschen?` : `${files.length} Dateien löschen?`, [
    h('p', {}, 'Sie verschwinden für alle Benutzer. Auf dem Server bleiben sie noch mindestens 30 Tage im Papierkorb.'),
    message,
    h('button', { class: 'btn danger', type: 'button', onclick: async () => {
      try {
        const { batch, count: number } = await api('delete', { ids });
        engine.running().filter(({ file }) => ids.includes(file.id)).forEach(({ stop }) => stop());
        managing = null;
        $('sheet').close();
        await loadLibrary();
        render();
        toast(`${count(number, ['Datei', 'Dateien'])} gelöscht.`, 'Rückgängig', async () => {
          try {
            const { count: back } = await api('restore', { batch });
            await loadLibrary();
            render();
            toast(`${count(back, ['Datei', 'Dateien'])} wiederhergestellt.`);
          } catch (error) { toast(error.message); }
        });
      } catch (error) { message.textContent = error.message; }
    } }, 'Löschen'),
  ], null, 'Abbrechen');
}

let uploads = 0; // laufende Uploads, schuetzt vor versehentlichem Schliessen

/** Laedt eine Datei in Teilstuecken hoch, damit weder Servergrenzen noch kurze Funkloecher stoeren. */
async function uploadFile(file, area, category, onprogress) {
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  let received = 0;
  let failures = 0;
  while (true) {
    const query = new URLSearchParams({
      do: 'upload', id, offset: received, total: file.size, area, category, name: file.name.normalize('NFC'),
    });
    let response;
    try {
      response = await fetch(`api/action.php?${query}`, {
        method: 'POST', headers: { 'X-RSB': '1', 'Content-Type': 'application/octet-stream' }, body: file.slice(received, received + session.chunk),
      });
    } catch {
      failures += 1;
      if (failures > 4) throw new Error('Verbindung abgebrochen');
      await new Promise((resolve) => setTimeout(resolve, failures * 1500));
      continue;
    }
    const answer = await readAnswer(response);
    if (answer.done) return answer.id;
    failures = answer.received > received ? 0 : failures + 1;
    if (failures > 4) throw new Error('Der Server nimmt die Datei nicht an');
    received = answer.received;
    onprogress(received / file.size);
  }
}

function uploadSheet(area, category) {
  const names = library[area].categories.map(({ name }) => name);
  const message = h('p', { class: 'error', role: 'alert' });
  const target = h('input', { type: 'text', class: 'field', maxlength: 60, value: category, placeholder: 'z. B. Dark', autocomplete: 'off', oninput: () => mark() });
  const chips = names.map((name) => h('button', { class: 'pick', type: 'button', onclick: () => { target.value = name; mark(); } }, name));
  const mark = () => chips.forEach((chip, i) => chip.setAttribute('aria-pressed', String(names[i] === target.value.trim())));
  mark();
  const tags = h('input', { type: 'text', class: 'field', placeholder: 'z. B. wald, nacht', autocomplete: 'off', autocapitalize: 'none' });
  const picker = h('input', { type: 'file', class: 'field', multiple: true, accept: '.mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/wav' });
  const list = h('ul', { class: 'uploads' });
  const start = h('button', { class: 'btn primary', type: 'submit' }, 'Hochladen');

  const run = async (event) => {
    event.preventDefault();
    const files = [...picker.files];
    message.textContent = files.length ? '' : 'Wähle zuerst Dateien aus.';
    if (!files.length || start.disabled) return;
    const tagList = tags.value.split(/[,;]/).map((tag) => tag.trim()).filter(Boolean);
    const into = target.value.trim();
    start.disabled = true;
    uploads += 1;
    const rows = files.map((file) => {
      const status = h('span', {}, 'wartet');
      const bar = h('progress', { max: 1, value: 0, 'aria-label': file.name });
      list.append(h('li', {}, h('span', {}, file.name), status, bar));
      return { file, status, bar };
    });
    const ids = [];
    for (const { file, status, bar } of rows) {
      status.textContent = 'lädt …';
      try {
        ids.push(await uploadFile(file, area, into, (part) => { bar.value = part; }));
        bar.value = 1;
        status.textContent = 'fertig';
      } catch (error) {
        bar.hidden = true;
        status.textContent = error.message;
        status.className = 'error';
        if (gate) break; // abgemeldet
      }
    }
    try {
      if (ids.length && tagList.length) await api('tags', { ids, add: tagList });
    } catch (error) { message.textContent = `Hochgeladen, aber ohne Schlagworte: ${error.message}`; }
    uploads -= 1;
    start.disabled = false;
    picker.value = '';
    if (gate) return;
    await loadLibrary();
    redrawKeepingScroll();
    toast(`${ids.length} von ${count(files.length, ['Datei', 'Dateien'])} hochgeladen.`);
  };
  openSheet(`${AREAS[area].label}: Dateien hochladen`, [
    h('form', { class: 'stack', onsubmit: run },
      h('label', {}, 'Dateien (MP3, M4A, WAV)', picker),
      names.length ? h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'Vorhandene Kategorien' }, ...chips) : null,
      h('label', {}, 'Kategorie (vorhandene oder neue)', target),
      h('label', {}, 'Schlagworte (mit Komma getrennt)', tags),
      message, start),
    list,
  ], null, 'Schließen');
}

// --- Anmeldung, Konto, Benutzer ---

const passwordInput = (autocomplete) => h('input', { type: 'password', class: 'field', autocomplete, required: true, minlength: autocomplete === 'new-password' ? 12 : null });

/** Formular mit Fehlerzeile; der Knopf ist waehrend der Anfrage gesperrt. */
function accountForm(fields, label, submit) {
  const message = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { class: 'btn primary', type: 'submit' }, label);
  return h('form', { class: 'stack', onsubmit: async (event) => {
    event.preventDefault();
    button.disabled = true;
    message.textContent = '';
    try { await submit(); } catch (error) { message.textContent = error.message; }
    button.disabled = false;
  } }, ...fields.map(([text, input]) => h('label', {}, text, input)), message, button);
}

async function enter() {
  gate = null;
  if (await loadLibrary() || !gate) render();
}

function loginPage() {
  const name = h('input', { type: 'text', class: 'field', autocomplete: 'username', autocapitalize: 'none', required: true });
  const password = passwordInput('current-password');
  return accountForm([['Name', name], ['Passwort', password]], 'Anmelden', async () => {
    await api('login', { name: name.value, password: password.value });
    await enter();
  });
}

function setupPage() {
  const code = h('input', { type: 'text', class: 'field', autocomplete: 'off', autocapitalize: 'characters', required: true });
  const name = h('input', { type: 'text', class: 'field', autocomplete: 'username', autocapitalize: 'none', required: true });
  const password = passwordInput('new-password');
  return h('div', {},
    h('p', { class: 'muted' }, 'Lege den ersten Admin an. Der Einrichtungscode steht auf dem Server in der Datei rsb_private/config/setup-code.txt.'),
    accountForm([['Einrichtungscode', code], ['Name', name], ['Passwort (mindestens 12 Zeichen)', password]], 'Admin anlegen', async () => {
      await api('setup', { code: code.value, name: name.value, password: password.value });
      await enter();
    }));
}

async function logout() {
  if (syncTimer) pushPrefs();
  try { await api('logout'); } catch (error) { toast(error.message); return; }
  for (const key of await window.caches?.keys() ?? []) await (await caches.open(key)).delete('api/library.php');
  location.hash = '';
  lock('login');
}

function passwordSheet() {
  const old = passwordInput('current-password');
  const next = passwordInput('new-password');
  openSheet('Passwort ändern', [accountForm([['Bisheriges Passwort', old], ['Neues Passwort (mindestens 12 Zeichen)', next]], 'Ändern', async () => {
    await api('password', { old: old.value, password: next.value });
    $('sheet').close();
    toast('Passwort geändert. Auf anderen Geräten musst du dich neu anmelden.');
  })], null, 'Abbrechen');
}

const roleName = (role) => (role === 'admin' ? 'Admin' : 'Benutzer');

function usersPage() {
  if (!library) return waiting();
  if (!isAdmin()) return [notice('Nur für Admins.', 'Benutzer verwalten kann nur ein Admin.')];
  const list = h('ul', { class: 'list' });
  const show = ({ users }) => list.replaceChildren(...users.map((user) => h('li', {},
    h('button', { class: 'row', type: 'button', onclick: () => userSheet(user, show) },
      h('span', { class: 'text' }, h('strong', {}, user.name), h('small', {}, roleName(user.role) + (user.id === session.user.id ? ', das bist du' : ''))),
      icon(ICONS.chevron)))));
  api('users').then(show).catch((error) => list.replaceChildren(notice('Die Liste konnte nicht geladen werden.', error.message)));
  return [
    bar(null, iconButton('plus', 'Benutzer anlegen', () => userSheet(null, show))),
    h('p', { class: 'muted' }, 'Benutzer können alles abspielen und eigene Favoriten anlegen. Admins können zusätzlich Dateien, Schlagworte und Benutzer verwalten.'),
    list,
  ];
}

function randomPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // ohne leicht verwechselbare Zeichen
  const pick = () => { // gleichverteilt: Werte ausserhalb des Vielfachen verwerfen
    let value;
    do { [value] = crypto.getRandomValues(new Uint8Array(1)); } while (value >= 248);
    return letters[value % letters.length];
  };
  return Array.from({ length: 4 }, () => Array.from({ length: 4 }, pick).join('')).join('-');
}

function userSheet(user, show) {
  const own = user?.id === session.user.id;
  const name = h('input', { type: 'text', class: 'field', value: user?.name ?? '', autocomplete: 'off', autocapitalize: 'none', required: true });
  const role = h('select', { class: 'field' }, ...['user', 'admin'].map((value) => h('option', { value, selected: value === user?.role }, roleName(value))));
  const password = h('input', { type: 'text', class: 'field', value: user ? '' : randomPassword(), autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', required: !user, minlength: 12 });
  const done = (answer) => { $('sheet').close(); show(answer); };
  const form = accountForm([['Name', name], ['Rolle', role],
    ...(own ? [] : [[user ? 'Neues Passwort (leer lassen, um es zu behalten)' : 'Startpasswort (notieren und weitergeben)', password]])], user ? 'Speichern' : 'Anlegen', async () => {
    done(await api(user ? 'user-update' : 'user-create', { id: user?.id, name: name.value, role: role.value, password: own ? '' : password.value }));
    if (own) { await loadLibrary(); render(); }
  });
  const message = h('p', { class: 'error', role: 'alert' });
  const remove = h('button', { class: 'btn danger', type: 'button', onclick: async () => {
    if (!remove.dataset.sure) {
      remove.dataset.sure = 'yes';
      remove.textContent = `${user.name} mit allen Favoriten wirklich löschen?`;
      return;
    }
    try { done(await api('user-delete', { id: user.id })); } catch (error) { message.textContent = error.message; }
  } }, 'Benutzer löschen');
  openSheet(user ? 'Benutzer bearbeiten' : 'Benutzer anlegen', [form, ...(user && !own ? [message, remove] : [])], null, 'Abbrechen');
}

// --- Einstellungen ---

function segmented(label, key, options, onchange, { target = settings, compact = false } = {}) {
  const buttons = options.map(([value, text, image]) => h('button', {
    type: 'button', title: text, 'aria-label': text, 'aria-pressed': String(target[key] === value),
    onclick: () => {
      target[key] = value;
      save();
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(options[i][0] === value)));
      onchange?.();
    },
  }, icon(ICONS[image]), compact ? null : h('span', {}, text)));
  return h('div', { class: compact ? 'segmented compact' : 'segmented', role: 'group', 'aria-label': label }, ...buttons);
}

const MODES = [['fade', 'Überblenden', 'fade'], ['cut', 'Sofort wechseln', 'cut']];
const modeSwitch = (onchange, compact) => segmented('Titelwechsel', 'mode', MODES, onchange, { compact });

function slider(label, { value, min = 0, max = 1, step = 0.01, format, oninput, area }) {
  const output = h('output', {}, format(value));
  const input = h('input', {
    type: 'range', min, max, step, value, 'aria-label': label, 'aria-valuetext': format(value),
    oninput: () => {
      const number = Number(input.value);
      output.textContent = format(number);
      input.setAttribute('aria-valuetext', format(number));
      oninput(number);
    },
    onchange: save,
  });
  return h('div', { class: 'slider', 'data-area': area }, h('span', {}, label), output, input);
}

const AFTER = {
  music: [['shuffle', 'Continuous Play', 'shuffle'], ['repeat', 'Wiederholen', 'repeatOne'], ['once', 'Einmal', 'once']],
  atmosphere: [['repeat', 'Wiederholen', 'repeatOne'], ['next', 'Nächster Titel', 'next']],
};
const afterSwitch = (area, onchange, compact) => segmented(`Wenn ein Titel endet: ${AREAS[area].label}`, area, AFTER[area], onchange, { target: settings.afterTrack, compact });

/** Schalter als Icons, dazu in Worten, was gerade eingestellt ist. */
function modeBar(area) {
  const state = h('small', { role: 'status' });
  const nameOf = (options, value) => options.find(([key]) => key === value)?.[1];
  const show = () => { state.textContent = `${nameOf(AFTER[area], settings.afterTrack[area])}, ${nameOf(MODES, settings.mode)}`; };
  show();
  return h('div', { class: 'modes' }, afterSwitch(area, show, true), modeSwitch(show, true), state);
}

/** Erklaert die Icons in den Einstellungen. */
const LEGEND = [
  ['shuffle', 'Continuous Play: zufällig weiter'], ['repeatOne', 'Titel wiederholen'], ['once', 'Nach dem Titel aufhören'], ['next', 'Nächster Titel der Kategorie'],
  ['fade', 'Titel überblenden'], ['cut', 'Titel sofort wechseln'], ['loop', 'Ambient oder Sound in Schleife'], ['favorites', 'Favorit'],
  ['plus', 'Neu anlegen'], ['keep', 'Laufendes als Soundset speichern'], ['edit', 'Bearbeiten'], ['folder', 'Favoriten-Kategorie bearbeiten'], ['check', 'Fertig'],
];
const ADMIN_LEGEND = [['upload', 'Dateien hochladen'], ['select', 'Dateien verwalten'], ['all', 'Alle auswählen'], ['tag', 'Schlagworte'], ['trash', 'Löschen']];
const legend = () => h('details', { class: 'card legend' }, h('summary', {}, 'Was bedeuten die Symbole?'),
  h('ul', {}, ...[...LEGEND, ...(isAdmin() ? ADMIN_LEGEND : [])].map(([name, text]) => h('li', {}, icon(ICONS[name]), text))));

const percent = (value) => `${Math.round(value * 100)} %`;

function settingsPage() {
  const volume = (name, label) => slider(label, {
    value: settings.volumes[name], format: percent, area: name,
    oninput: (value) => engine.setVolume(name, value),
  });
  const duration = slider('Dauer der Überblendung', {
    value: settings.fadeSeconds, min: 1, max: 15, step: 1,
    format: (value) => count(value, ['Sekunde', 'Sekunden']),
    oninput: (value) => { settings.fadeSeconds = value; },
  });
  const syncDuration = () => { duration.hidden = settings.mode !== 'fade'; };
  syncDuration();
  const awake = h('input', {
    type: 'checkbox', role: 'switch', checked: settings.wakeLock,
    onchange: () => { settings.wakeLock = awake.checked; save(); keepAwake(); },
  });
  return [
    h('h2', {}, 'Lautstärke'),
    h('div', { class: 'card' }, volume('master', 'Gesamt'), volume('music', 'Musik'), volume('atmosphere', 'Atmosphäre'), volume('ambient', 'Ambient'), volume('sounds', 'Sounds')),
    h('div', { 'data-layers': true }),
    h('h2', {}, 'Titelwechsel bei Musik und Atmosphäre'),
    h('div', { class: 'card' }, modeSwitch(syncDuration), duration),
    ...CHANNELS.flatMap((area) => [
      h('h2', {}, `Wenn ein Titel endet: ${AREAS[area].label}`),
      h('div', { class: 'card' }, afterSwitch(area)),
    ]),
    h('h2', {}, 'Hilfe'),
    legend(),
    h('h2', {}, 'Gerät und Dateien'),
    h('div', { class: 'card' },
      h('label', { class: 'check' }, h('span', {}, 'Bildschirm anlassen, solange etwas läuft'), awake),
      h('button', { class: 'btn', type: 'button', onclick: reload }, 'Dateien neu einlesen')),
    h('h2', {}, 'Konto'),
    h('div', { class: 'card' },
      h('p', {}, `Angemeldet als ${session?.user.name} (${isAdmin() ? 'Admin' : 'Benutzer'})`),
      isAdmin() ? h('a', { class: 'btn', href: '#/users' }, 'Benutzer verwalten') : null,
      h('button', { class: 'btn', type: 'button', onclick: passwordSheet }, 'Passwort ändern'),
      h('button', { class: 'btn', type: 'button', onclick: logout }, 'Abmelden')),
    h('p', { class: 'muted' }, `Version ${VERSION}`),
  ];
}

/** Einzelregler fuer laufende Ambient-Schichten; nur neu bauen, wenn sich die Schichten aendern. */
function renderLayers() {
  const box = $('layers');
  if (!box) return;
  const layers = [...engine.ambient.values()];
  const key = layers.map(({ file }) => file.url).join('|');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.replaceChildren(...(layers.length ? [
    h('h2', {}, 'Laufende Ambient-Klänge'),
    h('div', { class: 'card' }, ...layers.map(({ file, level }) => slider(file.title, {
      value: level, format: percent, area: 'ambient',
      oninput: (value) => { engine.setLayerLevel(file.url, value); settings.layers[fileKey(file)] = value; },
    }))),
  ] : []));
}

async function reload() {
  const ok = await loadLibrary();
  if (gate) return;
  if (route().area !== 'settings') render();
  const total = ok && Object.values(library).reduce((sum, { files, categories }) => sum + files.length
    + categories.reduce((inner, category) => inner + category.files.length, 0), 0);
  toast(ok ? `${count(total, ['Datei', 'Dateien'])} gefunden.` : 'Der Server ist nicht erreichbar. Die bisherige Liste bleibt.');
}

// --- Anzeige an den Mischer anpassen ---

function refresh() {
  const running = engine.running();
  const ids = new Set(running.map(({ file }) => file.id));
  const { area } = route();

  for (const row of main.querySelectorAll('[data-id]')) {
    const { area: kind, id } = row.dataset;
    const on = ids.has(id);
    row.classList.toggle('on', on);
    if (!editing) row.setAttribute('aria-pressed', String(on));
    else row.removeAttribute('aria-pressed');
    const wanted = on && !editing ? 'stop' : kind;
    if ((row.dataset.icon ?? kind) !== wanted) {
      row.dataset.icon = wanted;
      row.querySelector('.icon').replaceWith(icon(ICONS[wanted]));
    }
  }
  for (const tab of document.querySelectorAll('[data-tab]')) {
    const number = running.filter((entry) => entry.area === tab.dataset.tab).length;
    if (number) tab.dataset.running = number;
    else delete tab.dataset.running;
  }
  for (const row of main.querySelectorAll('[data-category]')) {
    const files = library[area].categories.find(({ name }) => name === row.dataset.category).files;
    row.querySelector('.badge').hidden = !files.some(({ id }) => ids.has(id));
  }
  for (const el of main.querySelectorAll('[data-set]')) markSet(el);
  for (const el of main.querySelectorAll('[data-listen]')) {
    const on = ids.has(el.dataset.listen);
    if (el.getAttribute('aria-pressed') === String(on)) continue;
    el.setAttribute('aria-pressed', String(on));
    el.querySelector('.icon').replaceWith(icon(ICONS[on ? 'stop' : 'play']));
  }
  $('player').classList.toggle('empty', !running.length);
  $('running').replaceChildren(...running.filter((entry) => entry.area !== 'music').map(({ area: from, file, stop }) => h('button', {
    class: 'chip', type: 'button', 'data-area': from, 'aria-label': `${file.title} stoppen`, onclick: stop,
  }, icon(ICONS[from]), h('span', {}, file.title), icon(ICONS.close))));
  renderNow();
  renderLayers();
  keepAwake();
}

// --- Musikzeile in der Leiste: Titel, Spielzeit, Pause ---

const clock = (seconds) => {
  const whole = Math.max(0, Math.floor(seconds));
  const rest = String(whole % 60).padStart(2, '0');
  return whole < 3600 ? `${Math.floor(whole / 60)}:${rest}` : `${Math.floor(whole / 3600)}:${String(Math.floor(whole / 60) % 60).padStart(2, '0')}:${rest}`;
};

let clockTimer = null;

function renderNow() {
  const deck = engine.current.music;
  $('now').hidden = !deck;
  if (!deck) {
    clearInterval(clockTimer);
    clockTimer = null;
    return;
  }
  $('now-title').textContent = deck.file.title;
  $('now-stop').setAttribute('aria-label', `${deck.file.title} stoppen`);
  $('pause').setAttribute('aria-label', engine.musicPaused ? 'Musik weiterspielen' : 'Musik anhalten');
  $('pause').replaceChildren(icon(ICONS[engine.musicPaused ? 'play' : 'pause']));
  tickClock();
  clockTimer ??= setInterval(tickClock, 500);
}

function tickClock() {
  const deck = engine.current.music;
  if (!deck) return;
  const { elapsed, duration } = deck.times();
  const known = Number.isFinite(duration);
  $('now-elapsed').textContent = clock(elapsed);
  $('now-left').textContent = known ? `noch ${clock(Math.ceil(duration) - Math.floor(elapsed))}` : 'lädt …';
  $('now-bar').value = known && duration > 0 ? elapsed / duration : 0;
}

// --- Bildschirm wach halten ---

let wakeLock = null;
let wakePending = false;
async function keepAwake() {
  const wanted = () => settings.wakeLock && document.visibilityState === 'visible' && engine.running().length > 0;
  if (!('wakeLock' in navigator) || wakePending) return;
  if (!wanted()) { wakeLock?.release(); wakeLock = null; return; }
  if (wakeLock && !wakeLock.released) return;
  wakePending = true;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch { wakeLock = null; }
  wakePending = false;
  if (wakeLock && !wanted()) keepAwake();
}

// --- Start ---

engine.addEventListener('change', refresh);
engine.addEventListener('failed', ({ detail }) => toast(`„${detail.title}“ lässt sich nicht abspielen. Prüfe Verbindung und Datei.`));
$('volume').addEventListener('input', ({ target }) => {
  engine.setVolume(target.dataset.area, Number(target.value));
  target.setAttribute('aria-valuetext', percent(settings.volumes[target.dataset.area]));
});
$('volume').addEventListener('change', save);
$('pause').addEventListener('click', () => engine.toggleMusicPause());
$('now-stop').addEventListener('click', () => engine.stopTrack('music'));
$('save').addEventListener('click', saveDraft);
$('stop-all').addEventListener('click', () => engine.stopAll());
$('back').addEventListener('click', () => {
  const { area, category } = route();
  if (area === 'sets' && category === 'edit') { location.hash = `#/sets/${draft?.id ?? ''}`; return; }
  location.hash = `#/${category !== null ? area : area === 'users' ? 'settings' : lastPage}`;
});
window.addEventListener('hashchange', () => { managing = null; render(); });
window.addEventListener('pagehide', () => { if (syncTimer) pushPrefs(); });
window.addEventListener('beforeunload', (event) => { if (uploads > 0 || draftChanged()) event.preventDefault(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { engine.resume(); keepAwake(); }
});
document.addEventListener('click', () => {
  const first = !engine.ctx;
  engine.unlock();
  if (first && preloadFiles.length) preload(preloadFiles);
}, { capture: true });

if (location.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(location.hostname)) location.protocol = 'https:';
render();
loadLibrary().then(() => { if (!gate) render(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register(`service-worker.js?v=${encodeURIComponent(VERSION)}`).catch(() => {});

export { engine, settings, library }; // fuer die automatischen Tests
