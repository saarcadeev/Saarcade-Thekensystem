# Saarcade Kasse - Waechter fuer Chrome (29.11.2026)
# Startet die Kasse in Chrome und startet sie neu, wenn Chrome beendet wurde (Absturz, Alt+F4, Update).
#
# Unterschied zum alten Skript: Es wird NICHT gewartet, bis "das eigene" Chrome endet, sondern alle
# 5 Sekunden nachgesehen, ob ein Chrome mit dem Kassen-Profil laeuft. Laeuft eins, passiert nichts.
# So entstehen beim Hochfahren keine Neustart-Schleifen und keine doppelten Fenster.
#
# Beenden (z. B. fuer Wartung): zuerst das minimierte Fenster "Saarcade Kasse - Waechter" schliessen,
# dann Chrome mit Alt+F4.
# Protokoll: kasse-log.txt im selben Ordner (jede Zeile = ein Start von Chrome mit Grund).

$ordner = Split-Path -Parent $MyInvocation.MyCommand.Path
$adressDatei = Join-Path $ordner 'kasse-adresse.txt'
$log = Join-Path $ordner 'kasse-log.txt'
$profil = Join-Path $env:LOCALAPPDATA 'SaarcadeKasseChrome'

$Host.UI.RawUI.WindowTitle = 'Saarcade Kasse - Waechter'

function Write-Log($text) {
    $zeile = '{0}  {1}' -f (Get-Date -Format 'dd.MM.yyyy HH:mm:ss'), $text
    Write-Host $zeile
    try { Add-Content -Path $log -Value $zeile -Encoding UTF8 } catch {}
}

# Adresse der Kasse
if (-not (Test-Path $adressDatei)) {
    Write-Host 'Die Datei kasse-adresse.txt fehlt. Bitte die Adresse der Kasse hineinschreiben, z. B. https://....vercel.app/kasse' -ForegroundColor Red
    Read-Host 'Enter zum Beenden'
    exit 1
}
$url = ([IO.File]::ReadAllText($adressDatei)).Trim()

# Chrome suchen
$chrome = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) {
    Write-Host 'chrome.exe nicht gefunden.' -ForegroundColor Red
    Read-Host 'Enter zum Beenden'
    exit 1
}

# Protokoll klein halten (nur die letzten 500 Zeilen)
if (Test-Path $log) {
    try { $alt = Get-Content $log -Tail 500; Set-Content -Path $log -Value $alt -Encoding UTF8 } catch {}
}
Write-Log "Waechter gestartet ($url)"

# 1. Warten, bis das Internet da ist (nach dem Einschalten braucht das WLAN etwas), hoechstens 2 Minuten
for ($i = 0; $i -lt 24; $i++) {
    try { Invoke-WebRequest -UseBasicParsing -Method Head -TimeoutSec 3 $url | Out-Null; break } catch { Start-Sleep 5 }
}

function Test-KasseLaeuft {
    # Laeuft ein Chrome mit dem Kassen-Profil? (andere Chrome-Fenster zaehlen nicht)
    $p = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profil) }
    return [bool]$p
}

function Start-Kasse($grund) {
    # Nach hartem Ausschalten keine Leiste "Seiten wiederherstellen?"
    $prefs = Join-Path $profil 'Default\Preferences'
    if (Test-Path $prefs) {
        try {
            $q = [char]34
            $t = [IO.File]::ReadAllText($prefs)
            $t = $t.Replace('exit_type' + $q + ':' + $q + 'Crashed', 'exit_type' + $q + ':' + $q + 'Normal').Replace('exited_cleanly' + $q + ':false', 'exited_cleanly' + $q + ':true')
            [IO.File]::WriteAllText($prefs, $t)
        } catch {}
    }
    Write-Log "Chrome wird gestartet: $grund"
    Start-Process -FilePath $chrome -ArgumentList @(
        "--user-data-dir=`"$profil`"",
        '--no-first-run',
        '--no-default-browser-check',
        '--hide-crash-restore-bubble',
        '--disable-background-mode',
        '--disable-features=Translate',
        '--kiosk-printing',
        '--disable-pinch',
        '--overscroll-history-navigation=0',
        '--kiosk',
        $url
    )
}

# 2. Ueberwachen
$starts = New-Object System.Collections.Generic.List[datetime]
$ersterStart = $true
while ($true) {
    if (-not (Test-KasseLaeuft)) {
        # Bremse: mehr als 5 Starts in 2 Minuten -> 1 Minute Pause (statt Dauer-Neustart)
        $jetzt = Get-Date
        $starts.RemoveAll({ param($d) ($jetzt - $d).TotalSeconds -gt 120 }) | Out-Null
        if ($starts.Count -ge 5) {
            Write-Log 'Chrome geht immer wieder aus - 1 Minute Pause'
            Start-Sleep 60
            $starts.Clear()
            continue
        }
        Start-Kasse $(if ($ersterStart) { 'Systemstart' } else { 'Chrome war beendet' })
        $ersterStart = $false
        $starts.Add($jetzt)
        # Chrome Zeit zum Hochfahren lassen, bevor wieder geprueft wird
        Start-Sleep 15
    }
    Start-Sleep 5
}
