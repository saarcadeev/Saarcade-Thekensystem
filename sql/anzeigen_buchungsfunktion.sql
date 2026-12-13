-- Nur ANZEIGEN (ändert nichts): zeigt den Programmtext der Datenbankfunktion, mit der die Kasse bucht.
-- Claude braucht ihn für die pretix-Gutscheine (wie wirken Zahlungsarten auf den Saldo?).
-- Im Supabase-Dashboard unter "SQL Editor" ausführen. Unten erscheint eine Zelle mit langem Text:
-- Zelle anklicken, Inhalt kopieren und als Textdatei speichern, z. B.
--   Dokumente\GitHub\Saarcade-Thekensystem\sql\create_transaction_atomic.sql
-- (dann kann Claude sie direkt lesen).

select p.oid::regprocedure as funktion,
       pg_get_functiondef(p.oid) as programmtext
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'create_transaction_atomic';
