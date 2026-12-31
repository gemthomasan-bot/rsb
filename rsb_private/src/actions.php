<?php
declare(strict_types=1);

/** Alle schreibenden Aufrufe. Jede Aktion prueft ihre Rechte selbst als Erstes. */
function handleAction(): never
{
    // Schutz vor fremden Seiten (CSRF): Diesen Kopf kann eine andere Website nicht mitschicken.
    if ($_SERVER['REQUEST_METHOD'] !== 'POST' || ($_SERVER['HTTP_X_RSB'] ?? '') !== '1') {
        throw new ApiError(403, 'Unzulässiger Aufruf.');
    }
    $action = is_string($_GET['do'] ?? null) ? $_GET['do'] : '';
    if ($action === 'upload') {
        $user = requireAdmin();
        $get = static fn(string $key): string => is_string($_GET[$key] ?? null) ? $_GET[$key] : '';
        respond(receiveChunk($user, $get('id'), (int) $get('offset'), (int) $get('total'), $get('area'), $get('category'), $get('name')));
    }

    $raw = (string) file_get_contents('php://input', false, null, 0, 1048576);
    $input = json_decode($raw, true);
    $input = is_array($input) ? $input : [];
    $text = static fn(string $key): string => is_string($input[$key] ?? null) ? mb_substr($input[$key], 0, 500) : '';
    $list = static fn(string $key): array => array_values(array_filter(array_slice(is_array($input[$key] ?? null) ? $input[$key] : [], 0, 2000), 'is_string'));
    $number = static fn(string $key): int => is_int($input[$key] ?? null) ? $input[$key] : 0;

    switch ($action) {
        case 'login':
            login(trim($text('name')), $text('password'));
            respond(['ok' => true]);
        case 'setup':
            setupFirstAdmin($text('code'), $text('name'), $text('password'));
            respond(['ok' => true]);
        case 'logout':
            logout();
            respond(['ok' => true]);
        case 'password':
            changeOwnPassword(requireUser(), $text('old'), $text('password'));
            respond(['ok' => true]);
        case 'prefs':
            $user = requireUser();
            // Als Objekte behandeln: aus einem leeren {} darf kein [] werden
            $object = json_decode($raw)->prefs ?? null;
            $prefs = json_encode($object, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
            if (!is_object($object) || strlen($prefs) > 500000) {
                throw new ApiError(400, 'Die Favoriten konnten nicht gespeichert werden.');
            }
            query('UPDATE users SET prefs = ? WHERE id = ?', [$prefs, $user['id']]);
            respond(['ok' => true]);
        case 'set-save':
            $user = requireUser();
            $id = saveSoundset($user['id'], $number('id'), $text('adventure'), $text('scene'), $list('items'));
            respond(['id' => $id, 'sets' => listSoundsets($user['id'])]);
        case 'set-delete':
            $user = requireUser();
            query('DELETE FROM soundsets WHERE id = ? AND user_id = ?', [$number('id'), $user['id']]);
            respond(['sets' => listSoundsets($user['id'])]);
        case 'adventure-rename':
            $user = requireUser();
            renameAdventure($user['id'], $text('from'), $text('to'));
            respond(['sets' => listSoundsets($user['id'])]);
        case 'tags':
            requireAdmin();
            changeTags($list('ids'), $list('add'), $list('remove'));
            respond(['ok' => true]);
        case 'delete':
            requireAdmin();
            respond(trashFiles($list('ids')));
        case 'restore':
            requireAdmin();
            respond(['count' => restoreFiles($text('batch'))]);
        case 'users':
            requireAdmin();
            respond(['users' => listUsers()]);
        case 'user-create':
            requireAdmin();
            createUser($text('name'), $text('password'), $text('role'));
            respond(['users' => listUsers()]);
        case 'user-update':
            requireAdmin();
            updateUser($number('id'), $text('name'), $text('role'), $text('password'));
            respond(['users' => listUsers()]);
        case 'user-delete':
            if (requireAdmin()['id'] === $number('id')) {
                throw new ApiError(400, 'Du kannst dich nicht selbst löschen.');
            }
            deleteUser($number('id'));
            respond(['users' => listUsers()]);
        default:
            throw new ApiError(404, 'Unbekannte Aktion.');
    }
}
