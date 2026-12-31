<?php
declare(strict_types=1);

require dirname(__DIR__) . '/private.php';
require privateDir() . '/src/bootstrap.php';
require privateDir() . '/src/auth.php';
require privateDir() . '/src/library.php';
require privateDir() . '/src/files.php';
require privateDir() . '/src/soundsets.php';

$user = requireUser();
adoptPublicFiles(dirname(__DIR__) . '/audio');
$prefs = query('SELECT prefs FROM users WHERE id = ?', [$user['id']])->fetchColumn();
respond([
    'user'    => $user,
    'prefs'   => $prefs ? json_decode($prefs) : null,
    'chunk'   => uploadChunkBytes(),
    'sets'    => listSoundsets($user['id']),
    'library' => readLibrary(),
]);
