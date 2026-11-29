-- Nur ANZEIGEN (ändert nichts): alle Barkassen-Abrechnungen, neueste zuerst.
-- Im Supabase-Dashboard unter "SQL Editor" ausführen und das Ergebnis (Screenshot) an Claude geben.
-- Danach schreibt Claude eine Löschdatei nur mit den IDs der Testabrechnungen.

select id,
       to_char(created_at at time zone 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') as gespeichert,
       closing_date  as datum,
       case closing_type when 'shift' then 'Schichtwechsel' else 'Tagesabschluss' end as art,
       event_name    as veranstaltung,
       bartender_name as barkeeper,
       closing_name  as abgerechnet_von,
       cash_total    as kasse_gezaehlt,
       revenue_system as einnahmen_laut_kasse,
       difference    as differenz
from public.cash_closings
order by created_at desc;
