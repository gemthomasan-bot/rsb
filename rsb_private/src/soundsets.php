<?php
declare(strict_types=1);

// Soundsets: je Benutzer nach Abenteuer und Szene gespeicherte Dateilisten.
// Eigene Tabelle statt der Voreinstellungen, damit zwei Geraete sich nicht gegenseitig Sets ueberschreiben.

/** @return list<array{id:int,adventure:string,scene:string,items:list<string>}> */
function listSoundsets(int $userId): array
{
    $rows = query('SELECT id, adventure, scene, items FROM soundsets WHERE user_id = ? ORDER BY id', [$userId])->fetchAll();
    return array_map(static fn(array $row): array => ['items' => json_decode($row['items'], true)] + $row, $rows);
}

function soundsetName(string $name, string $what): string
{
    $name = trim(preg_replace('/[\s\x00-\x1f]+/u', ' ', $name) ?? '');
    if ($name === '' || mb_strlen($name) > 60) {
        throw new ApiError(400, "$what braucht 1 bis 60 Zeichen.");
    }
    return $name;
}

/** @param list<string> $items */
function saveSoundset(int $userId, int $id, string $adventure, string $scene, array $items): int
{
    $adventure = soundsetName($adventure, 'Das Abenteuer');
    $scene = soundsetName($scene, 'Die Szene');
    $items = array_values(array_unique($items));
    if ($items === [] || count($items) > 300) {
        throw new ApiError(400, 'Wähle 1 bis 300 Dateien aus.');
    }
    array_walk($items, static fn(string $item) => relativePath($item)); // nur gueltige Kennungen; die Datei selbst darf fehlen
    return transaction(static function () use ($userId, $id, $adventure, $scene, $items): int {
        $twin = query('SELECT id FROM soundsets WHERE user_id = ? AND adventure = ? AND scene = ? AND id <> ?', [$userId, $adventure, $scene, $id]);
        if ($twin->fetch()) {
            throw new ApiError(409, "Die Szene „{$scene}“ gibt es in diesem Abenteuer schon.");
        }
        $json = json_encode($items, JSON_THROW_ON_ERROR);
        if ($id === 0) {
            query('INSERT INTO soundsets (user_id, adventure, scene, items) VALUES (?, ?, ?, ?)', [$userId, $adventure, $scene, $json]);
            return (int) db()->lastInsertId();
        }
        $changed = query('UPDATE soundsets SET adventure = ?, scene = ?, items = ? WHERE id = ? AND user_id = ?', [$adventure, $scene, $json, $id, $userId]);
        return $changed->rowCount() === 1 ? $id : throw new ApiError(404, 'Dieses Soundset gibt es nicht mehr.');
    });
}

function renameAdventure(int $userId, string $from, string $to): void
{
    $to = soundsetName($to, 'Das Abenteuer');
    transaction(static function () use ($userId, $from, $to): void {
        $clash = query(
            'SELECT 1 FROM soundsets a JOIN soundsets b ON a.scene = b.scene AND a.user_id = b.user_id AND a.id <> b.id WHERE a.user_id = ? AND a.adventure = ? AND b.adventure = ?',
            [$userId, $from, $to]
        );
        if (mb_strtolower($from) !== mb_strtolower($to) && $clash->fetch()) {
            throw new ApiError(409, 'In dem anderen Abenteuer gibt es schon eine Szene mit gleichem Namen.');
        }
        query('UPDATE soundsets SET adventure = ? WHERE user_id = ? AND adventure = ?', [$to, $userId, $from]);
    });
}
