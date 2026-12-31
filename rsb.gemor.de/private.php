<?php
declare(strict_types=1);

/** Privater Ordner: liegt auf dem Server neben dem Webverzeichnis rsb.gemor.de. */
function privateDir(): string
{
    $dir = dirname(__DIR__) . '/rsb_private';
    if (!is_dir($dir . '/src')) {
        http_response_code(503);
        exit('Der Ordner rsb_private fehlt. Er muss neben dem Ordner rsb.gemor.de liegen.');
    }
    return $dir;
}
