#!/bin/bash
# Laedt die App per SFTP hoch. Werte kommen aus der Umgebung, siehe README.
# Loescht auf dem Server nie etwas und fasst vorhandene Audiodateien nicht an.
set -euo pipefail
cd "$(dirname "$0")/.."

for name in SFTP_HOST SFTP_USER SFTP_PASSWORD SFTP_PUBLIC_PATH SFTP_PRIVATE_PATH; do
  if [ -z "${!name:-}" ]; then echo "::error::$name ist nicht gesetzt."; exit 1; fi
  if [ "$name" != SFTP_PASSWORD ] && [[ "${!name}" == *[\"\\$'\n']* ]]; then
    echo "::error::$name enthaelt unzulaessige Zeichen."; exit 1
  fi
done
port="${SFTP_PORT:-22}"
[[ "$port" =~ ^[0-9]+$ ]] || { echo "::error::SFTP_PORT muss eine Zahl sein."; exit 1; }
public="${SFTP_PUBLIC_PATH%/}"
private="${SFTP_PRIVATE_PATH%/}"

# index.php sucht rsb_private direkt neben dem Webverzeichnis.
if [ "$(basename "$private")" != rsb_private ] || [ "$(dirname "$private")" != "$(dirname "$public")" ]; then
  echo "::error::SFTP_PRIVATE_PATH muss rsb_private heissen und neben SFTP_PUBLIC_PATH liegen."; exit 1
fi

known_hosts="$(mktemp)"
trap 'rm -f "$known_hosts"' EXIT
if [ -n "${SFTP_KNOWN_HOSTS:-}" ]; then
  printf '%s\n' "$SFTP_KNOWN_HOSTS" > "$known_hosts"
else
  ssh-keyscan -T 15 -p "$port" -- "$SFTP_HOST" > "$known_hosts" 2>/dev/null || true
  [ -s "$known_hosts" ] || { echo "::error::Server nicht erreichbar. SFTP_HOST und SFTP_PORT pruefen."; exit 1; }
  echo "::warning::SFTP_KNOWN_HOSTS ist leer, der Server wird ungeprueft akzeptiert. Fingerabdruecke:"
  ssh-keygen -lf "$known_hosts" | awk '{print $1, $2, $NF}'
fi

export LFTP_PASSWORD="$SFTP_PASSWORD"
# Privater Teil zuerst, damit die Webseite nie auf fehlende Dateien trifft.
# audio/ bleibt aussen vor, nur die Hauptordner werden bei Bedarf angelegt.
# Datenbank, Papierkorb und Einrichtungscode liegen nicht im Repository und bleiben unberuehrt.
lftp -f /dev/stdin <<LFTP
set cmd:fail-exit yes
set net:max-retries 2
set net:timeout 20
set sftp:auto-confirm no
set sftp:connect-program "ssh -a -x -o UserKnownHostsFile=$known_hosts -o StrictHostKeyChecking=yes -o PubkeyAuthentication=no"
open --user "$SFTP_USER" --env-password -p $port "sftp://$SFTP_HOST"
mirror --reverse --no-perms --verbose --exclude ^audio/ rsb_private "$private"
mirror --reverse --no-perms --verbose rsb.gemor.de "$public"
set cmd:fail-exit no
mkdir -p -f "$private/audio/Musik" "$private/audio/Atmosphaere" "$private/audio/Ambient" "$private/audio/Sounds"
set cmd:fail-exit yes
cls -1 "$public/index.php" "$private/src/version.php" "$private/audio"
LFTP
echo "Hochladen abgeschlossen."
