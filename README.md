# RPG Soundboard

Web-App für Handy und Tablet, die Musik, Ambient-Klänge und Geräusche für eine Rollenspielrunde mischt.
PHP (ab 8.2, mit `pdo_sqlite`) und Vanilla-JavaScript, mit SQLite und ohne Build-Schritt.

## Installation

Beide Ordner nebeneinander auf den Server legen, HTTPS muss aktiv sein:

```
rsb.gemor.de/     Webverzeichnis der Domain
rsb_private/      nicht öffentlich erreichbar
```

Bei Updates beide Ordner überschreiben. Audiodateien und Datenbank bleiben dabei erhalten.
PHP braucht Schreibrechte in `rsb_private`.

### Hochladen über GitHub

Unter „Settings > Secrets and variables > Actions“ einmalig anlegen:

| Art | Name | Inhalt |
| --- | --- | --- |
| Secret | `SFTP_HOST` | Servername ohne `sftp://` |
| Secret | `SFTP_USER` | Benutzername |
| Secret | `SFTP_PASSWORD` | Passwort |
| Variable | `SFTP_PUBLIC_PATH` | Pfad zu `rsb.gemor.de`, wie er nach der SFTP-Anmeldung lautet |
| Variable | `SFTP_PRIVATE_PATH` | Pfad zu `rsb_private`, im selben Ordner wie `rsb.gemor.de` |
| Variable | `SFTP_PORT` | optional, Standard 22 |
| Variable | `SFTP_KNOWN_HOSTS` | empfohlen: Ausgabe von `ssh-keyscan -p <Port> <Host>`, damit das Passwort nur an den echten Server geht |

Danach „Actions > Auf den Server hochladen > Run workflow“. Der Upload löscht auf dem Server nichts
und überspringt `audio/`; dort werden nur die drei Hauptordner angelegt, falls sie fehlen.

## Erste Anmeldung

Beim ersten Aufruf legst du den ersten Admin an. Dafür fragt die App nach einem Einrichtungscode.
Er steht auf dem Server in `rsb_private/config/setup-code.txt`, sobald die Seite einmal geöffnet wurde.
Weitere Benutzer legt ein Admin unter „Einstellungen > Benutzer verwalten“ an.

| Rolle | Darf |
| --- | --- |
| Benutzer | alles abspielen und suchen, eigene Favoriten anlegen |
| Admin | zusätzlich Dateien hochladen und löschen, Schlagworte pflegen, Benutzer verwalten |

Passwort des letzten Admins vergessen: `rsb_private/database/rsb.sqlite` per SFTP umbenennen, dann beginnt
die Einrichtung von vorn. Benutzer, Favoriten und Schlagworte sind dann weg, die Audiodateien bleiben.

## Audiodateien ablegen

Am einfachsten in der App über das Upload-Symbol oben im jeweiligen Bereich (bis 300 MB je Datei). Große Mengen gehen auch per SFTP:

```
rsb_private/audio/
  Musik/Mittelalter/Laute.mp3
  Atmosphaere/Happy/Dorffest.mp3
  Atmosphaere/Dark/Tiefes Verlies.mp3
  Ambient/Natur/Regen.mp3        jeder Bereich geht auch ohne Unterordner
  Sounds/Kampf/Schwerthieb.mp3
```

- Jeder Unterordner ist eine Kategorie und erscheint automatisch.
- Der Titel kommt aus dem Dateinamen: `01 - Dunkler_Wald.mp3` erscheint als „Dunkler Wald“.
- Per SFTP abgelegte Dateien erscheinen nach „Einstellungen > Dateien neu einlesen“ oder beim nächsten Start.
- Dateien, die noch im alten Ordner `rsb.gemor.de/audio` liegen, zieht die App beim nächsten Start selbst um.
- Gelöschte Dateien liegen noch mindestens 30 Tage in `rsb_private/trash`.
- Schlagworte und Favoriten hängen am Dateipfad. Wer eine Datei per SFTP umbenennt oder verschiebt, löst die Verbindung.

## Verhalten

- **Musik und Atmosphäre:** je ein Titel, beide laufen nebeneinander. Ein neuer Titel wird übergeblendet (1 bis 15 Sekunden) oder sofort gewechselt. Atmosphäre wiederholt sich am Ende oder geht zum nächsten Titel.
- **Continuous Play:** Nach einem Musiktitel folgt ein zufälliger anderer aus derselben Kategorie; keiner kommt doppelt, bevor alle dran waren. Aus Favoriten, Suche oder Soundset gestartet, wählt es unter den dort gezeigten Musiktiteln. Alternativen oben im Bereich Musik: „Wiederholen“ und „Einmal“.
- **Symbole:** Die meisten Tasten sind Icons. Eine Erklärung steht unter „Einstellungen > Was bedeuten die Symbole?“.
- **Musikzeile:** Solange Musik läuft, zeigt die Leiste in jedem Bereich Spielzeit und Restzeit und hat eine Taste für Pause.
- **Ambient:** beliebig viele Klänge gleichzeitig, standardmäßig in Schleife.
- **Sounds:** beliebig viele verschiedene gleichzeitig, standardmäßig einmalig.
- **Stoppen:** Ein zweiter Tipp auf etwas Laufendes blendet es in knapp einer Sekunde aus und stoppt es, in allen Bereichen.
- **Schleife:** Taste neben jedem Ambient-Klang und Sound. Sie wirkt auch, während die Datei läuft, und bleibt je Datei gespeichert.
- **Soundsets:** stellen für jede Szene eines Abenteuers Dateien aus allen Bereichen zusammen. Der große Startknopf spielt die jeweils zuerst ausgewählte Musik und Atmosphäre und alle Ambient-Klänge des Sets und löst ab, was vorher lief. Sounds startet man einzeln. Soundsets gehören zum Benutzerkonto.
- **Favoriten:** Der Stern neben jeder Datei legt sie auf die Favoritenseite, gemischt aus allen Bereichen. Eigene Kategorien (etwa „Taverne“) filtern dort mit einem Tipp. Eine Datei kann in mehreren Kategorien stehen. Favoriten gehören zum Benutzerkonto und erscheinen auf jedem Gerät. Wer auf zwei Geräten gleichzeitig ändert: Der jüngere Stand gewinnt.
- **Laufendes:** Die Leiste unten (auf dem Tablet im Querformat die Spalte rechts) zeigt alles, was läuft, in der Farbe des Bereichs. Ein Tipp stoppt den Eintrag.
- **Suche:** nach Titel, Schlagwort und Kategorie. `*` steht für beliebig viele Zeichen, `?` für genau eines.
- **Regler im Kopf:** In Musik, Atmosphäre, Ambient und Sounds sitzt der Regler des Bereichs direkt neben dem Namen.
- **Regler:** Gesamt, Musik, Atmosphäre, Ambient, Sounds und je ein Regler pro laufendem Ambient-Klang. Alles wird auf dem Gerät gespeichert.

## Bekannte Grenzen

- Die Oberfläche startet auch ohne Netz, die Audiodateien brauchen aber den Server.
- Bei gesperrtem Bildschirm kann vor allem iOS den Ton anhalten. Die App hält den Bildschirm deshalb wach, solange etwas läuft.

## Entwicklung

```
tools/demo-audio.sh                          # künstliche Testklänge (ffmpeg)
PHP_CLI_SERVER_WORKERS=6 php -S 127.0.0.1:8099 -t rsb.gemor.de
node tests/api.test.cjs                      # Rechte, Upload, Auslieferung
node tests/app.test.cjs                      # Bedienung im Browser, braucht Playwright
```

Die Tests legen Benutzer und Dateien an und erwarten eine frische Datenbank; am besten in einer Kopie laufen
lassen und `RSB_PRIVATE` auf deren `rsb_private` setzen. Die Versionsnummer steht nur in
`rsb_private/src/version.php`; bei jeder Auslieferung erhöhen.
