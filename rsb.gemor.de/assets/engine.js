// Audio-Mischer: alle Quellen laufen ueber Web Audio zusammen.
//   Musik / Atmosphaere / Ambient / Sounds -> je ein Bereichsregler -> Gesamt -> Begrenzer -> Ausgang
// Web Audio ist noetig, weil iOS die Lautstaerke von <audio> nicht per Skript aendern laesst.

const DECLICK = 0.02;            // kuerzeste Blende, verhindert Knackser beim harten Schnitt
const AMBIENT_LOOP_FADE = 2;     // Sekunden Ueberlappung, damit Ambient ohne Luecke wiederholt
const AMBIENT_FADE = 1;          // weiches Einschalten von Ambient
const STOP_FADE = 0.8;           // kurzes Ausblenden beim Stoppen per Tipp, in allen Bereichen gleich
const PAUSE_FADE = 0.3;          // Pause und Weiter ohne Knacks
const STREAM_FROM_BYTES = 3e6;   // groessere Sounds werden gestreamt statt komplett dekodiert
const BUFFER_LIMIT = 80e6;       // Obergrenze fuer dekodierte Sounds im Speicher (Bytes)

/** Schluessel einer Datei fuer gespeicherte Vorlieben. */
export const fileKey = (file) => file.id;

/** Bereiche, in denen immer nur ein Titel laeuft und der naechste ihn abloest. */
export const CHANNELS = ['music', 'atmosphere'];

/** Reglerstellung 0..1 zu Verstaerkung; quadratisch, weil das Ohr nicht linear hoert. */
const loudness = (level) => level * level;

/** Liefert jeweils einen zufaelligen anderen Titel; keiner kommt doppelt, bevor alle dran waren. */
function shuffler(playlist, first) {
  const heard = new Set([first.id]);
  return (current) => {
    let open = playlist.filter(({ id }) => !heard.has(id));
    if (!open.length) {
      heard.clear();
      open = playlist.filter(({ id }) => id !== current.id);
    }
    const file = open[Math.floor(Math.random() * open.length)] ?? current;
    heard.add(file.id);
    return file;
  };
}

/** Gain mit unterbrechbarer Blende gleicher Leistung (kein Lautstaerkeloch in der Mitte). */
class Fader {
  constructor(ctx, target, open) {
    this.ctx = ctx;
    this.node = ctx.createGain();
    this.node.connect(target);
    this.from = this.to = open ? Math.PI / 2 : 0;
    this.start = 0;
    this.seconds = 1;
    this.node.gain.value = open ? 1 : 0;
  }

  angle() {
    const progress = Math.min(1, Math.max(0, (this.ctx.currentTime - this.start) / this.seconds));
    return this.from + (this.to - this.from) * progress;
  }

  fade(open, seconds) {
    this.from = this.angle();
    this.to = open ? Math.PI / 2 : 0;
    this.start = this.ctx.currentTime;
    this.seconds = Math.max(DECLICK, seconds);
    const curve = Float32Array.from({ length: 65 }, (_, i) => Math.sin(this.from + (this.to - this.from) * i / 64));
    this.node.gain.cancelScheduledValues(0);
    this.node.gain.setValueCurveAtTime(curve, this.start, this.seconds);
  }
}

/**
 * Ein gestreamter Titel. Zwei <audio>-Elemente wechseln sich ab, damit Wiederholung
 * und Folgetitel ueberlappen koennen. Beide werden beim Antippen angelegt und geladen,
 * sonst wuerde iOS das spaetere automatische Starten blockieren.
 */
class Deck {
  constructor(ctx, bus, { file, level = 1, loopFade = () => 0, next = () => null, onChange, onEnd }) {
    Object.assign(this, { ctx, file, level, loopFade, next, onChange, onEnd });
    this.levelNode = ctx.createGain();
    this.levelNode.gain.value = loudness(level);
    this.levelNode.connect(bus);
    this.main = new Fader(ctx, this.levelNode, false);
    this.active = 0;
    this.swapping = false;
    this.stopping = false;
    this.dead = false;
    this.paused = false;
    this.parts = [0, 1].map((index) => {
      const el = new Audio();
      el.preload = 'auto';
      const fader = new Fader(ctx, this.main.node, index === 0);
      const source = ctx.createMediaElementSource(el);
      source.connect(fader.node);
      el.addEventListener('timeupdate', () => this.watchEnd(index));
      el.addEventListener('ended', () => {
        if (index === this.active) this.advance(0);
      });
      return { el, fader, source };
    });
  }

  /** Startet und meldet sich erst, wenn wirklich Ton laeuft. */
  async start(fadeSeconds) {
    this.parts[1].el.load();
    this.parts[0].el.src = this.file.url;
    await this.parts[0].el.play();
    if (this.paused) this.parts[0].el.pause();
    if (!this.dead) this.main.fade(true, fadeSeconds);
  }

  watchEnd(index) {
    const { currentTime, duration } = this.parts[index].el;
    if (index !== this.active || !Number.isFinite(duration)) return;
    const fade = Math.min(this.loopFade(), duration / 3);
    if (fade > 0 && duration - currentTime <= fade) this.advance(fade);
  }

  async advance(fadeSeconds) {
    if (this.swapping || this.dead || this.stopping || this.paused) return;
    const file = this.next(this.file);
    if (!file) {
      if (fadeSeconds === 0) this.end(); // sonst erst ganz ausspielen
      return;
    }
    this.swapping = true;
    const current = this.parts[this.active];
    const other = this.parts[1 - this.active];
    try {
      other.el.src = file.url;
      await other.el.play();
    } catch (error) {
      if (!this.dead) this.end(error);
      return;
    }
    if (this.dead) { other.el.pause(); return; }
    if (this.paused) other.el.pause();
    other.fader.fade(true, fadeSeconds);
    current.fader.fade(false, fadeSeconds);
    this.active = 1 - this.active;
    this.swapping = false;
    this.file = file;
    this.onChange();
  }

  end(error) {
    this.dispose();
    this.onEnd(error);
  }

  setLevel(level) {
    this.level = level;
    this.levelNode.gain.setTargetAtTime(loudness(level), this.ctx.currentTime, 0.02);
  }

  pause() {
    this.paused = true;
    for (const { el } of this.parts) el.pause();
  }

  unpause() {
    this.paused = false;
    this.resume();
  }

  /** Spielzeit des hoerbaren Titels in Sekunden; die Laenge ist NaN, solange sie unbekannt ist. */
  times() {
    const { currentTime, duration } = this.parts[this.active].el;
    return { elapsed: currentTime, duration };
  }

  /** Nach Anruf o. ae. pausiert das System die Elemente; hier geht es weiter. */
  resume() {
    const { el } = this.parts[this.active];
    if (!this.dead && !this.paused && !this.swapping && el.src && el.paused && !el.ended) el.play().catch(() => {});
  }

  stop(seconds) {
    if (this.stopping || this.dead) return;
    this.stopping = true;
    this.main.fade(false, seconds);
    setTimeout(() => this.dispose(), Math.max(DECLICK, seconds) * 1000 + 100);
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    for (const { el, source } of this.parts) {
      el.pause();
      el.removeAttribute('src');
      el.load();
      source.disconnect();
    }
    this.levelNode.disconnect();
  }
}

export class Engine extends EventTarget {
  /** settings: { volumes: {master, music, atmosphere, ambient, sounds}, mode, fadeSeconds, afterTrack: {music: shuffle|repeat|once, atmosphere: repeat|next}, loops } */
  constructor(settings) {
    super();
    this.settings = settings;
    this.ctx = null;
    this.current = { music: null, atmosphere: null };           // zuletzt gewaehlter Titel je Kanal
    this.audible = { music: new Set(), atmosphere: new Set() }; // hoerbare Titel, waehrend einer Blende mehrere
    this.musicPaused = false;
    this.ambient = new Map();      // url -> Deck
    this.shots = new Set();        // laufende Sounds
    this.buffers = new Map();      // url -> { promise, bytes }, aelteste zuerst
    this.soundEpoch = 0;
  }

  /** Muss aus einer Beruehrung heraus aufgerufen werden, vorher erlaubt kein Browser Ton. */
  unlock() {
    if (!this.ctx) {
      // iOS: auch bei stummgeschaltetem Telefon abspielen
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.25;
      limiter.connect(this.ctx.destination);
      this.limiter = limiter;
      this.buses = { master: this.ctx.createGain() };
      this.buses.master.connect(limiter);
      // Die Pause wirkt hinter allen Musiktiteln, also auch mitten in einer Ueberblendung
      this.musicGate = new Fader(this.ctx, this.buses.master, true);
      for (const area of ['music', 'atmosphere', 'ambient', 'sounds']) {
        this.buses[area] = this.ctx.createGain();
        this.buses[area].connect(area === 'music' ? this.musicGate.node : this.buses.master);
      }
      for (const [name, bus] of Object.entries(this.buses)) bus.gain.value = loudness(this.settings.volumes[name]);
    }
    this.resume();
  }

  resume() {
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    for (const deck of [...this.audible.music, ...this.audible.atmosphere, ...this.ambient.values()]) deck.resume();
    for (const shot of this.shots) shot.resume();
  }

  changed() { this.dispatchEvent(new Event('change')); }

  failed(file) { this.dispatchEvent(new CustomEvent('failed', { detail: file })); }

  setVolume(name, level) {
    this.settings.volumes[name] = level;
    if (this.ctx) this.buses[name].gain.setTargetAtTime(loudness(level), this.ctx.currentTime, 0.02);
  }

  trackFade() { return this.settings.mode === 'fade' ? this.settings.fadeSeconds : 0; }

  // --- Schleifen: je Datei gemerkt; Ambient laeuft ohne eigene Wahl in Schleife, Sounds nicht ---

  loops(area, file) { return this.settings.loops[fileKey(file)] ?? area === 'ambient'; }

  /** Wirkt sofort: Ausschalten laesst den laufenden Durchgang noch zu Ende spielen. */
  setLoop(file, on) {
    this.settings.loops[fileKey(file)] = on;
    for (const shot of this.shots) if (shot.file.url === file.url) shot.setLoop(on);
    this.changed();
  }

  isPlaying(file) { return this.running().some((entry) => entry.file.url === file.url); }

  // --- Musik und Atmosphaere: je ein Titel, ein neuer loest den alten ab; beide laufen nebeneinander ---

  async playTrack(channel, file, playlist) {
    this.unlock();
    if (channel === 'music' && this.musicPaused) {
      this.musicPaused = false;
      this.musicGate.fade(true, 0);
    }
    const shuffled = shuffler(playlist, file);
    const previous = this.current[channel];
    const deck = new Deck(this.ctx, this.buses[channel], {
      file,
      loopFade: () => this.trackFade(),
      next: (current) => {
        switch (this.settings.afterTrack[channel]) {
          case 'shuffle': return shuffled(current);
          case 'next': return playlist[(playlist.indexOf(current) + 1) % playlist.length];
          case 'once': return null;
          default: return current;
        }
      },
      onChange: () => this.changed(),
      onEnd: (error) => {
        this.audible[channel].delete(deck);
        if (this.current[channel] === deck) this.current[channel] = null;
        if (error) this.failed(deck.file);
        this.changed();
      },
    });
    this.current[channel] = deck;
    this.changed();
    try {
      await deck.start(this.trackFade());
    } catch {
      const superseded = this.current[channel] !== deck;
      deck.dispose();
      if (superseded) return;
      // Der bisherige Titel laeuft weiter, wenn der neue nicht startet.
      this.current[channel] = previous && this.audible[channel].has(previous) ? previous : null;
      this.failed(file);
      this.changed();
      return;
    }
    if (this.current[channel] !== deck) { deck.dispose(); return; }
    // Erst jetzt den alten Titel abloesen: so entsteht beim Laden keine Stille.
    this.fadeOut(channel, this.trackFade());
    this.audible[channel].add(deck);
  }

  fadeOut(channel, seconds) {
    for (const deck of this.audible[channel]) deck.stop(seconds);
    this.audible[channel].clear();
  }

  /** Haelt nur den Bereich Musik an bzw. laesst ihn an derselben Stelle weiterlaufen. */
  toggleMusicPause() {
    const deck = this.current.music;
    if (!deck) return;
    this.musicPaused = !this.musicPaused;
    this.musicGate.fade(!this.musicPaused, PAUSE_FADE);
    clearTimeout(this.pauseTimer);
    if (this.musicPaused) {
      this.pauseTimer = setTimeout(() => { if (this.musicPaused) deck.pause(); }, PAUSE_FADE * 1000);
    } else {
      deck.unpause();
    }
    this.changed();
  }

  stopTrack(channel) {
    this.fadeOut(channel, STOP_FADE);
    this.current[channel] = null;
    this.changed();
  }

  // --- Ambient: beliebig viele Schichten gleichzeitig ---

  async toggleAmbient(file, level = 1) {
    this.unlock();
    if (this.ambient.has(file.url)) { this.stopAmbient(file.url); return; }
    const forget = () => { if (this.ambient.get(file.url) === deck) this.ambient.delete(file.url); };
    const deck = new Deck(this.ctx, this.buses.ambient, {
      file, level,
      // Ohne Schleife keine Blende, sonst wuerde das Ende abgeschnitten.
      loopFade: () => (this.loops('ambient', file) ? AMBIENT_LOOP_FADE : 0),
      next: (current) => (this.loops('ambient', file) ? current : null),
      onChange: () => {},
      onEnd: (error) => { forget(); if (error) this.failed(file); this.changed(); },
    });
    this.ambient.set(file.url, deck);
    this.changed();
    try {
      await deck.start(AMBIENT_FADE);
    } catch {
      if (deck.dead || deck.stopping) return;
      deck.dispose();
      forget();
      this.failed(file);
      this.changed();
    }
  }

  stopAmbient(url) {
    this.ambient.get(url)?.stop(STOP_FADE);
    this.ambient.delete(url);
    this.changed();
  }

  setLayerLevel(url, level) { this.ambient.get(url)?.setLevel(level); }

  // --- Sounds: verschiedene laufen gleichzeitig; ein zweiter Tipp auf denselben blendet ihn aus ---

  loadSound(file) {
    let entry = this.buffers.get(file.url);
    if (!entry) {
      entry = { bytes: 0 };
      entry.promise = fetch(file.url)
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.arrayBuffer();
        })
        .then((data) => this.ctx.decodeAudioData(data))
        .then((buffer) => {
          entry.bytes = buffer.length * buffer.numberOfChannels * 4;
          this.trimBuffers(file.url);
          return buffer;
        });
      entry.promise.catch(() => this.buffers.delete(file.url));
    }
    this.buffers.delete(file.url); // ans Ende: zuletzt benutzt
    this.buffers.set(file.url, entry);
    return entry.promise;
  }

  trimBuffers(keep) {
    let total = 0;
    for (const entry of this.buffers.values()) total += entry.bytes;
    for (const [url, entry] of this.buffers) {
      if (total <= BUFFER_LIMIT) return;
      if (url === keep || !entry.bytes) continue;
      total -= entry.bytes;
      this.buffers.delete(url);
    }
  }

  async playSound(file) {
    this.unlock();
    if (this.isPlaying(file)) { this.stopSounds(file.url); return; }
    const epoch = this.soundEpoch;
    if (file.size > STREAM_FROM_BYTES) { this.streamSound(file); return; }
    let buffer;
    try {
      buffer = await this.loadSound(file);
    } catch {
      this.failed(file);
      return;
    }
    if (epoch !== this.soundEpoch) return; // inzwischen wurde gestoppt
    const loop = this.loops('sounds', file);
    if (this.isPlaying(file)) return; // doppelt getippt, waehrend geladen wurde
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    const fader = new Fader(this.ctx, this.buses.sounds, true);
    source.connect(fader.node);
    const shot = {
      file,
      setLoop: (on) => { source.loop = on; },
      resume: () => {},
      stop: (seconds) => {
        fader.fade(false, seconds);
        source.stop(this.ctx.currentTime + seconds + 0.05);
      },
    };
    source.onended = () => {
      fader.node.disconnect();
      if (this.shots.delete(shot)) this.changed();
    };
    this.shots.add(shot);
    source.start();
    this.changed();
  }

  async streamSound(file) {
    const forget = () => { if (this.shots.delete(shot)) this.changed(); };
    let loop = this.loops('sounds', file);
    const deck = new Deck(this.ctx, this.buses.sounds, {
      file,
      next: (current) => (loop ? current : null),
      onChange: () => {},
      onEnd: (error) => { forget(); if (error) this.failed(file); },
    });
    const shot = {
      file,
      setLoop: (on) => { loop = on; },
      resume: () => deck.resume(),
      stop: (seconds) => deck.stop(seconds),
    };
    this.shots.add(shot);
    this.changed();
    try {
      await deck.start(0);
    } catch {
      if (deck.dead || deck.stopping) return;
      deck.dispose();
      forget();
      this.failed(file);
    }
  }

  stopSounds(url, seconds = STOP_FADE) {
    if (!url) this.soundEpoch += 1;
    for (const shot of [...this.shots]) {
      if (url && shot.file.url !== url) continue;
      shot.stop(seconds);
      this.shots.delete(shot);
    }
    this.changed();
  }

  /** Notbremse: alles sofort still, unabhaengig von der Ueberblend-Einstellung. */
  stopAll() {
    for (const channel of CHANNELS) {
      this.fadeOut(channel, 0.15);
      this.current[channel] = null;
    }
    for (const deck of this.ambient.values()) deck.stop(0.15);
    this.ambient.clear();
    this.stopSounds(null, 0.15);
  }

  /** Was laeuft: [{ area, file, stop }], gleiche Sounds zusammengefasst. */
  running() {
    const list = [];
    for (const channel of CHANNELS) {
      const deck = this.current[channel];
      if (deck) list.push({ area: channel, file: deck.file, stop: () => this.stopTrack(channel) });
    }
    for (const [url, deck] of this.ambient) list.push({ area: 'ambient', file: deck.file, stop: () => this.stopAmbient(url) });
    for (const file of new Set([...this.shots].map((shot) => shot.file))) {
      list.push({ area: 'sounds', file, stop: () => this.stopSounds(file.url) });
    }
    return list;
  }
}
