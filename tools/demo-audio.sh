#!/bin/sh
# Erzeugt kuenstliche Klaenge zum Ausprobieren und Testen (braucht ffmpeg).
# Aufruf: tools/demo-audio.sh [Zielordner], Standard: rsb_private/audio
set -eu
out="${1:-$(dirname "$0")/../rsb_private/audio}"
mkdir -p "$out/Musik/Mittelalter" "$out/Atmosphaere/Happy" "$out/Atmosphaere/Dark" "$out/Ambient/Natur" "$out/Sounds/Kampf"
make() { ffmpeg -v error -y -f lavfi -i "$2" -ac 2 -b:a 128k "$out/$1"; }
chord() { echo "aevalsrc='0.12*(sin(2*PI*$1*t)+sin(2*PI*$2*t)+sin(2*PI*$3*t))*(0.7+0.3*sin(2*PI*$4*t))':d=20:s=44100"; }
make "Musik/Mittelalter/Fidel.mp3" "$(chord 392 494 587 3)"
make "Musik/Mittelalter/Laute.mp3" "$(chord 330 415 494 4)"
make "Musik/Mittelalter/Trommel.mp3" "$(chord 110 165 220 5)"
make "Atmosphaere/Happy/01 - Dorffest.mp3" "$(chord 262 330 392 2)"
make "Atmosphaere/Happy/02 - Gute_Reise.mp3" "$(chord 294 370 440 1.5)"
make "Atmosphaere/Dark/Tiefes Verlies.mp3" "$(chord 73 87 110 0.2)"
make "Atmosphaere/Dark/Düsterer Wald #2.mp3" "$(chord 82 98 123 0.3)"
make "Ambient/Natur/Regen.mp3" "anoisesrc=c=white:a=0.15:d=9:r=44100"
make "Ambient/Natur/Wind.mp3" "anoisesrc=c=brown:a=0.5:d=9:r=44100"
make "Sounds/Kampf/Schwerthieb.mp3" "aevalsrc='0.5*exp(-6*t)*(sin(2*PI*1900*t)+sin(2*PI*2730*t))/2':d=1:s=44100"
make "Sounds/Kampf/Explosion.mp3" "anoisesrc=c=brown:a=0.9:d=2:r=44100,afade=t=out:d=2"
echo kaputt > "$out/Sounds/Kampf/Defekt.mp3" # absichtlich ungueltig, fuer den Fehlertest
