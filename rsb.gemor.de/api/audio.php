<?php
declare(strict_types=1);

require dirname(__DIR__) . '/private.php';
require privateDir() . '/src/bootstrap.php';
require privateDir() . '/src/auth.php';
require privateDir() . '/src/library.php';

requireUser();
streamAudio(is_string($_GET['f'] ?? null) ? $_GET['f'] : '');
