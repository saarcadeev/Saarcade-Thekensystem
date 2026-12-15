# Persönliche Zugänge und Rollen (seit 15.12.2026)

Jeder meldet sich im Backend mit eigenem Benutzernamen an. Verwaltet wird das im Admin unter
**System → 👤 Zugänge** (nur Rolle Admin).

| Rolle | Darf |
|---|---|
| 👑 Admin | alles, auch Zugänge |
| ⭐ Erweitert | alles außer Zugänge (auch Kleidungsverwaltung mit Admin-Rechten) |
| 📝 Benutzer | Mitglieder, Produkte, Bestandsverwaltung |
| 👕 Kleidung | Kleidungsverwaltung `admin-kleidung.html` |
| 🍺 Kasse (Gerät) | Login des Kassen-PCs an der Theke (`login-kasse.html`); Barkeeper zeigen sich wie bisher über ihr Barkeeper-Konto + PIN |

## Einrichtung (einmalig)

1. Supabase → SQL Editor → `sql/zugaenge.sql` → Run. Unten erscheinen alle bisherigen Zugänge.
   `has_hash = false` = altes, unverschlüsseltes Passwort → später im Admin neu setzen.
2. Committen + Push origin.
3. Mit dem bisherigen Admin-Login anmelden → **👤 Zugänge** → **➕ Neuer Zugang**: eigenen persönlichen
   Zugang mit Rolle **Admin** anlegen. Abmelden, mit dem neuen Zugang anmelden, ausprobieren.
4. Für jede weitere Person einen Zugang anlegen (Passwort mitteilen; ändern kann jeder es selbst über
   „🔑 Passwort ändern“ links oben).
5. Den allgemeinen Login **admin** über **✏️ Bearbeiten** sperren (Haken „Zugang aktiv“ weg), sobald zwei
   persönliche Admins funktionieren.

## Regeln

- Sperren statt löschen: gesperrte Zugänge bleiben zur Nachvollziehbarkeit in der Liste.
- Es bleibt immer mindestens ein aktiver Admin; den eigenen Zugang kann man nicht sperren oder herabstufen.
- „🔑 Passwort ändern“ gibt es links oben im Admin und als 🔑-Knopf oben in der Kleidungsverwaltung. Passwort vergessen: ein Admin setzt unter Zugänge ein neues.
- Persönliche Logins gelten 24 Stunden (danach neu anmelden), das Kassen-Gerät bleibt angemeldet.
- Benutzernamen: klein, 3–30 Zeichen; beim Anmelden ist Groß/Klein egal. Passwörter mind. 8 Zeichen, nur verschlüsselt gespeichert.

## Wichtige Einschränkung (bis die API abgesichert ist)

Die Rollen blenden im Backend nur Menüpunkte aus. Die Schnittstelle prüft Rollen bisher nur bei den Zugängen
und den pretix-Gutscheinen. Wirklich dicht wird es mit dem Punkt „Restliche API absichern“ (ERINNERUNGEN.md).
