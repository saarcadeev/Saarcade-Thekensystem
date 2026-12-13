-- pretix-Wertgutscheine an der Kasse einlösen (13.12.2026)
-- Im Supabase-Dashboard unter "SQL Editor" ausführen – VOR dem Push.
-- Kann gefahrlos mehrfach ausgeführt werden.
--
-- 1. Neue Spalten in "transactions": wie viel einer Buchung mit einem pretix-Gutschein bezahlt wurde.
--    Zahlungsart der Buchung ist dann 'pretix'; der Rest (total - pretix_amount) wurde bar kassiert.
-- 2. Buchungsfunktion: bei 'pretix' wird nur der bar bezahlte Teil vom Barkeeper-Saldo abgezogen.
--    Alles andere bleibt wie bisher (Sicherung der alten Fassung: sql/create_transaction_atomic.sql).

alter table public.transactions add column if not exists pretix_amount      numeric(10,2);
alter table public.transactions add column if not exists pretix_giftcard_id bigint;
alter table public.transactions add column if not exists pretix_code_hint   text;   -- nur die letzten 4 Zeichen
alter table public.transactions add column if not exists pretix_ref         text;   -- gleiche Kennung für alle Artikel eines Einkaufs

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
    v_item_pretix NUMERIC;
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
        -- Gutscheinanteil nur bei Zahlungsart 'pretix', höchstens der Artikelbetrag
        v_item_pretix := NULL;
        IF p_payment_method = 'pretix' THEN
            v_item_pretix := LEAST(GREATEST(COALESCE((v_item->>'pretixAmount')::NUMERIC, 0), 0), (v_item->>'total')::NUMERIC);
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
            pretix_ref
        ) VALUES (
            p_user_id,
            p_user_name,
            (v_item->>'productId')::INT,
            v_item->>'productName',
            (v_item->>'quantity')::INT,
            (v_item->>'price')::NUMERIC,
            (v_item->>'total')::NUMERIC,
            p_payment_method,
            p_retried,
            p_original_timestamp,
            v_item_pretix,
            CASE WHEN p_payment_method = 'pretix' THEN (v_item->>'pretixGiftcardId')::BIGINT END,
            CASE WHEN p_payment_method = 'pretix' THEN v_item->>'pretixCodeHint' END,
            CASE WHEN p_payment_method = 'pretix' THEN v_item->>'pretixRef' END
        ) RETURNING id INTO v_transaction_id;

        v_transactions := v_transactions || jsonb_build_object(
            'id', v_transaction_id,
            'user_id', p_user_id,
            'product_id', (v_item->>'productId')::INT,
            'product_name', v_item->>'productName',
            'quantity', (v_item->>'quantity')::INT,
            'price', (v_item->>'price')::NUMERIC,
            'total', (v_item->>'total')::NUMERIC,
            'pretix_amount', v_item_pretix
        );

        v_total_amount := v_total_amount + (v_item->>'total')::NUMERIC;
        v_pretix_amount := v_pretix_amount + COALESCE(v_item_pretix, 0);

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
    ELSIF p_payment_method = 'pretix' THEN
        -- nur der bar kassierte Rest geht in die Barkasse
        v_new_balance := v_user_balance - (v_total_amount - v_pretix_amount);
    ELSE
        v_new_balance := v_user_balance - v_total_amount;
    END IF;

    -- 4. User Balance aktualisieren
    UPDATE users
    SET balance = v_new_balance
    WHERE id = p_user_id;

    -- 5. Ergebnis zurückgeben (Struktur wie vorher, zusätzlich pretixAmount)
    RETURN jsonb_build_object(
        'transactions', v_transactions,
        'newBalance', v_new_balance,
        'totalAmount', v_total_amount,
        'pretixAmount', v_pretix_amount
    );
END;
$function$;

-- Supabase-API die neuen Spalten sofort bekannt machen
notify pgrst, 'reload schema';

-- Kontrolle: muss 4 Zeilen zeigen
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'transactions' and column_name like 'pretix%'
order by column_name;
