-- Verkaufte Gutscheine: Haken "Ticket-Shop" dauerhaft speichern (24.12.2026)
-- Im Supabase-Dashboard unter "SQL Editor" ausführen – VOR dem Push. Kann mehrfach ausgeführt werden.
-- Alle bisherigen Gutscheine gelten zunächst als "noch einzupflegen".

alter table public.voucher_sales add column if not exists ticket_shop_completed    boolean not null default false;
alter table public.voucher_sales add column if not exists ticket_shop_completed_at timestamptz;

-- Ändern erlauben (nur wirksam, falls für die Tabelle Zugriffsregeln eingeschaltet sind)
drop policy if exists "voucher_sales_update" on public.voucher_sales;
create policy "voucher_sales_update" on public.voucher_sales for update to anon using (true) with check (true);

notify pgrst, 'reload schema';

-- Kontrolle: muss 2 Zeilen zeigen
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'voucher_sales' and column_name like 'ticket_shop%'
order by column_name;
