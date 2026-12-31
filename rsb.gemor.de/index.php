<?php
declare(strict_types=1);

require __DIR__ . '/private.php';
require privateDir() . '/src/version.php';

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
$v = rawurlencode(RSB_VERSION);
?>
<!DOCTYPE html>
<html lang="de-DE">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>RPG Soundboard</title>
<meta name="theme-color" content="#14181d">
<meta name="robots" content="noindex">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Soundboard">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="assets/icons/icon-32.png?v=<?= $v ?>" sizes="32x32" type="image/png">
<link rel="icon" href="assets/icons/icon.svg?v=<?= $v ?>" sizes="any" type="image/svg+xml">
<link rel="apple-touch-icon" href="assets/icons/icon-180.png?v=<?= $v ?>">
<link rel="stylesheet" href="assets/app.css?v=<?= $v ?>">
<script type="module" src="assets/app.js?v=<?= $v ?>"></script>
</head>
<body class="locked" data-version="<?= htmlspecialchars(RSB_VERSION) ?>">
<a class="skip" href="#main">Zum Inhalt springen</a>
<header class="topbar">
  <a class="brand" href="#/favorites" aria-label="Soundboard, zu den Favoriten"><img src="assets/icons/icon.svg?v=<?= $v ?>" width="36" height="36" alt=""><span>Soundboard</span></a>
  <button class="icon-btn" data-back hidden aria-label="Zurück">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>
  </button>
  <h1 data-title>RPG Soundboard</h1>
  <input class="volume" type="range" min="0" max="1" step="0.01" data-volume hidden>
  <a class="icon-btn search" href="#/search" aria-label="Suchen">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>
  </a>
  <a class="icon-btn mixer" href="#/settings" data-tab="settings" aria-label="Lautstärke und Einstellungen">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v9M6 17v3M12 4v3M12 11v9M18 4v10M18 18v2"/><circle cx="6" cy="15" r="2"/><circle cx="12" cy="9" r="2"/><circle cx="18" cy="16" r="2"/></svg>
  </a>
  <button class="tool on save" type="button" data-save title="Speichern" aria-label="Speichern">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6"/></svg>
  </button>
</header>
<main id="main" tabindex="-1" data-main></main>
<section class="player empty" data-player aria-labelledby="player-title">
  <h2 id="player-title">Läuft gerade</h2>
  <div class="now" data-now data-area="music" hidden>
    <button class="now-btn" type="button" data-pause aria-label="Musik anhalten"></button>
    <div class="now-text">
      <strong data-now-title></strong>
      <progress data-now-bar max="1" value="0" aria-label="Fortschritt des Titels"></progress>
      <span class="times"><span data-now-elapsed></span><span data-now-left></span></span>
    </div>
    <button class="now-btn plain" type="button" data-now-stop>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>
    </button>
  </div>
  <div class="running" data-running></div>
  <button class="stop-all" type="button" data-stop-all title="Alles aus" aria-label="Alles aus">
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
  </button>
</section>
<nav class="tabs" aria-label="Hauptbereiche">
  <a href="#/sets" data-tab="sets">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5"/></svg>Soundsets</a>
  <a href="#/favorites" data-tab="favorites">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/></svg>Favoriten</a>
  <a href="#/music" data-tab="music">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>Musik</a>
  <a href="#/atmosphere" data-tab="atmosphere">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/><path d="M17 3v4M15 5h4"/></svg>Atmosphäre</a>
  <a href="#/ambient" data-tab="ambient">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7a2.5 2.5 0 1 1-2.5 2.5"/></svg>Ambient</a>
  <a href="#/sounds" data-tab="sounds">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3L5 14h6l-1 7 8-11h-6z"/></svg>Sounds</a>
  <a class="wide-only" href="#/settings" data-tab="settings">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v9M6 17v3M12 4v3M12 11v9M18 4v10M18 18v2"/><circle cx="6" cy="15" r="2"/><circle cx="12" cy="9" r="2"/><circle cx="18" cy="16" r="2"/></svg>Einstellungen</a>
</nav>
<small class="version" aria-label="Version <?= htmlspecialchars(RSB_VERSION) ?>">v<?= htmlspecialchars(RSB_VERSION) ?></small>
<div class="toast" data-toast><span role="status" aria-live="polite"></span><button type="button" hidden></button></div>
<dialog class="sheet" data-sheet aria-labelledby="sheet-title"></dialog>
<noscript>Das Soundboard braucht JavaScript.</noscript>
</body>
</html>
