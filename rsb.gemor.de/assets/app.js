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
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  chevron: '<path d="M9 5l7 7-7 7"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  loop: '<path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>',
  close: '<path d="M7 7l10 10M17 7L7 17"/>',
};

let toastTimer;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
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
  return area === 'settings' || AREAS[area] ? { area, category } : { area: 'atmosphere', category: null };
}

function render() {
  const { area, category } = route();
  const inCategory = category !== null && area !== 'settings';
  $('title').textContent = inCategory ? category : AREAS[area]?.label ?? 'Einstellungen';
  $('back').hidden = !inCategory;
  for (const tab of document.querySelectorAll('[data-tab]')) {
    if (tab.dataset.tab === area) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  main.dataset.area = area;
  main.replaceChildren(...(area === 'settings' ? settingsPage() : areaPage(area, category)));
  window.scrollTo(0, 0);
  refresh();
}

function areaPage(area, categoryName) {
  if (!library) {
    return loadError
      ? [notice('Die Dateiliste konnte nicht geladen werden.', 'Prüfe die Verbindung zum Server und versuche es noch einmal.',
        h('button', { class: 'btn', onclick: reload }, 'Erneut laden'))]
      : [h('p', { class: 'muted' }, 'Dateien werden geladen …')];
  }
  const { label, item } = AREAS[area];
  const { folder, files, categories } = library[area];
  const page = area === 'atmosphere' ? [modeSwitch()] : [];

  if (categoryName !== null) {
    const category = categories.find(({ name }) => name === categoryName);
    if (!category) return [notice('Diese Kategorie gibt es nicht mehr.', `Gehe zurück zu ${label}.`)];
    if (area === 'sounds') preload(category.files);
    page.push(category.files.length ? fileList(area, category.files)
      : notice('Diese Kategorie ist noch leer.', `Lege MP3-Dateien in den Ordner audio/${folder}/${category.name}.`));
    return page;
  }
  if (categories.length) {
    page.push(h('ul', { class: 'list' }, ...categories.map(({ name, files: inside }) => h('li', {},
      h('a', { class: 'row', href: `#/${area}/${encodeURIComponent(name)}`, 'data-category': name },
        icon(ICONS.folder),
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

function fileList(area, files) {
  return h('ul', { class: 'list' }, ...files.map((file) => h('li', { class: 'item' },
    h('button', { class: 'row', type: 'button', 'data-url': file.url, onclick: () => press(area, file, files) },
      icon(ICONS.play), h('span', { class: 'text' }, h('strong', {}, file.title)),
      h('span', { class: 'badge', hidden: true }, 'läuft')),
    area === 'atmosphere' ? null : loopButton(area, file))));
}

function loopButton(area, file) {
  const button = h('button', {
    class: 'loop', type: 'button', title: 'Schleife',
    'aria-label': `${file.title} in Schleife`, 'aria-pressed': String(engine.loops(area, file)),
    onclick: () => {
      const on = !engine.loops(area, file);
      button.setAttribute('aria-pressed', String(on));
      engine.setLoop(file, on);
      save();
    },
  }, icon(ICONS.loop));
  return button;
}

function press(area, file, files) {
  if (area === 'sounds') engine.playSound(file);
  else if (area === 'ambient') engine.toggleAmbient(file, settings.layers[fileKey(file)] ?? 1);
  else if (engine.music?.file.url === file.url) engine.stopMusic();
  else engine.playMusic(file, files);
}

/** Kurze Sounds vorladen, damit sie beim Antippen ohne Verzoegerung kommen. */
async function preload(files) {
  if (!engine.ctx) return;
  let budget = PRELOAD_LIMIT;
  for (const file of files) {
    budget -= file.size;
    if (budget < 0 || route().area !== 'sounds') return;
    await engine.loadSound(file).catch(() => {});
  }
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
    const on = urls.has(row.dataset.url);
    row.classList.toggle('on', on);
    row.querySelector('.badge').hidden = !on;
    // Sounds ohne Schleife starten bei jedem Tipp neu, alles andere schaltet um.
    const toggles = area !== 'sounds' || row.parentElement.querySelector('.loop').getAttribute('aria-pressed') === 'true';
    if (toggles) row.setAttribute('aria-pressed', String(on));
    else row.removeAttribute('aria-pressed');
    const wanted = on && toggles ? 'stop' : 'play';
    if ((row.dataset.icon ?? 'play') !== wanted) {
      row.dataset.icon = wanted;
      row.querySelector('.icon').replaceWith(icon(ICONS[wanted]));
    }
  }
  for (const row of main.querySelectorAll('[data-category]')) {
    const files = library[area].categories.find(({ name }) => name === row.dataset.category).files;
    row.querySelector('.badge').hidden = !files.some(({ url }) => urls.has(url));
  }
  $('player').hidden = !running.length;
  $('running').replaceChildren(...running.map(({ area: from, file, stop }) => h('button', {
    class: 'chip', type: 'button', 'data-area': from, 'aria-label': `${file.title} stoppen`, onclick: stop,
  }, h('span', {}, file.title), icon(ICONS.close))));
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
document.addEventListener('click', () => engine.unlock(), { capture: true });

render();
loadLibrary().then(render);

if ('serviceWorker' in navigator) navigator.serviceWorker.register(`service-worker.js?v=${encodeURIComponent(VERSION)}`).catch(() => {});

export { engine, settings }; // fuer die automatischen Tests
