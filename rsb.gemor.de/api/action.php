<?php
declare(strict_types=1);

require dirname(__DIR__) . '/private.php';
require privateDir() . '/src/bootstrap.php';
require privateDir() . '/src/auth.php';
require privateDir() . '/src/library.php';
require privateDir() . '/src/files.php';
require privateDir() . '/src/soundsets.php';
require privateDir() . '/src/actions.php';

handleAction();
