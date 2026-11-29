-- EINMALIG: Testdaten vom 29.11.2026 löschen und den Abrechnungszähler zurücksetzen,
-- damit die nächste Barkassen-Abrechnung BK-25 wird.
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Kein Push nötig.
--
-- Löscht:
--   * alle Barkassen-Abrechnungen vom 29.11.2026 (laut Jochen genau 3 Tests)
--   * alle Übernahmen der Kasse vom 29.11.2026 (auch die noch offene)
-- Sicherheit: Sind es nicht genau 3 Abrechnungen, oder gibt es schon eine Abrechnung mit
-- Nummer 25 oder höher an einem anderen Tag, wird NICHTS gelöscht und es erscheint eine Fehlermeldung.
-- Die Unterschriften (cash_signatures) bleiben liegen – je ein paar KB, schadet nicht.

do $$
declare
    anzahl int;
    hoechste bigint;
begin
    select count(*) into anzahl from public.cash_closings where closing_date = '2026-11-29';
    if anzahl <> 3 then
        raise exception 'Am 29.11.2026 gibt es % Abrechnungen statt 3 – nichts gelöscht. Bitte Claude fragen.', anzahl;
    end if;

    select coalesce(max(id), 0) into hoechste from public.cash_closings where closing_date <> '2026-11-29';
    if hoechste >= 25 then
        raise exception 'Es gibt schon eine andere Abrechnung BK-% – Zähler kann nicht auf 25 – nichts gelöscht.', hoechste;
    end if;

    delete from public.cash_closings where closing_date = '2026-11-29';
    delete from public.cash_openings where opening_date = '2026-11-29';

    -- nächste Nummer = 25
    perform setval(pg_get_serial_sequence('public.cash_closings', 'id'), 24, true);
end $$;

-- Kontrolle: Abrechnungen und Übernahmen von heute (beides 0 erwartet) und letzte vorhandene Nummer
select (select count(*) from public.cash_closings where closing_date = '2026-11-29') as abrechnungen_heute,
       (select count(*) from public.cash_openings where opening_date = '2026-11-29') as uebernahmen_heute,
       (select max(id) from public.cash_closings) as letzte_bk_nummer,
       'nächste wird BK-25' as hinweis;
