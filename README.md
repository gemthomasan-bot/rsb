# RPG Soundboard

Web-App für Handy und Tablet, die Musik, Ambient-Klänge und Geräusche für eine Rollenspielrunde mischt.
PHP (ab 8.1) und Vanilla-JavaScript, ohne Datenbank und ohne Build-Schritt.

## Installation

Beide Ordner nebeneinander auf den Server legen, HTTPS muss aktiv sein:

```
rsb.gemor.de/     Webverzeichnis der Domain
rsb_private/      nicht öffentlich erreichbar
```

Bei Updates beide Ordner überschreiben. Eigene Dateien unter `audio/` bleiben dabei erhalten.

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

## Audiodateien ablegen

Jeder Unterordner ist eine Kategorie und erscheint automatisch in der App:

```
rsb.gemor.de/audio/
  Atmosphaere/Happy/Dorffest.mp3
  Atmosphaere/Dark/Tiefes Verlies.mp3
  Ambient/Natur/Regen.mp3        Ambient geht auch ohne Unterordner
  Sounds/Kampf/Schwerthieb.mp3
```

- Der Titel kommt aus dem Dateinamen: `01 - Dunkler_Wald.mp3` erscheint als „Dunkler Wald“.
- Neben MP3 gehen auch M4A und WAV.
- Neue Dateien erscheinen nach „Einstellungen > Dateien neu einlesen“ oder beim nächsten Start.
- Audiodateien sind per `.gitignore` ausgeschlossen, weil das Repository öffentlich ist.

## Verhalten

- **Atmosphäre:** immer ein Titel. Ein neuer wird übergeblendet (1 bis 15 Sekunden) oder sofort gewechselt. Am Ende wiederholt er sich, oder der nächste Titel der Kategorie folgt.
- **Ambient:** beliebig viele Klänge gleichzeitig, standardmäßig in Schleife.
- **Sounds:** beliebig viele gleichzeitig, standardmäßig einmalig. Ohne Schleife startet jeder Tipp den Sound zusätzlich, mit Schleife schaltet er ein und aus.
- **Schleife:** Taste neben jedem Ambient-Klang und Sound. Sie wirkt auch, während die Datei läuft, und bleibt je Datei gespeichert.
- **Favoriten:** Der Stern neben jeder Datei legt sie auf die Favoritenseite, gemischt aus allen Bereichen. Eigene Kategorien (etwa „Taverne“) filtern dort mit einem Tipp. Eine Datei kann in mehreren Kategorien stehen. Favoriten werden je Gerät gespeichert.
- **Laufendes:** Die Leiste unten (auf dem Tablet im Querformat die Spalte rechts) zeigt alles, was läuft, in der Farbe des Bereichs. Ein Tipp stoppt den Eintrag.
- **Regler:** Gesamt, Atmosphäre, Ambient, Sounds und je ein Regler pro laufendem Ambient-Klang. Alles wird auf dem Gerät gespeichert.

## Bekannte Grenzen

- Es gibt keine Anmeldung: Wer die Adresse kennt, kann die Dateien abspielen.
- Die Oberfläche startet auch ohne Netz, die Audiodateien brauchen aber den Server.
- Bei gesperrtem Bildschirm kann vor allem iOS den Ton anhalten. Die App hält den Bildschirm deshalb wach, solange etwas läuft.

## Entwicklung

```
tools/demo-audio.sh                          # künstliche Testklänge (ffmpeg)
PHP_CLI_SERVER_WORKERS=4 php -S 127.0.0.1:8099 -t rsb.gemor.de
node tests/app.test.cjs                      # braucht Playwright
```

Die Versionsnummer steht nur in `rsb_private/src/version.php`; bei jeder Auslieferung erhöhen.
