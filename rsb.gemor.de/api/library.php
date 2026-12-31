<?php
declare(strict_types=1);

// Nimmt bewusst keine Parameter entgegen, damit ueber die Adresse
// keine anderen Ordner erreichbar sind.

ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-cache');
header('X-Content-Type-Options: nosniff');

require dirname(__DIR__) . '/private.php';
require privateDir() . '/src/library.php';

echo json_encode(
    readLibrary(dirname(__DIR__) . '/audio'),
    JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR
);
