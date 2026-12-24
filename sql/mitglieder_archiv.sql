-- Mitglieder-Archiv: Zeitpunkt der Archivierung (24.12.2026)
-- Im Supabase-Dashboard unter "SQL Editor" ausführen – VOR dem Push. Kann mehrfach ausgeführt werden.
-- Leer = aktives Mitglied. Buchungen und Abrechnungen bleiben unverändert.

alter table public.users add column if not exists archived_at timestamptz;

notify pgrst, 'reload schema';

-- Kontrolle: muss 1 Zeile zeigen (archived_at)
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'users' and column_name = 'archived_at';
