<?php
declare(strict_types=1);

const PRIVATE_DIR = __DIR__ . '/..';
const AUDIO_DIR = PRIVATE_DIR . '/audio';
const SESSION_COOKIE = 'rsb_session';
const SESSION_SECONDS = 90 * 86400; // verlaengert sich bei jeder Nutzung

ini_set('display_errors', '0');
ini_set('log_errors', '1');

/** Fachlicher Fehler, dessen Text der Nutzer sehen darf. */
final class ApiError extends RuntimeException
{
    public function __construct(public readonly int $status, string $message, public readonly string $reason = 'error')
    {
        parent::__construct($message);
    }
}

set_exception_handler(static function (Throwable $e): void {
    $known = $e instanceof ApiError;
    if (!$known) {
        error_log('RSB: ' . $e);
    }
    respond(
        ['error' => $known ? $e->getMessage() : 'Auf dem Server ist ein Fehler aufgetreten.', 'reason' => $known ? $e->reason : 'server'],
        $known ? $e->status : 500
    );
});

function respond(array $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    exit(json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR));
}

/** Legt einen Ordner im privaten Bereich bei Bedarf an. */
function privateFolder(string $name): string
{
    $dir = PRIVATE_DIR . '/' . $name;
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new ApiError(503, "Der Server darf den Ordner rsb_private/$name nicht anlegen. Bitte die Schreibrechte prüfen.", 'setup');
    }
    return $dir;
}

function db(): PDO
{
    static $db = null;
    if ($db !== null) {
        return $db;
    }
    if (!extension_loaded('pdo_sqlite')) {
        throw new ApiError(503, 'Auf dem Server fehlt die PHP-Erweiterung pdo_sqlite.', 'setup');
    }
    $db = new PDO('sqlite:' . privateFolder('database') . '/rsb.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    $db->exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON');
    migrate($db);
    return $db;
}

function migrate(PDO $db): void
{
    $files = glob(PRIVATE_DIR . '/migrations/*.sql') ?: [];
    $version = static fn(): int => (int) $db->query('PRAGMA user_version')->fetchColumn();
    if ($version() >= count($files)) {
        return;
    }
    $db->exec('BEGIN IMMEDIATE');
    try {
        for ($i = $version(); $i < count($files); $i++) { // nach der Sperre neu lesen: ein anderer Aufruf war evtl. schneller
            $db->exec((string) file_get_contents($files[$i]));
            $db->exec('PRAGMA user_version = ' . ($i + 1));
        }
        $db->exec('COMMIT');
    } catch (Throwable $e) {
        $db->exec('ROLLBACK');
        throw $e;
    }
}

function query(string $sql, array $values = []): PDOStatement
{
    $statement = db()->prepare($sql);
    $statement->execute($values);
    return $statement;
}

/** @template T @param callable():T $work @return T */
function transaction(callable $work): mixed
{
    db()->exec('BEGIN IMMEDIATE');
    try {
        $result = $work();
        db()->exec('COMMIT');
        return $result;
    } catch (Throwable $e) {
        db()->exec('ROLLBACK');
        throw $e;
    }
}
