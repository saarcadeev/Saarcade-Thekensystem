# Kasse am Mini-PC mit Chrome und Wächter

Stand 29.11.2026. Ersetzt das alte Chrome-Neustart-Skript (lag nicht im Repo).

## Was der Wächter macht

- Wartet nach dem Einschalten, bis das Internet da ist (höchstens 2 Minuten).
- Startet die Kasse in Chrome im Vollbild (`--kiosk`), mit eigenem Profil
  `%LOCALAPPDATA%\SaarcadeKasseChrome` (Kassen-Login bleibt gespeichert).
- Prüft alle 5 Sekunden, ob dieses Chrome läuft. Nur wenn **keins** läuft, wird es neu gestartet.
  Dadurch keine Neustart-Schleife beim Hochfahren mehr (das alte Skript hat vermutlich nur auf
  „sein“ Chrome gewartet – das beendet sich sofort, wenn schon ein Chrome läuft).
- Bremse: geht Chrome mehr als 5-mal in 2 Minuten aus, macht der Wächter 1 Minute Pause.
- Schreibt jeden Start mit Uhrzeit und Grund in `kasse-log.txt` (im selben Ordner).

## Einrichten (einmalig)

1. Den Ordner `kassen-pc\chrome` auf den Mini-PC kopieren, z. B. nach `C:\SaarcadeKasse`.
2. Dort eine Textdatei `kasse-adresse.txt` anlegen, Inhalt nur die Adresse der Kasse
   (dieselbe wie bisher, beginnt mit `https://`).
3. Windows-Taste + R → `shell:startup` → Enter. **Das alte Chrome-Skript bzw. dessen Verknüpfung
   dort löschen** (oder in einen anderen Ordner verschieben).
4. Rechtsklick auf `Kasse starten (Chrome).bat` → „Verknüpfung erstellen“ → die Verknüpfung in den
   Autostart-Ordner ziehen.
5. Neu starten. Beim ersten Start mit dem neuen Profil muss einmal der Kassen-Login eingegeben werden.

## Bedienung

- **Kasse ganz beenden** (Wartung): zuerst in der Taskleiste das minimierte Fenster
  „Saarcade Kasse - Waechter“ schließen, dann Chrome mit Alt+F4.
- Nur Alt+F4: Chrome kommt nach ein paar Sekunden von selbst wieder.
- **Protokoll ansehen:** `kasse-log.txt` mit dem Editor öffnen.
  „Chrome war beendet“ mitten am Abend = Chrome ist abgestürzt oder wurde geschlossen.
