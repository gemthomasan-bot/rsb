import { Engine, fileKey } from './engine.js';

const VERSION = document.body.dataset.version;
const STORE = 'rsb-settings';
const AREAS = {
  atmosphere: { label: 'Atmosphäre', item: ['Titel', 'Titel'] },
  ambient: { label: 'Ambient', item: ['Klang', 'Klänge'] },
  sounds: { label: 'Sounds', item: ['Sound', 'Sounds'] },
};
const PRELOAD_LIMIT = 6e6; // Bytes, die beim Oeffnen einer Sound-Kategorie vorgeladen werden

const $ = (name) => document.querySelector(`[data-${name}]`);
const main = $('main');

// --- Einstellungen, bleiben auf dem Geraet ---

const settings = {
  volumes: { master: 0.9, atmosphere: 0.8, ambient: 0.7, sounds: 0.9 },
  mode: 'fade', fadeSeconds: 4, afterTrack: 'repeat', wakeLock: true, layers: {}, loops: {},
  favorites: {}, // Dateischluessel -> Liste eigener Kategorien
  scenes: [], scene: null, // eigene Kategorien und die gerade gewaehlte (null = alle)
};
try {
  const saved = JSON.parse(localStorage.getItem(STORE)) ?? {};
  Object.assign(settings, saved, { volumes: { ...settings.volumes, ...saved.volumes } });
} catch { /* unlesbar oder gesperrt: Standardwerte */ }
const save = () => {
  try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch { /* privater Modus */ }
};

const engine = new Engine(settings);
let library = null;
let index = new Map(); // Dateischluessel -> { area, file }
let editing = false;    // Favoriten bearbeiten
let loadError = false;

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
  close: '<path d="M7 7l10 10M17 7L7 17"/>',
};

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
    const response = await fetch('api/library.php');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    library = await response.json();
    index = new Map(Object.entries(library).flatMap(([area, { files, categories }]) => [...files, ...categories.flatMap((c) => c.files)]
      .map((file) => [fileKey(file), { area, file }])));
    loadError = false;
  } catch {
    loadError = true;
  }
  return !loadError;
}

// --- Seiten ---

function route() {
  const [area, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  let category = null;
  try { category = rest.length ? decodeURIComponent(rest.join('/')) : null; } catch { /* kaputte Adresse */ }
  if (AREAS[area]) return { area, category };
  if (area === 'settings' || area === 'favorites') return { area, category: null };
  return { area: Object.keys(settings.favorites).length ? 'favorites' : 'atmosphere', category: null };
}

function render() {
  const { area, category } = route();
  const inCategory = category !== null;
  if (area !== 'favorites') editing = false;
  $('title').textContent = inCategory ? category : AREAS[area]?.label ?? (area === 'settings' ? 'Einstellungen' : 'Favoriten');
  $('back').hidden = !inCategory;
  for (const tab of document.querySelectorAll('[data-tab]')) {
    if (tab.dataset.tab === area) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  main.dataset.area = area;
  const page = { settings: settingsPage, favorites: favoritesPage }[area] ?? (() => areaPage(area, category));
  main.replaceChildren(...page().filter(Boolean));
  window.scrollTo(0, 0);
  refresh();
}

function waiting() {
  return loadError
    ? [notice('Die Dateiliste konnte nicht geladen werden.', 'Prüfe die Verbindung zum Server und versuche es noch einmal.',
      h('button', { class: 'btn', onclick: reload }, 'Erneut laden'))]
    : [h('p', { class: 'muted' }, 'Dateien werden geladen …')];
}

function areaPage(area, categoryName) {
  if (!library) return waiting();
  const { label, item } = AREAS[area];
  const { folder, files, categories } = library[area];
  const page = area === 'atmosphere' ? [modeSwitch()] : [];

  if (categoryName !== null) {
    const category = categories.find(({ name }) => name === categoryName);
    if (!category) return [notice('Diese Kategorie gibt es nicht mehr.', `Gehe zurück zu ${label}.`)];
    if (area === 'sounds') preload(category.files);
    // Direkt zwischen Kategorien springen, ohne den Umweg ueber die Uebersicht
    if (categories.length > 1) {
      page.unshift(h('nav', { class: 'chips', 'aria-label': 'Kategorien' }, ...categories.map(({ name }) => h('a', {
        class: 'pick', href: `#/${area}/${encodeURIComponent(name)}`, 'aria-current': name === categoryName ? 'page' : null,
      }, name))));
    }
    page.push(category.files.length ? fileList(area, category.files)
      : notice('Diese Kategorie ist noch leer.', `Lege MP3-Dateien in den Ordner audio/${folder}/${category.name}.`));
    return page;
  }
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
    page.push(notice('Hier ist noch nichts.', `Lege auf dem Server im Ordner audio/${folder} Unterordner für die Kategorien an und kopiere MP3-Dateien hinein.`));
  }
  return page;
}

const notice = (title, text, action) => h('div', { class: 'notice' }, h('strong', {}, title), h('p', {}, text), action);

/** Startflaeche einer Datei: Icon in der Bereichsfarbe, gefuellt solange sie laeuft. */
function playButton(area, file, files, onclick = () => press(area, file, files)) {
  return h('button', { class: 'row', type: 'button', 'data-url': file.url, 'data-area': area, onclick },
    h('span', { class: 'tile' }, icon(ICONS[area])), h('span', { class: 'text' }, h('strong', {}, file.title)));
}

function fileList(area, files) {
  return h('ul', { class: 'list' }, ...files.map((file) => h('li', { class: 'item', 'data-area': area },
    playButton(area, file, files),
    area === 'atmosphere' ? null : loopButton(area, file),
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
  else if (engine.music?.file.url === file.url) engine.stopMusic();
  else engine.playMusic(file, files);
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
    return [notice('Noch keine Favoriten.', 'Tippe in Atmosphäre, Ambient oder Sounds auf den Stern neben einer Datei. Hier findest du dann alles für den Spieleabend zusammen.')];
  }
  const scene = settings.scenes.includes(settings.scene) ? settings.scene : null;
  const pick = (name) => { settings.scene = name; save(); render(); };
  const chip = (name, text) => h('button', { class: 'pick', type: 'button', 'aria-pressed': String(scene === name), onclick: () => pick(name) }, text);
  const wanted = keys.filter((key) => scene === null || settings.favorites[key].includes(scene));
  const found = wanted.map((key) => index.get(key)).filter(Boolean);
  const missing = wanted.filter((key) => !index.has(key));

  const page = [
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Eigene Kategorien' },
      chip(null, 'Alle'), ...settings.scenes.map((name) => chip(name, name)),
      h('button', { class: 'pick add', type: 'button', onclick: () => sceneSheet(null) }, '+ Kategorie')),
  ];
  const groups = [];
  for (const area of Object.keys(AREAS)) {
    const files = found.filter((entry) => entry.area === area).map(({ file }) => file)
      .sort((a, b) => a.title.localeCompare(b.title, 'de', { numeric: true }));
    if (area === 'sounds') preload(files);
    if (!files.length) continue;
    groups.push(h('section', {}, h('h2', { class: 'area', 'data-area': area }, icon(ICONS[area]), AREAS[area].label),
      h('ul', { class: 'list tiles' }, ...files.map((file) => h('li', { class: 'item', 'data-area': area },
      editing ? playButton(area, file, files, () => favoriteSheet(file, render)) : playButton(area, file, files))))));
  }
  page.push(h('div', { class: 'board' }, ...groups));
  if (!found.length) page.push(notice('Hier ist noch nichts.', `Tippe bei einer Datei auf den Stern, um sie ${scene === null ? 'aufzunehmen' : `„${scene}“ zuzuordnen`}.`));
  if (missing.length) {
    page.push(h('p', { class: 'muted' }, `${count(missing.length, ['Favorit fehlt', 'Favoriten fehlen'])} auf dem Server (umbenannt, verschoben oder gelöscht).`));
  }
  if (editing) page.push(h('p', { class: 'muted' }, 'Tippe auf eine Datei, um sie zuzuordnen oder zu entfernen.'));
  page.push(h('div', { class: 'actions' },
    h('button', { class: 'btn', type: 'button', 'aria-pressed': String(editing), onclick: () => { editing = !editing; render(); } },
      editing ? 'Fertig' : 'Favoriten bearbeiten'),
    editing && scene !== null ? h('button', { class: 'btn', type: 'button', onclick: () => sceneSheet(scene) }, `„${scene}“ bearbeiten`) : null,
    editing && missing.length ? h('button', { class: 'btn', type: 'button', onclick: () => {
      const undo = snapshot();
      missing.forEach((key) => delete settings.favorites[key]);
      save(); render(); toast('Fehlende Favoriten entfernt.', 'Rückgängig', undo);
    } }, 'Fehlende entfernen') : null));
  return page;
}

function openSheet(title, content, onclose) {
  const sheet = $('sheet');
  sheet.replaceChildren(h('h2', { id: 'sheet-title' }, title), ...content.filter(Boolean),
    h('button', { class: 'btn primary', type: 'button', onclick: () => sheet.close() }, 'Fertig'));
  sheet.onclose = onclose;
  sheet.onclick = (event) => { if (event.target === sheet) sheet.close(); }; // Tipp daneben schliesst
  if (!sheet.open) sheet.showModal();
}

/** Eingabezeile fuer Kategorienamen; meldet leere und doppelte Namen direkt am Feld. */
function nameForm(value, label, onsubmit) {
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
  } }, input, h('button', { class: 'btn', type: 'submit' }, label));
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
    area === 'atmosphere' ? null : h('label', { class: 'check' }, h('span', {}, 'In Schleife abspielen'), looped),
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

// --- Einstellungen ---

function segmented(label, key, options, onchange) {
  const buttons = options.map(([value, text]) => h('button', {
    type: 'button', 'aria-pressed': String(settings[key] === value),
    onclick: () => {
      settings[key] = value;
      save();
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(options[i][0] === value)));
      onchange?.();
    },
  }, text));
  return h('div', { class: 'segmented', role: 'group', 'aria-label': label }, ...buttons);
}

const modeSwitch = (onchange) => segmented('Musikwechsel', 'mode', [['fade', 'Überblenden'], ['cut', 'Sofort wechseln']], onchange);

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
    h('div', { class: 'card' }, volume('master', 'Gesamt'), volume('atmosphere', 'Atmosphäre'), volume('ambient', 'Ambient'), volume('sounds', 'Sounds')),
    h('div', { 'data-layers': true }),
    h('h2', {}, 'Musikwechsel'),
    h('div', { class: 'card' }, modeSwitch(syncDuration), duration),
    h('h2', {}, 'Wenn ein Musiktitel endet'),
    h('div', { class: 'card' }, segmented('Wenn ein Musiktitel endet', 'afterTrack', [['repeat', 'Wiederholen'], ['next', 'Nächster Titel']])),
    h('h2', {}, 'Gerät und Dateien'),
    h('div', { class: 'card' },
      h('label', { class: 'check' }, h('span', {}, 'Bildschirm anlassen, solange etwas läuft'), awake),
      h('button', { class: 'btn', type: 'button', onclick: reload }, 'Dateien neu einlesen')),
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
  if (route().area !== 'settings') render();
  const total = ok && Object.values(library).reduce((sum, { files, categories }) => sum + files.length
    + categories.reduce((inner, category) => inner + category.files.length, 0), 0);
  toast(ok ? `${count(total, ['Datei', 'Dateien'])} gefunden.` : 'Der Server ist nicht erreichbar. Die bisherige Liste bleibt.');
}

// --- Anzeige an den Mischer anpassen ---

function refresh() {
  const running = engine.running();
  const urls = new Set(running.map(({ file }) => file.url));
  const { area } = route();

  for (const row of main.querySelectorAll('[data-url]')) {
    const { area: kind, url } = row.dataset;
    const on = urls.has(url);
    // Sounds ohne Schleife starten bei jedem Tipp neu, alles andere schaltet um.
    const toggles = !editing && (kind !== 'sounds' || engine.loops(kind, { url }));
    row.classList.toggle('on', on);
    if (toggles) row.setAttribute('aria-pressed', String(on));
    else row.removeAttribute('aria-pressed');
    const wanted = on && toggles ? 'stop' : kind;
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
    row.querySelector('.badge').hidden = !files.some(({ url }) => urls.has(url));
  }
  $('player').classList.toggle('empty', !running.length);
  $('running').replaceChildren(...running.map(({ area: from, file, stop }) => h('button', {
    class: 'chip', type: 'button', 'data-area': from, 'aria-label': `${file.title} stoppen`, onclick: stop,
  }, icon(ICONS[from]), h('span', {}, file.title), icon(ICONS.close))));
  renderLayers();
  keepAwake();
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
$('stop-all').addEventListener('click', () => engine.stopAll());
$('back').addEventListener('click', () => { location.hash = `#/${route().area}`; });
window.addEventListener('hashchange', render);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { engine.resume(); keepAwake(); }
});
document.addEventListener('click', () => {
  const first = !engine.ctx;
  engine.unlock();
  if (first && preloadFiles.length) preload(preloadFiles);
}, { capture: true });

render();
loadLibrary().then(render);

if ('serviceWorker' in navigator) navigator.serviceWorker.register(`service-worker.js?v=${encodeURIComponent(VERSION)}`).catch(() => {});

export { engine, settings }; // fuer die automatischen Tests
