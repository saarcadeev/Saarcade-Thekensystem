-- Steuersatz je Produkt (für die Produktübersicht auf Seite 2 des Barkassen-Belegs)
-- Einmalig im Supabase-Dashboard unter "SQL Editor" ausführen – VOR dem Push.
-- 19 = Getränke, 7 = Speisen, 0 = Gutscheine/Verzehrkarten/Restzahlungen (keine Umsatzsteuer beim Verkauf)

alter table public.products
    add column if not exists tax_rate numeric(4,1) not null default 19;

alter table public.products drop constraint if exists products_tax_rate_check;
alter table public.products
    add constraint products_tax_rate_check check (tax_rate in (0, 7, 19));

-- Startwerte nach Kategorie (danach einzelne Produkte im Admin unter "Produkte" korrigieren)
update public.products set tax_rate = 19 where category in ('bier', 'softdrinks', 'schnaps', 'heissgetraenke', 'sonstiges');
update public.products set tax_rate = 7  where category in ('snacks');
update public.products set tax_rate = 0  where category in ('geschenkgutscheine', 'verzehrkarten', 'restzahlungen');

-- Zur Kontrolle: alle Produkte mit Kategorie und Steuersatz
select id, name, category, tax_rate from public.products order by tax_rate, category, name;
