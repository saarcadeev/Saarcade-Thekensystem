-- Nur ANZEIGEN (ändert nichts): Was steckt in der Kategorie "Restzahlungen"?
-- Im Supabase-Dashboard unter "SQL Editor" ausführen.

-- 1. Produkte der Kategorie
select id, name, member_price, guest_price, tax_rate, stock
from public.products
where category = 'restzahlungen'
order by name;

-- 2. Wie oft wurden sie verkauft? (Anzahl, Summe, letzte Buchung)
select t.product_name, t.payment_method, count(*) as buchungen, sum(t.total) as summe,
       max(t.created_at)::date as zuletzt
from public.transactions t
join public.products p on p.id = t.product_id
where p.category = 'restzahlungen' and not coalesce(t.cancelled, false)
group by t.product_name, t.payment_method
order by zuletzt desc;
