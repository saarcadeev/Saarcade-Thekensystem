# Offene Punkte

Notizen für spätere Arbeitssitzungen. Erledigte Punkte bitte löschen.

## ⚠️ NÄCHSTER GROSSER PUNKT: Restliche API absichern (Jochen hat zugestimmt am 13.12.2026, wartet auf Zeit)

**Bei jeder Sitzung daran erinnern, bis erledigt.**

In `api/index.js` prüft die Schnittstelle Anfragen nicht, und CORS ist für alle Webseiten freigegeben.
Wer die Adresse kennt, kann Mitgliederdaten (Namen, IBAN, Salden, PINs) lesen sowie Buchungen und
Einstellungen ändern. Seit 13.12.2026 gibt es den HMAC-Anmelde-Schlüssel (`createAuthToken`/`readAuthToken`,
Header `Authorization: Bearer`) – bisher nur Pflicht für die pretix-Routen.

Bestandsaufnahme (13.12.2026), 78 Routen:
- `kasse.html` (Rolle bartender) und `admin.html` (admin) schicken den Schlüssel schon mit (`kasseAuthHeader`, admin `apiCall`).
  Admin: `loadVouchers` nutzt noch `fetch` direkt (ohne Schlüssel).
- `admin-kleidung.html` (Rollen kleidung/admin) meldet sich über `/api/login` an, schickt den Schlüssel aber noch nicht mit;
  Bild-Upload per `fetch` direkt.
- `kleidung.html` (Mitglieder, private Geräte) nur mit gemeinsamem Kleidungs-Passwort (`/check-clothing-password`,
  Env `CLOTHING_PASSWORD`); lädt `/settings`, `/clothing-items/available`, `/users` (ganze Liste!), `/users/id/…`,
  `PUT /users/{id}`, `POST /clothing-orders`. Braucht eigene, sparsame Lösung (z. B. Schlüssel nach Kleidungs-Passwort,
  Mitgliedersuche serverseitig mit wenigen Feldern).
- Plan: Regeln je Route (öffentlich / Kasse / Admin / Kleidung / Mitglied), zentrale Prüfung im Handler,
  bei 401 auf die Login-Seite; Kasse-Schlüssel automatisch erneuern (läuft nach 400 Tagen ab).
- Vorsicht: Geräte mit alter Anmeldung (ohne Schlüssel) würden danach nicht mehr funktionieren – vorher neu anmelden.
- Seit 15.12.2026 gibt es Rollen (admin/erweitert/benutzer/kleidung/bartender, `ZUGAENGE.md`). Bei der Absicherung
  je Route die Rolle prüfen; benutzer nur Mitglieder (`/users`), Produkte (`/products`), Bestand (`/stock-movements`),
  Bilder-Upload. `requireAccount()` prüft Rolle+Status in der DB.

## Mitglieder-PINs (notiert am 30.09.2026)

In `public/kasse.html` wird die PIN im Browser verglichen (`validatePin`). Dafür
müssen die PINs aller Mitglieder im Klartext an den Browser geschickt werden, und
`requiresPinCheck` schreibt die PIN zusätzlich in die Browser-Konsole. Besser wäre
ein Vergleich auf dem Server. Gehört zur Sicherheitsprüfung oben.

## Admin-Bereich: 1000-Zeilen-Grenze bei Buchungen (notiert am 30.09.2026)

`public/admin.html` lädt an mehreren Stellen alle Buchungen mit
`/api/transactions?limit=10000`. Supabase liefert standardmäßig aber höchstens
1000 Zeilen. Sobald die Tabelle `transactions` größer ist, fehlen dort ältere
Buchungen, z. B. in der Getränke-Abrechnung. Prüfen: Anzahl Zeilen in `transactions`
im Supabase-Dashboard. Die Kasse nutzt seit dem 30.09.2026 bereits
`?user_id=...` (Server lädt seitenweise, ohne Grenze).

## Admin-Bereich im Saarcade-Design (notiert am 30.09.2026)

Die Kasse hat die Logo-Farben (Magenta/Cyan/Gelb, dunkler Hintergrund). Admin-Bereich
und Login-Seiten sind noch im alten Lila-Design.
