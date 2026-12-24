# Saarcade-Thekensystem – Hinweise für Claude

Thekensystem (Getränkekasse) und Kleidungsverwaltung des Saarcade e.V. (Flipper- und
Arcademuseum). Ansprechpartner: Jochen (Admin, Kassenwart). Kommunikation auf Deutsch,
Jochen ist kein Entwickler: Schritte für GitHub Desktop/Supabase konkret erklären.

## Zuerst lesen

- `KLEIDUNG-PLAN.md` – laufender Umbau der Kleidungsverwaltung (Entscheidungen + Etappen)
- `ERINNERUNGEN.md` – offene Punkte (u. a. Sicherheit der API, PINs, 1000-Zeilen-Grenze).
  **Jochen zu Beginn jeder Sitzung an „Restliche API absichern“ erinnern**, bis es erledigt ist.

## Aufbau

- `public/` – statische Seiten (Vercel). `api/index.js` – ein Node-Handler für alle `/api/...`-Routen.
- Datenbank: Supabase (Zugriff mit anon-Key). Claude hat **keinen** Zugriff aufs Supabase-Dashboard.
- Seiten:
  - `kasse.html` – Getränkekasse am **Raspberry Pi 4 (Chromium Kiosk)**. Datensparsam halten,
    keine Blur-/Dauer-Animationen. Nur ändern, wenn ausdrücklich gewünscht.
  - `admin.html` – großer Admin-Bereich (Getränke, Abrechnung, SEPA, Einstellungen, Barkassen-Abrechnungen).
  - `kleidung.html` – Mitglieder bestellen Vereinskleidung (private Geräte).
  - `admin-kleidung.html` – **eine Seite für Kleidung** (seit 19.10.2026), Menü links (Handy: ☰).
    Rolle `kleidung` (Oli, **nur Handy**, wenig IT-affin): Pakete, Druckliste, Freimitglieder, Bestand
    (Zugang buchen, nicht korrigieren), Bestellbedarf. Rolle `admin` zusätzlich Artikel, Bestellungen, Abzurechnen.
  - `kleidung-verwaltung.html` – nur noch Weiterleitung auf `admin-kleidung.html` (alte Lesezeichen).
  - `barkasse-beleg.js` – gemeinsamer Druckbeleg (Kasse + Admin).
- `sql/` – SQL-Dateien, die Jochen im Supabase **SQL Editor** ausführt.
- `kassen-pc/` – Einrichtung eines **Windows-Mini-PCs** (geplant Nov. 2026: Dell OptiPlex 3060 Micro) als
  Ersatz für den Raspi an der Theke: `Kasse starten.bat` (Edge `--app` + Vollbild mit eigenem Profil
  `%LOCALAPPDATA%\SaarcadeKasse`, **nicht** `--kiosk`, weil Edge-Kiosk InPrivate läuft und `kasseLogin`
  verlöre; `--kiosk-printing` für den Beleg ohne Dialog auf den UTAX), `Kassen-PC einrichten.bat` +
  `einrichten.ps1` (UTF-8 mit BOM lassen), `EINRICHTUNG-KASSEN-PC.md`. Wird nicht deployt.
  **Tatsächlich läuft am Mini-PC Chrome** mit Neustart-Wächter: `kassen-pc/chrome/` (`kasse-waechter.ps1`
  prüft alle 5 s, ob Chrome mit Profil `%LOCALAPPDATA%\SaarcadeKasseChrome` läuft, Protokoll `kasse-log.txt`,
  `ANLEITUNG-CHROME.md`). Seit 29.11.2026 im Repo; das ältere Chrome-Skript davor lag nicht im Repo.
- Das Highscore-System ist ein **eigenes Repo** `Saarcade-Highscore` (Ordner
  `Dokumente\GitHub\Saarcade-Highscore`, seit 03.11.2026) und gehört nicht hierher.

## Arbeitsweise

- Dateien **gezielt mit Edit ändern**, nie große Dateien komplett neu schreiben
  (`admin.html` ~320 KB, `kasse.html` ~230 KB).
- Bestehende Funktionen nicht verändern, ohne es anzukündigen. Gefundene Fehler melden.
- Git ist nicht im PATH. Das Git von GitHub Desktop nutzen (Versionsordner ändert sich bei Updates):
  ```powershell
  $g = Get-ChildItem "$env:LOCALAPPDATA\GitHubDesktop\app-*\resources\app\git\cmd\git.exe" | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
  & $g status -sb
  ```
- **Commit und Push macht Jochen selbst in GitHub Desktop.** Claude pusht nur nach ausdrücklicher
  Zustimmung. Nach dem Push deployt Vercel automatisch (1–2 Minuten).
- Datenbank-Änderungen: SQL-Datei in `sql/` anlegen, Jochen führt sie **vor** dem Push aus.
- Testen lokal: `.claude/launch.json` (nicht im Repo) startet `py -m http.server 8765 --directory public`.
  Die API läuft lokal nicht; im Browser-Pane `apiCall`/`fetch` per JavaScript mit Testdaten ersetzen.
  Login-Seiten umgehen: `localStorage.kasseLogin` / `adminLogin` setzen (nur localhost).
- Nach jeder Änderung kurz sagen: welche Dateien, ob SQL nötig, dann „committen + Push origin“.

## Bekannte Eigenheiten

- `PUT /api/settings` ergänzt/aktualisiert nur noch (früher wurden alle Einstellungen gelöscht, behoben 15.10.2026).
- Supabase liefert standardmäßig max. 1000 Zeilen pro Abfrage.
- Barkassen-Abrechnung (`cash_closings`): `closing_type` 'shift' (Schichtwechsel) / 'final' (Tagesabschluss).
  Anfangsbestand der Folgeschicht = `handover_total` der letzten Zwischenabrechnung des Tages; der
  Kassenabschluss vergleicht nur Buchungen seit der letzten Abrechnung (`since`). Das grüne Feld zeigt
  für Barkeeper Saldo minus `balance_at_closing` (Schichtsumme; liegt der Saldo darüber, wurde im Admin
  abgerechnet → normaler Saldo). Überschuss bleibt seit 29.11.2026 in der Kasse und wird als Spende verbucht
  (wird nicht mehr vom Übergabebestand abgezogen; ältere Schichtwechsel zeigt der Beleg weiter mit Abzug).
  Soll-Ablauf: Überschuss **vor** dem Speichern in die Trinkgeldkasse umfüllen und Zählung korrigieren – die
  Abschlussmaske und die Rückfrage vor dem Speichern erinnern daran; wird es vergessen, gilt es als Spende.
  Kein Abschöpfen beim Tagesabschluss – macht Jochen zu Hause. Wechselgeld-Tabelle = Anfangsbestand.
- Beleg Seite 2 „Verkaufte Produkte“ (seit 28.11.2026): Kasse speichert je Abrechnung
  `system_breakdown.products` (Name, Menge, Betrag, `tax_rate`, mit Verzehrkarte bezahlt). Tagesabschluss =
  alle Abrechnungen des Tages. Ältere Abrechnungen ohne Produktzeilen rechnet der Admin aus den Buchungen
  (`/api/transactions?user_id&since&until`). Steuersatz steht in `products.tax_rate` (19/7/0).
  Beim Drucken eines Tagesabschlusses fragt der Admin, ob der Barkeeper-Account abgerechnet werden soll.
  Beleg-Varianten (`options.mode`): Kasse `theke` = nur Seite 1 ohne Kassenwart-Feld; Admin `treasurer` =
  Kassenwart-Blatt (Feld ausgefüllt + Produkte, wird an den Thekenbeleg geheftet) oder `full`. Kassenwart-Feld:
  Bestand alt + Einnahmen 19 % (Konto 44000) / 7 % (43000) / 0 % (37860), nur Bargeld (ohne mit Verzehrkarte
  Bezahltes) + Spenden/Trinkgeldkasse (40500, vorbelegt mit Überschuss) − Fehlbetrag = Bestand neu.
  **Beleg „BK-xx unbar“** (seit 24.12.2026, `unbarSheet`): eigene Seite je Tagesabschluss (alle Schichten), nur bei unbaren
  Zahlungen; Blöcke pretix, Karte, Verzehrkarte, Kontoausgleich + Buchungsvorschlag Soll/Haben. Hängt an `full`/`treasurer`,
  einzeln `mode: 'unbar'`. Fehlende Konten (Gutscheinkonto, Geldtransit SumUp, Mitglieder) in `UNBAR_ACCOUNTS` eintragen.
  Letzter „Bestand neu“ steht im localStorage des Admin-Browsers als Vorschlag.
- Seit 29.11.2026 druckt die Kasse **keinen** Beleg mehr. An der Theke liegt ein Vordruck
  (`public/barkasse-vordruck.html`, 2 × A5 pro A4, Anfangsbestand 455 € vorbelegt, im Admin „📝 Vordruck für die
  Theke“). Nach dem Speichern zeigt die Kasse BK-Nr., Anfangsbestand, Endbestand, Kassensoll
  (Anfangsbestand + Einnahmen laut Kasse) und Abweichung groß an (`showClosingResultForForm`). BK = Barkasse.
- Unterschriften auf dem Touchscreen (seit 29.11.2026, `sql/cash_signatures.sql`): „✍️ Kasse übernehmen“ legt
  `cash_openings` an (Anfangsbestand, Name, Unterschrift) – liefert beim Abschluss den Anfangsbestand statt der
  Wechselgeld-Tabelle. Abschluss: Unterschrift Abrechnung (`closing_signature_id`), beim Schichtwechsel zusätzlich
  neue Schicht (`handover_signature_id`). Bilder liegen in `cash_signatures` (nicht in der Abrechnungsliste).
  Admin lädt sie beim Drucken (`loadCashClosingSignatures`). Papier-Vordruck bleibt Notlösung.
  „Kasse übernehmen“ und „Kassenabschluss“ wechseln sich ab. „↩️ Übernahme zurücknehmen“ (zweimal tippen) löscht
  eine Übernahme ohne Abrechnung (`DELETE /api/cash-openings/{id}`, RLS-Regel `sql/cash_openings_delete.sql`).
  Der Knopf ist nur eine Notbremse: sichtbar höchstens 10 Minuten nach der Übernahme und nur bis zur ersten Buchung
  (Kasse merkt sich das in `localStorage.cashOpeningUsed`, die API prüft zusätzlich Buchungen seit der Übernahme).
  Bei der Übernahme reicht ein Name (kein Vor- und Nachname nötig).
  `barkasse-beleg.js` wird mit `?v=Datum` eingebunden – bei Änderungen Version in kasse.html + admin.html erhöhen.
- **Persönliche Zugänge + Rollen** (seit 15.12.2026, `ZUGAENGE.md`, SQL `sql/zugaenge.sql`): Tabelle `admins`
  (display_name, active, last_login), Rollen admin / erweitert / benutzer / kleidung / bartender. Sichere DB-Funktionen
  `account_list/save/check/change_password` (SECURITY DEFINER, bcrypt). API `/accounts` (nur admin, prüft per
  `requireAccount` Rolle+Status in der DB), `/accounts/password` (eigenes). `admin.html` blendet Menü je Rolle aus
  (`roleAllowsTab`, benutzer = users/products/stock); erweitert zählt in `admin-kleidung.html` als Admin.
  Persönliche Schlüssel gelten 2 Tage, Kasse 400 Tage. Rollen sind erst mit der API-Absicherung wirklich dicht.
- **pretix-Wertgutscheine** (seit 13.12.2026, Details `PRETIX-GUTSCHEINE.md`, SQL `sql/pretix_gutscheine.sql`):
  Kasse → `POST /api/pretix/giftcard` (prüfen) und `/api/pretix/redeem` (in pretix abbuchen, dann
  `create_transaction_atomic` mit Zahlungsart `pretix`, Spalte `pretix_amount`; bei Fehler Rückbuchung).
  Rest bar möglich; Saldo/Kassensoll nur mit Baranteil. Storno bucht in pretix zurück. Token nur als Vercel-Env
  `PRETIX_TOKEN` (nie ins Repo/Chat). Login liefert seitdem einen HMAC-Anmelde-Schlüssel (`token` in
  `kasseLogin`/`adminLogin`, Header `Authorization: Bearer`), Pflicht für alle pretix-Routen.
  Alte Fassung der Buchungsfunktion: `sql/create_transaction_atomic.sql`. Echten Gutschein-Code nie zum Testen nutzen.
- **Kartenzahlung SumUp** (seit 16.12.2026, SQL `sql/kartenzahlung.sql`): Terminal ist **nicht** verbunden – Barkeeper
  tippt den Betrag am Terminal, bestätigt in der Kasse. Zahlungsarten: `card` (ganzer Einkauf, `card_amount` = total,
  Barkeeper-Saldo unverändert), `pretix` + Rest per Karte (`card_amount` = Kartenanteil, API `restMethod: 'card'`),
  `card_settlement` (Mitglied gleicht Konto an der Theke aus: Buchung auf dem Mitglied, total negativ, `booked_by` =
  Barkeeper-Konto, nur über `POST /api/card-settlement` mit Anmelde-Schlüssel). Kasse: Knöpfe im Warenkorb, in Bar-
  und Zahlungsart-Dialog. Kassenabschluss lädt mit `include_booked=true`; Kassensoll nur bar; `system_breakdown`
  `card_total/card_count/card_settlement_total/_count`; Beleg-Produktzeilen `card_total` (vom Bargeld je Steuersatz
  abgezogen), Block „Unbar – nicht in der Barkasse“. Storno einer Kartenzahlung: Erstattung von Hand in der SumUp-App.
  Kein Karte + bar gemischt (Absprache mit Jochen). Angemeldetes Mitglied kann eigenes Konto ausgleichen (Knopf bei
  leerem Warenkorb), Bestätigung mit Barkeeper-PIN; booked_by = `localStorage.lastBartender` (zuletzt am Gerät
  benutzter Barkeeper). SumUp zahlt werktags aufs Vereinskonto aus (kein SumUp-Geschäftskonto).
- Produktkategorie **„sonstiges“** (seit 14.12.2026, `sql/kategorie_sonstiges.sql`) ersetzt „geschenkgutscheine“:
  Gutscheine, Tickets usw. Kasse-Knopf „📦 Sonstiges“ zeigt zusätzlich `verzehrkarten`/`restzahlungen` (nur mit
  Verzehrkarten-Freischaltung) – diese behalten ihre Kategorie, weil der Kassenabschluss daran hängt.
  Seriennummer/Hologramm (`voucher_sales`, Admin „Verkaufte Gutscheine“) nur bei Produkten mit „Gutschein“ im Namen.
  Haken „Ticket-Shop“ (seit 24.12.2026, `sql/gutscheine_ticketshop.sql`, `PUT /api/voucher-sales/{id}`, admin/erweitert):
  `ticket_shop_completed`; Standardansicht = noch einzupflegende Gutscheine, Knopf „Alle“, Hinweiskasten im Dashboard.
  Kategorie **„tickets“** (7 %, eigenes Erlöskonto): Beleg führt Tickets als eigene Spalte/Kontozeile (Produktzeilen
  mit `group: 'tickets'`, `rowGroup()` in `barkasse-beleg.js`, Konto in `ACCOUNTS.tickets`).
- **Mitglieder-Archiv** (seit 24.12.2026, `sql/mitglieder_archiv.sql`): `users.archived_at`, gesetzt über `archived: true/false`
  in `PUT /api/users/{id}` (Haken im Mitglieder-Modal, Warnung bei Saldo/offener Kleidung). `GET /api/users` liefert nur
  Aktive (Kasse, Kleidungsbestellung); Admin und Kleidungs-Abrechnung nutzen `?include_archived=1`, damit Außenstände
  und IBANs Archivierter nicht verschwinden. Barcode-Suche an der Kasse: archiviert = nicht gefunden.
- In `kasse.html` steht am Ende des ersten `<style>` ein verirrtes `` `; `` – neue CSS-Regeln **davor** einfügen.
