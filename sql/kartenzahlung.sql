-- Kartenzahlung mit dem SumUp-Terminal (16.12.2026)
-- Im Supabase-Dashboard unter "SQL Editor" ausführen – VOR dem Push. Kann mehrfach ausgeführt werden.
--
-- Das SumUp-Terminal arbeitet getrennt von der Kasse: Barkeeper tippt den Betrag am Terminal ein und
-- bestätigt in der Kasse, dass die Zahlung geklappt hat. Kartengeld geht auf das Bankkonto, NICHT in die Barkasse.
--
-- Neue Zahlungsarten (transactions.payment_method):
--   'card'            = Verkauf ganz mit Karte bezahlt (card_amount = total). Barkeeper-Saldo bleibt unverändert.
--   'pretix'          = wie bisher; der Rest kann jetzt auch per Karte bezahlt sein (card_amount = Kartenanteil).
--   'card_settlement' = Mitglied gleicht sein Konto an der Theke per Karte aus. Buchung auf dem Mitglied
--                       (total negativ = Gutschrift), booked_by = Barkeeper-Konto, das kassiert hat.
--
-- Neue Spalten:
--   card_amount  – per Karte bezahlter Teil der Buchung
--   booked_by    – bei Kontoausgleich: Barkeeper-Konto (für den Kassenabschluss)
--
-- Sicherung der vorherigen Fassung der Buchungsfunktion: sql/pretix_gutscheine.sql

alter table public.transactions add column if not exists card_amount numeric(10,2);
alter table public.transactions add column if not exists booked_by   integer;
create index if not exists transactions_booked_by_idx on public.transactions (booked_by) where booked_by is not null;

CREATE OR REPLACE FUNCTION public.create_transaction_atomic(p_user_id integer, p_user_name text, p_items jsonb, p_payment_method text DEFAULT 'balance'::text, p_retried boolean DEFAULT false, p_original_timestamp timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_item JSONB;
    v_user_balance NUMERIC;
    v_new_balance NUMERIC;
    v_total_amount NUMERIC := 0;
    v_pretix_amount NUMERIC := 0;
    v_card_amount NUMERIC := 0;
    v_item_total NUMERIC;
    v_item_pretix NUMERIC;
    v_item_card NUMERIC;
    v_transaction_id INT;
    v_transactions JSONB := '[]'::JSONB;
BEGIN
    -- 1. User mit LOCK holen (verhindert Race Conditions!)
    SELECT balance INTO v_user_balance
    FROM users
    WHERE id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'User nicht gefunden: %', p_user_id;
    END IF;

    -- 2. Alle Items in EINER Transaktion verarbeiten
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_item_total := (v_item->>'total')::NUMERIC;

        -- Gutscheinanteil nur bei Zahlungsart 'pretix', höchstens der Artikelbetrag
        v_item_pretix := NULL;
        IF p_payment_method = 'pretix' THEN
            v_item_pretix := LEAST(GREATEST(COALESCE((v_item->>'pretixAmount')::NUMERIC, 0), 0), v_item_total);
        END IF;

        -- Kartenanteil
        v_item_card := NULL;
        IF p_payment_method = 'card' THEN
            v_item_card := v_item_total;
        ELSIF p_payment_method = 'pretix' THEN
            v_item_card := NULLIF(LEAST(GREATEST(COALESCE((v_item->>'cardAmount')::NUMERIC, 0), 0), v_item_total - v_item_pretix), 0);
        ELSIF p_payment_method = 'card_settlement' THEN
            v_item_card := -v_item_total;   -- Gutschrift: total ist negativ
        END IF;

        INSERT INTO transactions (
            user_id,
            user_name,
            product_id,
            product_name,
            quantity,
            price,
            total,
            payment_method,
            retried,
            original_timestamp,
            pretix_amount,
            pretix_giftcard_id,
            pretix_code_hint,
            pretix_ref,
            card_amount,
            booked_by
        ) VALUES (
            p_user_id,
            p_user_name,
            (v_item->>'productId')::INT,
            v_item->>'productName',
            (v_item->>'quantity')::INT,
            (v_item->>'price')::NUMERIC,
            v_item_total,
            p_payment_method,
            p_retried,
            p_original_timestamp,
            v_item_pretix,
            CASE WHEN p_payment_method = 'pretix' THEN (v_item->>'pretixGiftcardId')::BIGINT END,
            CASE WHEN p_payment_method = 'pretix' THEN v_item->>'pretixCodeHint' END,
            CASE WHEN p_payment_method = 'pretix' THEN v_item->>'pretixRef' END,
            v_item_card,
            CASE WHEN p_payment_method = 'card_settlement' THEN (v_item->>'bookedBy')::INT END
        ) RETURNING id INTO v_transaction_id;

        v_transactions := v_transactions || jsonb_build_object(
            'id', v_transaction_id,
            'user_id', p_user_id,
            'product_id', (v_item->>'productId')::INT,
            'product_name', v_item->>'productName',
            'quantity', (v_item->>'quantity')::INT,
            'price', (v_item->>'price')::NUMERIC,
            'total', v_item_total,
            'pretix_amount', v_item_pretix,
            'card_amount', v_item_card
        );

        v_total_amount := v_total_amount + v_item_total;
        v_pretix_amount := v_pretix_amount + COALESCE(v_item_pretix, 0);
        v_card_amount := v_card_amount + COALESCE(v_item_card, 0);

        -- Stock aktualisieren (nur bei echten Produkten)
        IF (v_item->>'productId')::INT > 0 THEN
            UPDATE products
            SET stock = stock - (v_item->>'quantity')::INT
            WHERE id = (v_item->>'productId')::INT;
        END IF;
    END LOOP;

    -- 3. Balance berechnen
    IF p_payment_method = 'voucher_card' THEN
        v_new_balance := v_user_balance;
    ELSIF p_payment_method = 'voucher_refund' THEN
        v_new_balance := v_user_balance + v_total_amount;
    ELSIF p_payment_method = 'card' THEN
        -- Kartengeld geht aufs Bankkonto, nicht in die Barkasse
        v_new_balance := v_user_balance;
    ELSIF p_payment_method = 'pretix' THEN
        -- nur der bar kassierte Rest geht in die Barkasse
        v_new_balance := v_user_balance - (v_total_amount - v_pretix_amount - v_card_amount);
    ELSE
        -- 'balance', 'cash', 'manual_booking', 'card_settlement' (total negativ = Gutschrift)
        v_new_balance := v_user_balance - v_total_amount;
    END IF;

    -- 4. User Balance aktualisieren
    UPDATE users
    SET balance = v_new_balance
    WHERE id = p_user_id;

    -- 5. Ergebnis zurückgeben
    RETURN jsonb_build_object(
        'transactions', v_transactions,
        'newBalance', v_new_balance,
        'totalAmount', v_total_amount,
        'pretixAmount', v_pretix_amount,
        'cardAmount', v_card_amount
    );
END;
$function$;

notify pgrst, 'reload schema';

-- Kontrolle: muss 2 Zeilen zeigen (booked_by, card_amount)
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'transactions' and column_name in ('card_amount', 'booked_by')
order by column_name;
