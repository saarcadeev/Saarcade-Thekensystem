-- EINMALIG: Test-Barkassenabrechnungen ID 15 bis 22 löschen (laut Jochen am 29.11.2026 alles Tests)
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Kein Push nötig.
-- Löscht außerdem die Test-Übernahmen (cash_openings), auf die diese Abrechnungen verweisen –
-- sonst würde die Kasse eine alte Test-Übernahme wieder als "offen" ansehen.
-- Unten erscheinen die gelöschten Abrechnungen (8 Zeilen erwartet).
-- Die Unterschriften (cash_signatures) bleiben liegen – je ein paar KB, schadet nicht.

with geloescht as (
    delete from public.cash_closings
    where id between 15 and 22
    returning *
), uebernahmen as (
    delete from public.cash_openings
    where id in (select opening_id from geloescht where opening_id is not null)
    returning id
)
select g.id,
       to_char(g.created_at at time zone 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') as gespeichert,
       case g.closing_type when 'shift' then 'Schichtwechsel' else 'Tagesabschluss' end as art,
       g.event_name as veranstaltung,
       g.closing_name as abgerechnet_von,
       (select count(*) from uebernahmen) as geloeschte_uebernahmen
from geloescht g
order by g.id;
