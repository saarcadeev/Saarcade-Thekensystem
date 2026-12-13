# pretix-Wertgutscheine an der Kasse (seit 13.12.2026)

Wertgutscheine aus dem pretix-Shop (pinballevents.de, Veranstalter `saarcade`) werden direkt an der
Kasse eingelöst. Der Betrag wird sofort in pretix abgebucht – kein zweites System nötig.

## Einrichtung (einmalig, in dieser Reihenfolge)

1. **SQL ausführen:** Supabase → SQL Editor → Inhalt von `sql/pretix_gutscheine.sql` → Run.
   Unten müssen 4 Zeilen `pretix_…` erscheinen.
2. **Token in Vercel eintragen** (nur dort, nie ins Repo oder in einen Chat):
   - vercel.com → Projekt **Saarcade-Thekensystem** → **Settings** → **Environment Variables**
   - **Key:** `PRETIX_TOKEN`  **Value:** der Token „Thekenkasse“ aus pretix (Team „Theken-API Gutscheine“)
   - Environments: **Production** (Preview darf mit angehakt sein), **Sensitive** einschalten → **Save**
   - Nicht nötig: `PRETIX_URL` (Standard `https://www.pinballevents.de`) und `PRETIX_ORGANIZER` (Standard `saarcade`).
3. **Committen + Push origin** in GitHub Desktop. Vercel baut neu und übernimmt dabei den Token.
   (Wurde der Token erst nach dem Push eingetragen: in Vercel unter **Deployments** beim obersten
   Eintrag **⋯ → Redeploy**.)
4. **Kasse einmal neu anmelden:** Beim ersten Gutschein erscheint „Kasse bitte einmal abmelden und neu
   anmelden“ mit dem Knopf **Jetzt neu anmelden** → mit den Kassen-Zugangsdaten anmelden. Erst damit
   bekommt die Kasse den Anmelde-Schlüssel, ohne den keine Gutscheine eingelöst werden können.
   Gleiches gilt für den Admin (Storno von Gutschein-Buchungen) – nach 24 Stunden ohnehin neu.

**Zum Ausprobieren:** in pretix einen Gutschein im **Testmodus** über z. B. 1 € anlegen. Die Kasse zeigt ihn
als „TESTGUTSCHEIN“ an. Nach dem Test die Buchung an der Kasse stornieren (Mitglied → Transaktionen →
Löschen) – dann wird auch der Gutschein in pretix wieder gutgeschrieben.

## Ablauf an der Theke

1. Barkeeper-Konto, Getränke in den Warenkorb.
2. **🎟️ Mit pretix-Gutschein bezahlen** (unter dem Warenkorb; bei Konten mit Verzehrkarten auch im Fenster
   „Zahlungsart wählen“).
3. Code eintippen (Bildschirmtastatur, Groß/Klein und Leerzeichen egal) oder scannen. Bei 10 Zeichen wird
   automatisch geprüft, sonst **Prüfen**.
4. Die Kasse zeigt Guthaben, abzubuchenden Betrag und ggf. **„Rest X € BAR kassieren“**.
5. **Abbuchen** → Bestätigung mit Restguthaben auf dem Gutschein. Bar-Rest kassieren → **Fertig**.

Ohne Internet oder bei pretix-Störung: kein Einlösen möglich (Meldung), Gutschein später einlösen.

## Buchhaltung

- Zahlungsart der Buchungen: `pretix`. Spalte `pretix_amount` = Gutscheinanteil, Rest wurde bar kassiert.
  `pretix_giftcard_id`, `pretix_code_hint` (letzte 4 Zeichen), `pretix_ref` (ein Einkauf) zum Nachverfolgen.
- Barkeeper-Saldo und Kassensoll enthalten nur den bar kassierten Teil.
- Beleg: Produkte zählen mit ihrem Steuersatz als Umsatz (Mehrzweck-Gutschein: USt bei Einlösung).
  Kassenwart-Feld zieht den Gutscheinanteil vom Bargeld ab; Hinweis „davon mit pretix-Gutschein bezahlt“.
- Storno an der Kasse oder im Admin bucht den Gutscheinanteil in pretix zurück.
- In pretix steht bei jeder Abbuchung „Saarcade Theke: n Artikel, Betrag (Ref …)“.

## Sicherheit

- Der pretix-Token liegt nur in Vercel. Das Team in pretix darf nur Wertgutscheine lesen/ändern.
- Prüfen/Einlösen/Rückbuchen geht nur mit Anmelde-Schlüssel (signiert beim Login, 400 Tage gültig).
  Der Schlüssel wird aus `PRETIX_TOKEN` abgeleitet (oder `KASSE_SECRET`, falls gesetzt): Wird der Token in
  pretix erneuert und in Vercel getauscht, müssen sich Kasse und Admin neu anmelden.
- Die übrige API ist weiterhin ohne Anmeldung erreichbar (siehe ERINNERUNGEN.md).
