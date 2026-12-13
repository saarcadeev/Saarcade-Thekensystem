-- Stand der Buchungsfunktion VOR dem pretix-Einbau (aus Supabase kopiert am 13.12.2026).
-- Nur zur Sicherung im Repo – NICHT ausführen. Die aktuelle Fassung steht in sql/pretix_gutscheine.sql.

CREATE OR REPLACE FUNCTION public.create_transaction_atomic(p_user_id integer, p_user_name text, p_items jsonb, p_payment_method text DEFAULT 'balance'::text, p_retried boolean DEFAULT false, p_original_timestamp timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_item JSONB;
    v_user_balance NUMERIC;
    v_new_balance NUMERIC;
    v_total_amount NUMERIC := 0;
    v_transaction_id INT;
    v_transactions JSONB := '[]'::JSONB;
    v_old_stock INT;
    v_new_stock INT;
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
        -- Transaktion einfügen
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
            original_timestamp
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
            p_original_timestamp
        ) RETURNING id INTO v_transaction_id;
        
        -- Transaction-Info zu Array hinzufügen
        v_transactions := v_transactions || jsonb_build_object(
            'id', v_transaction_id,
            'user_id', p_user_id,
            'product_id', (v_item->>'productId')::INT,
            'product_name', v_item->>'productName',
            'quantity', (v_item->>'quantity')::INT,
            'price', (v_item->>'price')::NUMERIC,
            'total', (v_item->>'total')::NUMERIC
        );
        
        v_total_amount := v_total_amount + (v_item->>'total')::NUMERIC;
        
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
    ELSE
        v_new_balance := v_user_balance - v_total_amount;
    END IF;
    
    -- 4. User Balance aktualisieren
    UPDATE users 
    SET balance = v_new_balance
    WHERE id = p_user_id;
    
    -- 5. Ergebnis zurückgeben (WICHTIG: genau die Struktur wie vorher!)
    RETURN jsonb_build_object(
        'transactions', v_transactions,
        'newBalance', v_new_balance,
        'totalAmount', v_total_amount
    );
END;
$function$
