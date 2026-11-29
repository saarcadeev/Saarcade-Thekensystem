@echo off
rem Saarcade Kasse mit Chrome starten (mit Waechter, der Chrome bei Bedarf neu startet).
rem Diese Datei (bzw. eine Verknuepfung darauf) gehoert in den Autostart-Ordner (Windows-Taste + R, shell:startup).
rem Das alte Chrome-Skript muss dort raus, sonst laufen zwei Waechter gegeneinander.
cd /d "%~dp0"
start "Saarcade Kasse - Waechter" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0kasse-waechter.ps1"
