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
<link rel="icon" href="assets/icons/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="assets/icons/icon-180.png">
<link rel="stylesheet" href="assets/app.css?v=<?= $v ?>">
<script type="module" src="assets/app.js?v=<?= $v ?>"></script>
</head>
<body data-version="<?= htmlspecialchars(RSB_VERSION) ?>">
<a class="skip" href="#main">Zum Inhalt springen</a>
<header class="topbar">
  <button class="icon-btn" data-back hidden aria-label="Zurück">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>
  </button>
  <h1 data-title>RPG Soundboard</h1>
</header>
<main id="main" tabindex="-1" data-main></main>
<section class="player" data-player hidden aria-label="Läuft gerade">
  <div class="running" data-running></div>
  <button class="stop-all" data-stop-all>
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
    <span>Alles aus</span>
  </button>
</section>
<nav class="tabs" aria-label="Hauptbereiche">
  <a href="#/atmosphere" data-tab="atmosphere">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>Atmosphäre</a>
  <a href="#/ambient" data-tab="ambient">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7a2.5 2.5 0 1 1-2.5 2.5"/></svg>Ambient</a>
  <a href="#/sounds" data-tab="sounds">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3L5 14h6l-1 7 8-11h-6z"/></svg>Sounds</a>
  <a href="#/settings" data-tab="settings">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v9M6 17v3M12 4v3M12 11v9M18 4v10M18 18v2"/><circle cx="6" cy="15" r="2"/><circle cx="12" cy="9" r="2"/><circle cx="18" cy="16" r="2"/></svg>Einstellungen</a>
</nav>
<div class="toast" role="status" aria-live="polite" data-toast></div>
<noscript>Das Soundboard braucht JavaScript.</noscript>
</body>
</html>
