<?php
declare(strict_types=1);

// Liest die Audio-Ordner im Webverzeichnis aus.

const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'wav'];
const AREAS = [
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

/** Dateiname zu Anzeigetitel: "01 - Dunkler_Wald.mp3" wird "Dunkler Wald". */
function title(string $filename): string
{
    $name = str_replace('_', ' ', pathinfo($filename, PATHINFO_FILENAME));
    $short = preg_replace('/^\d{1,3}\s*[.\-]\s*(?=\S)|^0\d{0,2}\s+(?=\S)/', '', $name) ?? $name;
    return trim($short) !== '' ? trim($short) : $filename;
}

/** @return list<array{title:string,url:string,size:int}> */
function audioFiles(string $dir, string $url): array
{
    $files = [];
    foreach (entries($dir) as $name) {
        $path = "$dir/$name";
        $extension = strtolower(pathinfo($name, PATHINFO_EXTENSION));
        if (!in_array($extension, AUDIO_EXTENSIONS, true) || !is_file($path) || !is_readable($path)) {
            continue;
        }
        $files[] = [
            'title' => title($name),
            // Aenderungszeit in der Adresse: ausgetauschte Dateien kommen nicht aus dem Browser-Cache
            'url'   => $url . '/' . rawurlencode($name) . '?v=' . (int) filemtime($path),
            'size'  => (int) filesize($path),
        ];
    }
    return $files;
}

/** @return array<string, array{folder:string,files:list<array>,categories:list<array>}> */
function readLibrary(string $root): array
{
    $library = [];
    foreach (AREAS as $area => $aliases) {
        $library[$area] = ['folder' => ucfirst($aliases[0]), 'files' => [], 'categories' => []];
        foreach (entries($root) as $folder) {
            if (!is_dir("$root/$folder") || !in_array(strtolower($folder), $aliases, true)) {
                continue;
            }
            $dir = "$root/$folder";
            $url = 'audio/' . rawurlencode($folder);
            array_push($library[$area]['files'], ...audioFiles($dir, $url));
            foreach (entries($dir) as $category) {
                if (is_dir("$dir/$category")) {
                    $library[$area]['categories'][] = [
                        'name'  => str_replace('_', ' ', $category),
                        'files' => audioFiles("$dir/$category", $url . '/' . rawurlencode($category)),
                    ];
                }
            }
        }
    }
    return $library;
}
