-- EINMALIG (13.12.2026): offene Übernahme der Kasse für den Barkeeper "bt1330" löschen.
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Kein Push nötig.
-- Gelöscht werden nur Übernahmen dieses Barkeepers, zu denen es noch KEINE Abrechnung gibt.
-- Unten erscheinen die gelöschten Übernahmen. Erscheint nichts, wurde nichts gefunden -> Claude Bescheid geben.
-- Die Unterschrift (cash_signatures) bleibt liegen – ein paar KB, schadet nicht.

delete from public.cash_openings o
where not exists (select 1 from public.cash_closings c where c.opening_id = o.id)
  and (
        o.bartender_name ilike '%bt1330%'
        or o.bartender_user_id in (
            select u.id from public.users u
            where u.first_name ilike '%bt1330%' or u.last_name ilike '%bt1330%'
               or (u.first_name || ' ' || u.last_name) ilike '%bt1330%'
        )
      )
returning o.id,
          to_char(o.created_at at time zone 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') as uebernommen_um,
          o.bartender_name as barkeeper,
          o.opened_by_name as uebernommen_von,
          o.opening_total as anfangsbestand;
