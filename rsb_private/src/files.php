<?php
declare(strict_types=1);

// Dateien hochladen, loeschen, verschlagworten. Aufrufer prueft vorher die Admin-Rolle.

const UPLOAD_MAX_BYTES = 300 * 1048576;
const TRASH_SECONDS = 30 * 86400;

/** Groesse eines Teilstuecks, passend zu den Grenzen des Servers. */
function uploadChunkBytes(): int
{
    $limit = ini_parse_quantity((string) ini_get('post_max_size'));
    return $limit > 0 ? min(2097152, intdiv($limit * 9, 10)) : 2097152;
}

function cleanName(string $name, string $what): string
{
    $name = trim(preg_replace('~[\x00-\x1f\x7f/\\\\:*?"<>|]+~u', ' ', $name) ?? '');
    $name = ltrim($name, '. ');
    if ($name === '' || strlen($name) > 200) {
        throw new ApiError(400, "$what ist leer, zu lang oder enthält ungültige Zeichen.");
    }
    return $name;
}

function targetPath(string $area, string $category, string $name): string
{
    $folder = ['music' => 'Musik', 'atmosphere' => 'Atmosphaere', 'ambient' => 'Ambient', 'sounds' => 'Sounds'][$area]
        ?? throw new ApiError(400, 'Unbekannter Bereich.');
    foreach (entries(AUDIO_DIR) as $existing) {
        if (areaOf($existing) === $area) {
            $folder = $existing;
            break;
        }
    }
    if (!isAudioName($name)) {
        throw new ApiError(400, 'Nur MP3, M4A und WAV sind möglich.');
    }
    return $folder . '/' . ($category === '' ? '' : cleanName($category, 'Die Kategorie') . '/') . cleanName($name, 'Der Dateiname');
}

function looksLikeAudio(string $file, string $extension): bool
{
    $head = (string) file_get_contents($file, false, null, 0, 8192);
    return match ($extension) {
        'mp3' => str_starts_with($head, 'ID3') || preg_match('/\xFF[\xE2-\xFF]/', $head) === 1,
        'm4a' => substr($head, 4, 4) === 'ftyp',
        'wav' => str_starts_with($head, 'RIFF') && substr($head, 8, 4) === 'WAVE',
        default => false,
    };
}

/**
 * Nimmt ein Teilstueck entgegen und haengt es an. Antwort: wie viele Bytes da sind.
 * So laesst sich nach einem Verbindungsabbruch an der richtigen Stelle weitermachen.
 */
function receiveChunk(array $user, string $uploadId, int $offset, int $total, string $area, string $category, string $name): array
{
    if (!preg_match('/^[0-9a-f]{32}$/', $uploadId) || $offset < 0 || $total < 1 || $total > UPLOAD_MAX_BYTES) {
        throw new ApiError(400, 'Die Datei ist leer oder größer als 300 MB.');
    }
    $target = targetPath($area, $category, $name);
    if (file_exists(AUDIO_DIR . '/' . $target)) {
        throw new ApiError(409, 'Eine Datei mit diesem Namen gibt es dort schon.');
    }
    $dir = privateFolder('upload');
    if ($offset === 0) {
        foreach (glob("$dir/*.part") ?: [] as $old) { // liegen gebliebene Reste
            if (filemtime($old) < time() - 86400) {
                @unlink($old);
            }
        }
    }
    $part = "$dir/{$user['id']}-$uploadId.part";
    $handle = fopen($part, 'c+b') ?: throw new RuntimeException('Teildatei nicht beschreibbar');
    flock($handle, LOCK_EX);
    $have = fstat($handle)['size'];
    if ($have === $offset) {
        fseek($handle, 0, SEEK_END);
        $written = stream_copy_to_stream(fopen('php://input', 'rb'), $handle, $total - $have);
        fflush($handle);
        $have += (int) $written;
    }
    flock($handle, LOCK_UN);
    fclose($handle);
    if ($have < $total) {
        return ['received' => $have, 'done' => false];
    }
    if (!looksLikeAudio($part, strtolower(pathinfo($name, PATHINFO_EXTENSION)))) {
        unlink($part);
        throw new ApiError(400, 'Der Inhalt ist keine passende Audiodatei.');
    }
    $path = AUDIO_DIR . '/' . $target;
    if (!is_dir(dirname($path)) && !@mkdir(dirname($path), 0755, true) && !is_dir(dirname($path))) {
        throw new ApiError(503, 'Der Server darf im Ordner rsb_private/audio nicht schreiben.');
    }
    if (!rename($part, $path)) {
        throw new RuntimeException('Hochgeladene Datei nicht verschiebbar');
    }
    chmod($path, 0644);
    return ['received' => $have, 'done' => true, 'id' => 'audio/' . implode('/', array_map('rawurlencode', explode('/', $target)))];
}

/** Verschiebt Dateien in den Papierkorb. @param list<string> $ids */
function trashFiles(array $ids): array
{
    $trash = privateFolder('trash');
    foreach (entries($trash) as $old) {
        if (preg_match('/^(\d+)-[0-9a-f]{8}$/', $old, $m) && (int) $m[1] < time() - TRASH_SECONDS) {
            removeTree("$trash/$old");
        }
    }
    $batch = time() . '-' . bin2hex(random_bytes(4));
    $moved = 0;
    foreach ($ids as $id) {
        $relative = relativePath($id);
        $from = AUDIO_DIR . '/' . $relative;
        if (!is_file($from)) {
            continue;
        }
        $to = "$trash/$batch/$relative";
        if (!is_dir(dirname($to))) {
            mkdir(dirname($to), 0700, true);
        }
        if (rename($from, $to)) {
            $moved++;
            if (substr_count($relative, '/') === 2 && entries(dirname($from)) === []) {
                @unlink(dirname($from) . '/.gitkeep');
                @rmdir(dirname($from)); // leere Kategorie verschwindet mit
            }
        }
    }
    return ['batch' => $batch, 'count' => $moved];
}

function restoreFiles(string $batch): int
{
    $root = privateFolder('trash') . '/' . $batch;
    if (!preg_match('/^\d+-[0-9a-f]{8}$/', $batch) || !is_dir($root)) {
        throw new ApiError(404, 'Im Papierkorb ist davon nichts mehr.');
    }
    $count = 0;
    $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
    foreach (iterator_to_array($files) as $file) {
        $to = AUDIO_DIR . substr($file->getPathname(), strlen($root));
        if (!is_dir(dirname($to))) {
            mkdir(dirname($to), 0755, true);
        }
        if (!file_exists($to) && rename($file->getPathname(), $to)) {
            $count++;
        }
    }
    return $count;
}

/** Loescht endgueltig; nur fuer abgelaufene Papierkorb-Eintraege. */
function removeTree(string $dir): void
{
    $items = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($items as $item) {
        $item->isDir() && !$item->isLink() ? rmdir($item->getPathname()) : unlink($item->getPathname());
    }
    rmdir($dir);
}

/** @param list<string> $ids @param list<string> $add @param list<string> $remove */
function changeTags(array $ids, array $add, array $remove): void
{
    $clean = static function (string $tag): string {
        $tag = trim(preg_replace('/[\s,;#*?]+/u', ' ', $tag) ?? '');
        if ($tag === '' || mb_strlen($tag) > 40) {
            throw new ApiError(400, 'Ein Schlagwort braucht 1 bis 40 Zeichen.');
        }
        return mb_strtolower($tag);
    };
    $add = array_map($clean, $add);
    $remove = array_map($clean, $remove);
    array_walk($ids, static fn(string $id) => existingPath($id));
    transaction(static function () use ($ids, $add, $remove): void {
        foreach ($ids as $id) {
            foreach ($add as $tag) {
                query('INSERT OR IGNORE INTO tags (file, tag) VALUES (?, ?)', [$id, $tag]);
            }
            foreach ($remove as $tag) {
                query('DELETE FROM tags WHERE file = ? AND tag = ?', [$id, $tag]);
            }
        }
    });
}
