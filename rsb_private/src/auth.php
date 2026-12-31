<?php
declare(strict_types=1);

const PASSWORD_MIN = 12;
const FAILURE_WINDOW = 900;
const FAILURES_PER_NAME = 10;
const FAILURES_PER_IP = 40;

/** @return array{id:int,name:string,role:string}|null */
function currentUser(): ?array
{
    static $user = false;
    if ($user !== false) {
        return $user;
    }
    $token = $_COOKIE[SESSION_COOKIE] ?? '';
    if (!is_string($token) || !preg_match('/^[0-9a-f]{64}$/', $token)) {
        return $user = null;
    }
    $hash = hash('sha256', $token);
    $row = query(
        'SELECT u.id, u.name, u.role, s.used_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.used_at > ?',
        [$hash, time() - SESSION_SECONDS]
    )->fetch();
    if (!$row) {
        return $user = null;
    }
    if ($row['used_at'] < time() - 86400) { // hoechstens einmal am Tag schreiben
        query('UPDATE sessions SET used_at = ? WHERE token_hash = ?', [time(), $hash]);
        sessionCookie($token, time() + SESSION_SECONDS);
    }
    return $user = ['id' => (int) $row['id'], 'name' => $row['name'], 'role' => $row['role']];
}

function requireUser(): array
{
    return currentUser() ?? throw new ApiError(401, 'Bitte melde dich an.', needsSetup() ? 'first-admin' : 'login');
}

function requireAdmin(): array
{
    $user = requireUser();
    if ($user['role'] !== 'admin') {
        throw new ApiError(403, 'Das darf nur ein Admin.');
    }
    return $user;
}

function sessionCookie(string $token, int $expires): void
{
    $https = ($_SERVER['HTTPS'] ?? 'off') !== 'off' && ($_SERVER['HTTPS'] ?? '') !== '' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
    $local = in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true);
    setcookie(SESSION_COOKIE, $token, [
        'expires' => $expires, 'path' => '/', 'httponly' => true, 'samesite' => 'Lax',
        'secure' => $https || !$local, // ohne HTTPS nur auf dem eigenen Rechner zum Entwickeln
    ]);
}

function startSession(int $userId): void
{
    $token = bin2hex(random_bytes(32));
    query('DELETE FROM sessions WHERE used_at <= ?', [time() - SESSION_SECONDS]);
    query('INSERT INTO sessions (token_hash, user_id, used_at) VALUES (?, ?, ?)', [hash('sha256', $token), $userId, time()]);
    sessionCookie($token, time() + SESSION_SECONDS);
}

function login(string $name, string $password): void
{
    $ip = hash('sha256', 'rsb' . ($_SERVER['REMOTE_ADDR'] ?? ''));
    $since = time() - FAILURE_WINDOW;
    $key = mb_strtolower($name);
    query('DELETE FROM login_failures WHERE failed_at <= ?', [$since]);
    $byName = (int) query('SELECT COUNT(*) FROM login_failures WHERE name = ? AND ip_hash = ?', [$key, $ip])->fetchColumn();
    $byIp = (int) query('SELECT COUNT(*) FROM login_failures WHERE ip_hash = ?', [$ip])->fetchColumn();
    if ($byName >= FAILURES_PER_NAME || $byIp >= FAILURES_PER_IP) {
        throw new ApiError(429, 'Zu viele Fehlversuche. Bitte warte 15 Minuten.');
    }
    $user = query('SELECT id, password_hash FROM users WHERE name = ?', [$name])->fetch();
    // Auch bei unbekanntem Namen rechnen, damit die Antwortzeit nichts verraet
    $hash = $user['password_hash'] ?? password_hash('unbekannt', PASSWORD_DEFAULT);
    if (!password_verify($password, $hash) || !$user) {
        query('INSERT INTO login_failures VALUES (?, ?, ?)', [$ip, $key, time()]);
        throw new ApiError(400, 'Name oder Passwort stimmt nicht.');
    }
    query('DELETE FROM login_failures WHERE name = ? AND ip_hash = ?', [$key, $ip]);
    startSession((int) $user['id']);
}

function logout(): void
{
    $token = $_COOKIE[SESSION_COOKIE] ?? '';
    if (is_string($token)) {
        query('DELETE FROM sessions WHERE token_hash = ?', [hash('sha256', $token)]);
    }
    sessionCookie('', 1);
}

// --- Erster Admin: nur mit dem Code, der auf dem Server liegt ---

function needsSetup(): bool
{
    if ((int) query('SELECT COUNT(*) FROM users')->fetchColumn() > 0) {
        return false;
    }
    $file = privateFolder('config') . '/setup-code.txt';
    if (!is_file($file)) {
        // "x": bei zwei gleichzeitigen Aufrufen gewinnt der erste Code
        $handle = @fopen($file, 'x');
        if ($handle) {
            fwrite($handle, strtoupper(bin2hex(random_bytes(8))) . "\n");
            fclose($handle);
            chmod($file, 0600);
        }
    }
    return true;
}

function setupFirstAdmin(string $code, string $name, string $password): void
{
    if (!needsSetup()) {
        throw new ApiError(403, 'Die Einrichtung ist bereits abgeschlossen.');
    }
    $file = PRIVATE_DIR . '/config/setup-code.txt';
    $expected = trim((string) @file_get_contents($file));
    if ($expected === '' || !hash_equals($expected, strtoupper(trim($code)))) {
        sleep(1);
        throw new ApiError(400, 'Der Einrichtungscode stimmt nicht.');
    }
    $id = transaction(static function () use ($name, $password): int {
        if ((int) query('SELECT COUNT(*) FROM users')->fetchColumn() > 0) {
            throw new ApiError(403, 'Die Einrichtung ist bereits abgeschlossen.');
        }
        return createUser($name, $password, 'admin');
    });
    @unlink($file);
    startSession($id);
}

// --- Benutzer ---

function checkPassword(string $password): string
{
    if (mb_strlen($password) < PASSWORD_MIN) {
        throw new ApiError(400, 'Das Passwort braucht mindestens ' . PASSWORD_MIN . ' Zeichen.');
    }
    if (strlen($password) > 72) { // bcrypt wertet nur 72 Bytes aus
        throw new ApiError(400, 'Das Passwort ist zu lang.');
    }
    return password_hash($password, PASSWORD_DEFAULT);
}

function checkUserName(string $name, int $ownId = 0): string
{
    $name = trim($name);
    if (!preg_match('/^[\p{L}\p{N}][\p{L}\p{N} ._@-]{1,59}$/u', $name)) {
        throw new ApiError(400, 'Der Name braucht 2 bis 60 Zeichen: Buchstaben, Ziffern, Leerzeichen und . _ @ -');
    }
    if (query('SELECT 1 FROM users WHERE name = ? AND id <> ?', [$name, $ownId])->fetch()) {
        throw new ApiError(409, 'Diesen Namen gibt es schon.');
    }
    return $name;
}

function checkRole(string $role): string
{
    return in_array($role, ['admin', 'user'], true) ? $role : throw new ApiError(400, 'Unbekannte Rolle.');
}

function createUser(string $name, string $password, string $role): int
{
    query(
        'INSERT INTO users (name, password_hash, role, created_at) VALUES (?, ?, ?, ?)',
        [checkUserName($name), checkPassword($password), checkRole($role), time()]
    );
    return (int) db()->lastInsertId();
}

/** @return list<array{id:int,name:string,role:string}> */
function listUsers(): array
{
    return query('SELECT id, name, role FROM users ORDER BY name COLLATE NOCASE')->fetchAll();
}

function keepOneAdmin(int $exceptId): void
{
    if (!query("SELECT 1 FROM users WHERE role = 'admin' AND id <> ?", [$exceptId])->fetch()) {
        throw new ApiError(400, 'Es muss mindestens ein Admin übrig bleiben.');
    }
}

function updateUser(int $id, string $name, string $role, string $password): void
{
    transaction(static function () use ($id, $name, $role, $password): void {
        if (!query('SELECT 1 FROM users WHERE id = ?', [$id])->fetch()) {
            throw new ApiError(404, 'Diesen Benutzer gibt es nicht mehr.');
        }
        if (checkRole($role) !== 'admin') {
            keepOneAdmin($id);
        }
        query('UPDATE users SET name = ?, role = ? WHERE id = ?', [checkUserName($name, $id), $role, $id]);
        if ($password !== '') {
            query('UPDATE users SET password_hash = ? WHERE id = ?', [checkPassword($password), $id]);
            query('DELETE FROM sessions WHERE user_id = ?', [$id]); // ueberall abmelden
        }
    });
}

function deleteUser(int $id): void
{
    transaction(static function () use ($id): void {
        keepOneAdmin($id);
        query('DELETE FROM users WHERE id = ?', [$id]);
    });
}

function changeOwnPassword(array $user, string $old, string $new): void
{
    $hash = (string) query('SELECT password_hash FROM users WHERE id = ?', [$user['id']])->fetchColumn();
    if (!password_verify($old, $hash)) {
        sleep(1);
        throw new ApiError(400, 'Das bisherige Passwort stimmt nicht.');
    }
    query('UPDATE users SET password_hash = ? WHERE id = ?', [checkPassword($new), $user['id']]);
    query('DELETE FROM sessions WHERE user_id = ?', [$user['id']]);
    startSession($user['id']);
}
