-- Nur ANZEIGEN (ändert nichts): alle Übernahmen der Kasse (cash_openings), neueste zuerst.
-- Im Supabase-Dashboard unter "SQL Editor" ausführen.

select id,
       to_char(created_at at time zone 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') as uebernommen_um,
       bartender_name as barkeeper,
       event_name     as veranstaltung,
       opened_by_name as uebernommen_von,
       opening_total  as anfangsbestand
from public.cash_openings
order by created_at desc;
