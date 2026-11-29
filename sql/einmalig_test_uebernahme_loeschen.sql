-- EINMALIG: Test-Übernahme der Kasse vom 29.11.2026 um 14:21 Uhr löschen
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Kein Push nötig.
-- Unten erscheint die gelöschte Zeile. Erscheint nichts, wurde nichts gelöscht.
-- Die Unterschrift dazu (cash_signatures) bleibt liegen – ein paar KB, schadet nicht.

delete from public.cash_openings
where opening_date = '2026-11-29'
  and to_char(created_at at time zone 'Europe/Berlin', 'HH24:MI') = '14:21'
returning id,
          to_char(created_at at time zone 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') as uebernommen_um,
          opened_by_name,
          opening_total;
