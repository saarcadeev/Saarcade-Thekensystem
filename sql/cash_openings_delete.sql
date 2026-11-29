-- Kasse: versehentliche Übernahme zurücknehmen ("↩️ Übernahme zurücknehmen", 29.11.2026)
-- Einmalig im Supabase-Dashboard unter "SQL Editor" ausführen – VOR dem Push.
-- Erlaubt das Löschen einer Übernahme nur, solange noch keine Abrechnung darauf verweist.
-- (Die API prüft das auch; die Regel hier sorgt dafür, dass es auch direkt nicht anders geht.)

drop policy if exists "cash_openings_delete" on public.cash_openings;
create policy "cash_openings_delete" on public.cash_openings for delete to anon
    using (not exists (select 1 from public.cash_closings c where c.opening_id = cash_openings.id));
