-- Kategorie "Geschenkgutscheine" wird zu "Sonstiges" (14.12.2026)
-- Im Supabase-Dashboard unter "SQL Editor" ausführen – VOR dem Push.
-- Verschiebt nur die Produkte. Steuersatz, Preise, Bestand bleiben unverändert.
-- Bereits verkaufte Gutscheine (voucher_sales) behalten ihre alte Kategorie; der Admin zeigt beide unter "Gutscheine".
-- Unten erscheinen die verschobenen Produkte.

update public.products
set category = 'sonstiges'
where category = 'geschenkgutscheine'
returning id, name, category, tax_rate;
