<?php
declare(strict_types=1);

// Audiodateien liegen unter rsb_private/audio/<Bereich>/[<Kategorie>/]<Datei>.
// Ihre Kennung ist der Pfad mit kodierten Teilen: "audio/Ambient/Natur/Leiser%20Wind.mp3".

const AUDIO_EXTENSIONS = ['mp3' => 'audio/mpeg', 'm4a' => 'audio/mp4', 'wav' => 'audio/wav'];
const AREAS = [
    'music'      => ['musik', 'music'],
    'atmosphere' => ['atmosphaere', 'atmosphäre', 'atmosphere'],
    'ambient'    => ['ambient'],
    'sounds'     => ['sounds', 'sound'],
];

/** @return list<string> sichtbare Eintraege, natuerlich sortiert */
function entries(string $dir): array
{
    $names = array_filter(@scandir($dir) ?: [], static fn(string $n): bool => $n[0] !== '.');
    natcasesort($names);
    return array_values($names);
}

function areaOf(string $folder): ?string
{
    foreach (AREAS as $area => $aliases) {
        if (in_array(mb_strtolower($folder), $aliases, true)) {
            return $area;
        }
    }
    return null;
}

function isAudioName(string $name): bool
{
    return isset(AUDIO_EXTENSIONS[strtolower(pathinfo($name, PATHINFO_EXTENSION))]);
}

/** Dateiname zu Anzeigetitel: "01 - Dunkler_Wald.mp3" wird "Dunkler Wald". */
function title(string $filename): string
{
    $name = str_replace('_', ' ', pathinfo($filename, PATHINFO_FILENAME));
    $short = preg_replace('/^\d{1,3}\s*[.\-]\s*(?=\S)|^0\d{0,2}\s+(?=\S)/', '', $name) ?? $name;
    return trim($short) !== '' ? trim($short) : $filename;
}

/** @param array<string,list<string>> $tags */
function audioFiles(string $dir, string $id, array $tags): array
{
    $files = [];
    foreach (entries($dir) as $name) {
        $path = "$dir/$name";
        if (!isAudioName($name) || !is_file($path) || !is_readable($path)) {
            continue;
        }
        $fileId = $id . '/' . rawurlencode($name);
        $files[] = [
            'id'    => $fileId,
            'title' => title($name),
            // Aenderungszeit in der Adresse: ausgetauschte Dateien kommen nicht aus dem Browser-Cache
            'url'   => 'api/audio.php?f=' . rawurlencode($fileId) . '&v=' . (int) filemtime($path),
            'size'  => (int) filesize($path),
            'tags'  => $tags[$fileId] ?? [],
        ];
    }
    return $files;
}

function readLibrary(): array
{
    $tags = [];
    foreach (query('SELECT file, tag FROM tags ORDER BY tag') as $row) {
        $tags[$row['file']][] = $row['tag'];
    }
    $library = [];
    foreach (AREAS as $area => $aliases) {
        $library[$area] = ['files' => [], 'categories' => []];
    }
    foreach (entries(AUDIO_DIR) as $folder) {
        $area = areaOf($folder);
        $dir = AUDIO_DIR . '/' . $folder;
        if ($area === null || !is_dir($dir)) {
            continue;
        }
        $id = 'audio/' . rawurlencode($folder);
        array_push($library[$area]['files'], ...audioFiles($dir, $id, $tags));
        foreach (entries($dir) as $category) {
            if (is_dir("$dir/$category")) {
                $library[$area]['categories'][] = [
                    'name'  => $category,
                    'files' => audioFiles("$dir/$category", $id . '/' . rawurlencode($category), $tags),
                ];
            }
        }
    }
    return $library;
}

/** Prueft eine Kennung streng und liefert den Pfad relativ zum Audio-Ordner. */
function relativePath(string $id): string
{
    $parts = array_map('rawurldecode', explode('/', $id));
    $valid = array_shift($parts) === 'audio' && in_array(count($parts), [2, 3], true)
        && areaOf($parts[0]) !== null && isAudioName($parts[count($parts) - 1]);
    foreach ($parts as $part) {
        $valid = $valid && $part !== '' && $part[0] !== '.' && !preg_match('~[/\\\\\x00]~', $part);
    }
    return $valid ? implode('/', $parts) : throw new ApiError(404, 'Diese Datei gibt es nicht.');
}

function existingPath(string $id): string
{
    $path = AUDIO_DIR . '/' . relativePath($id);
    return is_file($path) ? $path : throw new ApiError(404, 'Diese Datei gibt es nicht mehr.');
}

/**
 * Bis Version 1.2 lagen die Dateien offen im Webverzeichnis. Was dort (noch) liegt,
 * wandert in den privaten Ordner, damit es nur nach Anmeldung abrufbar ist.
 */
function adoptPublicFiles(string $publicDir): void
{
    foreach (entries($publicDir) as $folder) {
        if (areaOf($folder) === null) {
            continue;
        }
        foreach (entries("$publicDir/$folder") as $entry) {
            $inside = is_dir("$publicDir/$folder/$entry")
                ? array_map(static fn(string $n): string => "$entry/$n", entries("$publicDir/$folder/$entry")) : [$entry];
            foreach ($inside as $file) {
                $from = "$publicDir/$folder/$file";
                $to = AUDIO_DIR . "/$folder/$file";
                if (!is_file($from) || !isAudioName($file) || file_exists($to)) {
                    continue;
                }
                if (!is_dir(dirname($to))) {
                    @mkdir(dirname($to), 0755, true);
                }
                if (!@rename($from, $to)) {
                    error_log("RSB: $from konnte nicht verschoben werden");
                }
            }
        }
    }
}

/** Liefert eine Datei aus, auch in Teilstuecken (Range), wie Safari sie verlangt. */
function streamAudio(string $id): never
{
    $path = existingPath($id);
    $size = (int) filesize($path);
    $etag = '"' . md5($id . $size . filemtime($path)) . '"';
    header('Content-Type: ' . AUDIO_EXTENSIONS[strtolower(pathinfo($path, PATHINFO_EXTENSION))]);
    header('X-Content-Type-Options: nosniff');
    header('Accept-Ranges: bytes');
    header('Cache-Control: private, max-age=2592000');
    header("ETag: $etag");
    if (($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === $etag) {
        http_response_code(304);
        exit;
    }
    $start = 0;
    $end = $size - 1;
    if (preg_match('/^bytes=(\d*)-(\d*)$/', $_SERVER['HTTP_RANGE'] ?? '', $m) && ($m[1] !== '' || $m[2] !== '')) {
        if ($m[1] === '') {
            $start = max(0, $size - (int) $m[2]);
        } else {
            $start = (int) $m[1];
            $end = $m[2] === '' ? $end : min($end, (int) $m[2]);
        }
        if ($start > $end) {
            http_response_code(416);
            header("Content-Range: bytes */$size");
            exit;
        }
        // Hoechstens 2 MB je Anfrage: sonst haelt jeder laufende Titel dauerhaft einen PHP-Prozess besetzt.
        $end = min($end, $start + 2097151);
        http_response_code(206);
        header("Content-Range: bytes $start-$end/$size");
    }
    header('Content-Length: ' . ($end - $start + 1));
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    $handle = fopen($path, 'rb');
    fseek($handle, $start);
    for ($left = $end - $start + 1; $left > 0 && !feof($handle) && !connection_aborted(); $left -= strlen($chunk)) {
        $chunk = (string) fread($handle, min(65536, $left));
        if ($chunk === '') {
            break;
        }
        echo $chunk;
        flush();
    }
    exit;
}
