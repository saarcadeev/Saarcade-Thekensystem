-- Persönliche Zugänge und Rollen fürs Backend (15.12.2026)
-- Im Supabase-Dashboard unter "SQL Editor" ausführen – VOR dem Push. Kann mehrfach ausgeführt werden.
--
-- Rollen (Spalte admins.role):
--   admin      = alles, auch "Zugänge" (Logins verwalten)
--   erweitert  = alles außer "Zugänge"
--   benutzer   = Mitglieder, Produkte, Bestand
--   kleidung   = Kleidungsverwaltung (admin-kleidung.html)
--   bartender  = Kassen-Login (Gerät an der Theke)
--
-- Passwörter werden nur verschlüsselt gespeichert (bcrypt). Die Funktionen laufen mit Datenbank-Rechten
-- (SECURITY DEFINER); die Schnittstelle ruft sie nur nach Prüfung des Anmelde-Schlüssels auf.

set search_path to public, extensions;

-- 1. Neue Spalten
alter table public.admins add column if not exists display_name text;
alter table public.admins add column if not exists active       boolean not null default true;
alter table public.admins add column if not exists last_login   timestamptz;
alter table public.admins add column if not exists created_at   timestamptz default now();

-- 2. Erlaubte Rollen (alte Prüfregel zur Rolle ersetzen; NOT VALID = bestehende Zeilen werden nicht geprüft)
do $$
declare c record;
begin
    for c in select conname from pg_constraint
             where conrelid = 'public.admins'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%role%'
    loop
        execute format('alter table public.admins drop constraint %I', c.conname);
    end loop;
end $$;
alter table public.admins add constraint admins_role_check
    check (role in ('admin', 'erweitert', 'benutzer', 'kleidung', 'bartender')) not valid;

-- 3. Login: gesperrte Zugänge abweisen, letzte Anmeldung merken, Anzeigename mitliefern
drop function if exists public.admin_login(text, text);
create function public.admin_login(p_username text, p_password text)
 returns table(success boolean, user_id integer, username text, role text, error_message text, display_name text)
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $function$
declare
    v_admin record;
    v_ok boolean := false;
begin
    select a.id, a.username, a.role, a.password, a.password_hash, a.active, a.display_name
    into v_admin
    from public.admins a
    where lower(a.username) = lower(trim(p_username));

    if not found then
        return query select false, null::integer, null::text, null::text, 'Ungültige Anmeldedaten'::text, null::text;
        return;
    end if;

    if v_admin.password_hash is not null then
        v_ok := verify_password(p_password, v_admin.password_hash);
    else
        v_ok := (v_admin.password = p_password);   -- alter Klartext-Fallback
    end if;

    if not v_ok then
        return query select false, null::integer, null::text, null::text, 'Ungültige Anmeldedaten'::text, null::text;
        return;
    end if;

    if v_admin.active = false then
        return query select false, null::integer, null::text, null::text, 'Dieser Zugang ist gesperrt'::text, null::text;
        return;
    end if;

    update public.admins set last_login = now() where id = v_admin.id;

    return query select true, v_admin.id, v_admin.username::text, v_admin.role::text, null::text,
                        coalesce(nullif(v_admin.display_name, ''), v_admin.username)::text;
end;
$function$;

-- 4. Rolle + Status eines Zugangs (Prüfung bei jeder Verwaltungs-Anfrage)
drop function if exists public.account_check(integer);
create function public.account_check(p_id integer)
 returns table(role text, active boolean)
 language sql
 security definer
 set search_path to 'public'
as $function$
    select a.role::text, coalesce(a.active, true) from public.admins a where a.id = p_id;
$function$;

-- 5. Liste aller Zugänge (ohne Passwörter)
drop function if exists public.account_list();
create function public.account_list()
 returns table(id integer, username text, display_name text, role text, active boolean,
               last_login timestamptz, created_at timestamptz, has_hash boolean)
 language sql
 security definer
 set search_path to 'public'
as $function$
    select a.id, a.username::text, a.display_name, a.role::text, coalesce(a.active, true),
           a.last_login, a.created_at, a.password_hash is not null
    from public.admins a
    order by coalesce(a.active, true) desc, a.role, lower(a.username);
$function$;

-- 6. Zugang anlegen (p_id null) oder ändern. Passwort nur setzen, wenn angegeben.
drop function if exists public.account_save(integer, text, text, text, boolean, text);
create function public.account_save(p_id integer, p_username text, p_display_name text, p_role text,
                                    p_active boolean, p_password text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $function$
declare
    v_id integer := p_id;
    v_user text := lower(trim(coalesce(p_username, '')));
    v_hash text;
begin
    if v_user !~ '^[a-z0-9._-]{3,30}$' then
        raise exception 'Benutzername: 3–30 Zeichen, nur Kleinbuchstaben, Ziffern, Punkt, Minus, Unterstrich';
    end if;
    if p_role not in ('admin', 'erweitert', 'benutzer', 'kleidung', 'bartender') then
        raise exception 'Unbekannte Rolle: %', p_role;
    end if;
    if exists (select 1 from public.admins a where lower(a.username) = v_user and a.id is distinct from p_id) then
        raise exception 'Benutzername "%" ist schon vergeben', v_user;
    end if;
    if p_password is not null and p_password <> '' then
        if length(p_password) < 8 then
            raise exception 'Passwort: mindestens 8 Zeichen';
        end if;
        v_hash := crypt(p_password, gen_salt('bf'));
        if not verify_password(p_password, v_hash) then
            raise exception 'Passwort-Prüfung fehlgeschlagen – nichts gespeichert';
        end if;
    elsif p_id is null then
        raise exception 'Für einen neuen Zugang bitte ein Passwort vergeben';
    end if;

    if p_id is null then
        insert into public.admins (username, display_name, role, active, password, password_hash)
        values (v_user, nullif(trim(coalesce(p_display_name, '')), ''), p_role, coalesce(p_active, true), '', v_hash)
        returning id into v_id;
    else
        update public.admins
        set username = v_user,
            display_name = nullif(trim(coalesce(p_display_name, '')), ''),
            role = p_role,
            active = coalesce(p_active, true),
            password_hash = coalesce(v_hash, password_hash),
            password = case when v_hash is not null then '' else password end
        where id = p_id;
        if not found then
            raise exception 'Zugang nicht gefunden';
        end if;
    end if;

    -- Es muss immer mindestens ein aktiver Admin übrig bleiben
    if not exists (select 1 from public.admins a where a.role = 'admin' and coalesce(a.active, true)) then
        raise exception 'Mindestens ein aktiver Admin muss bleiben – nichts gespeichert';
    end if;

    return v_id;
end;
$function$;

-- 7. Eigenes Passwort ändern (altes Passwort nötig)
drop function if exists public.account_change_password(integer, text, text);
create function public.account_change_password(p_id integer, p_old text, p_new text)
 returns boolean
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $function$
declare
    v_admin record;
    v_hash text;
begin
    select a.password, a.password_hash into v_admin from public.admins a where a.id = p_id;
    if not found then
        raise exception 'Zugang nicht gefunden';
    end if;
    if not (case when v_admin.password_hash is not null then verify_password(p_old, v_admin.password_hash)
                 else v_admin.password = p_old end) then
        raise exception 'Das bisherige Passwort stimmt nicht';
    end if;
    if p_new is null or length(p_new) < 8 then
        raise exception 'Neues Passwort: mindestens 8 Zeichen';
    end if;
    v_hash := crypt(p_new, gen_salt('bf'));
    if not verify_password(p_new, v_hash) then
        raise exception 'Passwort-Prüfung fehlgeschlagen – nichts gespeichert';
    end if;
    update public.admins set password_hash = v_hash, password = '' where id = p_id;
    return true;
end;
$function$;

notify pgrst, 'reload schema';

-- Kontrolle: alle Zugänge (ohne Passwörter). has_hash = false heißt: altes Klartext-Passwort -> bitte neu setzen.
select * from public.account_list();
