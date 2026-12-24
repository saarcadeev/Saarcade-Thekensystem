// ====================================================================
// SAARCADE KASSENSYSTEM - ERWEITERTE API MIT BILDUPLOAD
// Neue Version mit Supabase Storage Integration
// ====================================================================

const { createClient } = require('@supabase/supabase-js');

// Supabase-Konfiguration
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey, {
    db: {
        schema: 'public'
    }
});

if (!supabaseUrl || !supabaseKey) {
    console.error('SUPABASE_URL or SUPABASE_ANON_KEY missing');
}

// CORS-Headers fÃ¼r alle Antworten
const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Type': 'application/json'
};

// Hilfsfunktion fÃ¼r Base64 zu Buffer Konvertierung
function base64ToBuffer(base64String) {
    // Entferne Data URL Prefix falls vorhanden
    const base64Data = base64String.replace(/^data:image\/[a-z]+;base64,/, '');
    return Buffer.from(base64Data, 'base64');
}

// Hilfsfunktion fÃ¼r Dateiname generierung
function generateFileName(originalName, productId) {
    const timestamp = Date.now();
    const extension = originalName ? originalName.split('.').pop() : 'jpg';
    return `product_${productId}_${timestamp}.${extension}`;
}

// ============ KLEIDUNG: POSITIONEN (Status je Artikel) ============
// Eine Position = ein Stück einer Bestellung. Bestand wird bei der Bestellung abgebucht
// (SQL-Funktionen aus sql/kleidung_etappe2.sql).
const POSITION_STATUSES = ['bestellt', 'fehlt', 'abholbereit', 'ausgegeben', 'storniert'];
const POSITION_OPEN_STATUSES = ['bestellt', 'fehlt', 'abholbereit'];

// Positionen einer Bestellung laden; null, wenn die Tabelle (noch) nicht existiert
async function loadOrderPositions(orderId) {
    const { data, error } = await supabase
        .from('clothing_order_positions')
        .select('*')
        .eq('order_id', orderId)
        .order('id');
    if (error) {
        console.error('Positionen laden fehlgeschlagen:', error.message);
        return null;
    }
    return data || [];
}

// Bestand für eine Position ab- (book = true) oder zurückbuchen (false)
async function positionStock(positionId, book) {
    const { error } = await supabase.rpc('clothing_position_stock', { p_position_id: positionId, p_book: book });
    if (error) throw error;
}

// Größe/Farbe einer Position ändern: alten Bestand zurück-, neuen abbuchen
async function changePositionVariant(pos, size, color) {
    const newSize = size !== undefined ? (size || null) : pos.size;
    const newColor = color !== undefined ? (color || null) : pos.color;
    if (newSize === pos.size && newColor === pos.color) return pos;
    const wasBooked = pos.stock_booked;
    if (wasBooked) await positionStock(pos.id, false);
    const { data, error } = await supabase
        .from('clothing_order_positions')
        .update({ size: newSize, color: newColor, updated_at: new Date().toISOString() })
        .eq('id', pos.id)
        .select()
        .single();
    if (error) throw error;
    if (wasBooked) await positionStock(pos.id, true);
    return data;
}

// Eine Position ändern (Status, Größe, Farbe, Notiz, Berechnet) inkl. Bestandsbuchung
async function updatePosition(positionId, changes) {
    const { data: pos, error: loadError } = await supabase
        .from('clothing_order_positions')
        .select('*')
        .eq('id', positionId)
        .single();
    if (loadError || !pos) {
        const err = new Error('Position nicht gefunden');
        err.statusCode = 404;
        throw err;
    }
    if (changes.status !== undefined && !POSITION_STATUSES.includes(changes.status)) {
        const err = new Error('Ungültiger Status: ' + changes.status);
        err.statusCode = 400;
        throw err;
    }

    if (changes.size !== undefined || changes.color !== undefined) {
        await changePositionVariant(pos, changes.size, changes.color);
    }

    const now = new Date().toISOString();
    const fields = { updated_at: now };
    if (changes.status !== undefined && changes.status !== pos.status) {
        fields.status = changes.status;
        if (changes.status === 'abholbereit') fields.ready_at = now;
        fields.delivered_at = changes.status === 'ausgegeben' ? now : null;
        // Stornieren bucht zurück, Reaktivieren bucht wieder ab
        if (changes.status === 'storniert') await positionStock(pos.id, false);
        if (pos.status === 'storniert') await positionStock(pos.id, true);
    }
    if (changes.notes !== undefined) fields.notes = changes.notes || null;
    if (changes.billed !== undefined) {
        fields.billed = !!changes.billed;
        fields.billed_at = changes.billed ? now : null;
        if (changes.billing_id !== undefined) fields.billing_id = changes.billing_id || null;
    }

    const { data, error } = await supabase
        .from('clothing_order_positions')
        .update(fields)
        .eq('id', positionId)
        .select()
        .single();
    if (error) throw error;
    return data;
}

// Status/billed der Bestellung aus den Positionen ableiten, damit die bisherigen Seiten stimmen
async function syncOrderFromPositions(orderId) {
    const positions = await loadOrderPositions(orderId);
    if (!positions || positions.length === 0) return;
    const { data: order } = await supabase
        .from('clothing_orders')
        .select('status, billed')
        .eq('id', orderId)
        .single();
    if (!order) return;

    const active = positions.filter(p => p.status !== 'storniert');
    const fields = {};
    if (active.length === 0) {
        if (order.status !== 'cancelled') fields.status = 'cancelled';
    } else if (active.every(p => p.status === 'ausgegeben')) {
        const allBilled = active.every(p => p.billed);
        const target = (order.status === 'shipped' && !allBilled) ? 'shipped' : 'completed';
        if (order.status !== target) {
            fields.status = target;
            fields.delivered_at = new Date().toISOString();
        }
    } else if (order.status === 'completed' || order.status === 'cancelled' || order.status === 'shipped') {
        fields.status = 'pending';
    }
    const allBilled = active.length > 0 && active.every(p => p.billed);
    if (!!order.billed !== allBilled) fields.billed = allBilled;

    if (Object.keys(fields).length > 0) {
        fields.updated_at = new Date().toISOString();
        await supabase.from('clothing_orders').update(fields).eq('id', orderId);
    }
}

// Alle Zeilen einer Abfrage seitenweise laden (Supabase liefert max. 1000 pro Abfrage)
async function fetchAllRows(buildQuery) {
    const pageSize = 1000;
    let all = [];
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) throw error;
        all = all.concat(data || []);
        if (!data || data.length < pageSize) break;
    }
    return all;
}

// ============ ANMELDE-SCHLÜSSEL FÜR KASSE/ADMIN (13.12.2026) ============
// Beim Login bekommt der Browser einen signierten Schlüssel (HMAC). Nur damit dürfen pretix-Gutscheine
// geprüft, eingelöst und zurückgebucht werden. Geheimnis: KASSE_SECRET oder – falls nicht gesetzt –
// abgeleitet aus PRETIX_TOKEN (wird PRETIX_TOKEN getauscht, müssen sich Kasse/Admin neu anmelden).
const crypto = require('crypto');
const AUTH_TOKEN_DAYS = 400;

function authSecret() {
    if (process.env.KASSE_SECRET) return process.env.KASSE_SECRET;
    if (process.env.PRETIX_TOKEN) return crypto.createHash('sha256').update('saarcade-kasse:' + process.env.PRETIX_TOKEN).digest('hex');
    return null;
}

function createAuthToken(userId, role) {
    const secret = authSecret();
    if (!secret) return null;
    // Kassen-Gerät bleibt lange angemeldet, persönliche Logins (Backend) höchstens 2 Tage (15.12.2026)
    const days = role === 'bartender' ? AUTH_TOKEN_DAYS : 2;
    const payload = Buffer.from(JSON.stringify({ u: userId, r: role, x: Math.floor(Date.now() / 1000) + days * 86400 })).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
}

// liefert { u, r } oder null
function readAuthToken(req, roles) {
    const secret = authSecret();
    const header = req.headers && (req.headers.authorization || req.headers.Authorization);
    if (!secret || !header || !header.startsWith('Bearer ')) return null;
    const [payload, sig] = header.slice(7).trim().split('.');
    if (!payload || !sig) return null;
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
    const a = Buffer.from(sig), b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (!data.x || data.x < Date.now() / 1000) return null;
        if (roles && !roles.includes(data.r)) return null;
        return data;
    } catch (e) {
        return null;
    }
}

// ============ PRETIX-GUTSCHEINE (13.12.2026) ============
// Vercel-Umgebungsvariablen: PRETIX_TOKEN (Pflicht, Team-Token nur mit Recht "Wertgutscheine"),
// optional PRETIX_URL (Standard https://www.pinballevents.de) und PRETIX_ORGANIZER (Standard saarcade).
function normalizeGiftcardCode(code) {
    return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function pretixGiftcards(method, suffix, body) {
    const base = (process.env.PRETIX_URL || 'https://www.pinballevents.de').replace(/\/+$/, '');
    const organizer = process.env.PRETIX_ORGANIZER || 'saarcade';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
        const response = await fetch(`${base}/api/v1/organizers/${encodeURIComponent(organizer)}/giftcards/${suffix}`, {
            method,
            headers: {
                'Authorization': `Token ${process.env.PRETIX_TOKEN}`,
                'Content-Type': 'application/json',
                'Accept': 'application/json'
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: controller.signal
        });
        let data = null;
        try { data = await response.json(); } catch (e) { data = null; }
        return { status: response.status, ok: response.ok, data };
    } finally {
        clearTimeout(timer);
    }
}

// Gutschein über den Code suchen; liefert { card } oder { error, status }
async function findGiftcard(code) {
    const secret = normalizeGiftcardCode(code);
    if (secret.length < 6) return { status: 400, error: 'Bitte den Gutschein-Code vollständig eingeben' };
    const r = await pretixGiftcards('GET', `?secret=${encodeURIComponent(secret)}`);
    if (r.status === 401 || r.status === 403) return { status: 502, error: 'pretix verweigert den Zugriff – Token in Vercel prüfen' };
    if (!r.ok) return { status: 502, error: `pretix antwortet nicht richtig (HTTP ${r.status})` };
    const results = (r.data && r.data.results) || [];
    const card = results.find(c => normalizeGiftcardCode(c.secret) === secret);
    if (!card) return { status: 404, error: 'Gutschein nicht gefunden – Code bitte prüfen' };
    return { card };
}

function giftcardInfo(card) {
    const expired = !!(card.expires && new Date(card.expires) < new Date());
    const secret = normalizeGiftcardCode(card.secret);
    return {
        id: card.id,
        value: parseFloat(card.value) || 0,
        currency: card.currency,
        expires: card.expires || null,
        expired,
        testmode: !!card.testmode,
        codeHint: secret.slice(-4)
    };
}

const toCents = v => Math.round((parseFloat(v) || 0) * 100);

// ============ ZUGÄNGE / ROLLEN (15.12.2026) ============
// Rollen: admin (alles + Zugänge), erweitert (alles außer Zugänge), benutzer (Mitglieder/Produkte/Bestand),
// kleidung (Kleidungsverwaltung), bartender (Kassen-Gerät).
const BACKEND_ROLES = ['admin', 'erweitert', 'benutzer'];

// Schlüssel prüfen UND aktuellen Stand in der Datenbank (gesperrt? Rolle geändert?) – liefert { id, role } oder null
async function requireAccount(req, roles) {
    const token = readAuthToken(req);
    if (!token) return null;
    const { data, error } = await supabase.rpc('account_check', { p_id: token.u });
    if (error) throw error;
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || row.active === false) return null;
    if (roles && !roles.includes(row.role)) return null;
    return { id: token.u, role: row.role };
}

// Fehlermeldung aus einer Datenbank-Funktion (raise exception) lesbar weitergeben
function dbErrorMessage(error) {
    return (error && (error.message || error.details)) || 'Unbekannter Fehler';
}

// Haupthandler fÃ¼r alle API-Requests
module.exports = async (req, res) => {
    // CORS Preflight
    if (req.method === 'OPTIONS') {
        Object.entries(corsHeaders).forEach(([key, value]) => {
            res.setHeader(key, value);
        });
        return res.status(200).end();
    }

    // Headers setzen
    Object.entries(corsHeaders).forEach(([key, value]) => {
        res.setHeader(key, value);
    });

    try {
        const { url, method } = req;
        const path = url.replace('/api', '').split('?')[0];
        const pathParts = path.split('/').filter(p => p);
        
        console.log(`${method} ${path}`);

// ============ LOGIN (SICHER MIT PASSWORT-HASHING) ============
        if (path === '/login' && method === 'POST') {
            try {
                const { username, password, role } = req.body;
                
                if (!username || !password) {
                    return res.status(400).json({ error: 'Username und Passwort erforderlich' });
                }

                // Nutze die sichere admin_login Funktion aus der Datenbank
                const { data, error } = await supabase
                    .rpc('admin_login', {
                        p_username: username,
                        p_password: password
                    });

                if (error) {
                    console.error('Login RPC error:', error);
                    return res.status(500).json({ error: 'Login fehlgeschlagen' });
                }

                // data ist ein Array mit einem Element
                const loginResult = data && data[0];

                if (!loginResult || !loginResult.success) {
                    return res.status(401).json({ 
                        error: loginResult?.error_message || 'Ungültige Anmeldedaten' 
                    });
                }

                // Prüfe Rolle (falls angefordert; seit 15.12.2026 auch Liste erlaubter Rollen)
                const allowedRoles = Array.isArray(role) ? role : (role ? [role] : null);
                if (allowedRoles && !allowedRoles.includes(loginResult.role)) {
                    return res.status(403).json({ error: 'Keine Berechtigung für diesen Bereich' });
                }

                // Erfolgreicher Login
                return res.status(200).json({
                    success: true,
                    user: {
                        id: loginResult.user_id,
                        username: loginResult.username,
                        role: loginResult.role,
                        display_name: loginResult.display_name || loginResult.username
                    },
                    // Anmelde-Schlüssel für geschützte Funktionen (pretix-Gutscheine)
                    token: createAuthToken(loginResult.user_id, loginResult.role)
                });

            } catch (error) {
                console.error('Login error:', error);
                return res.status(500).json({ error: 'Login fehlgeschlagen' });
            }
        }
        
        // ============ ZUGÄNGE VERWALTEN (nur Rolle admin) ============
        if (path === '/accounts' && method === 'GET') {
            if (!await requireAccount(req, ['admin'])) return res.status(403).json({ error: 'Nur für Admins' });
            const { data, error } = await supabase.rpc('account_list');
            if (error) return res.status(500).json({ error: dbErrorMessage(error) });
            return res.status(200).json(data || []);
        }

        if ((path === '/accounts' && method === 'POST') || (pathParts[0] === 'accounts' && /^\d+$/.test(pathParts[1] || '') && method === 'PUT')) {
            const me = await requireAccount(req, ['admin']);
            if (!me) return res.status(403).json({ error: 'Nur für Admins' });
            const b = req.body || {};
            const id = method === 'PUT' ? parseInt(pathParts[1], 10) : null;
            // sich selbst nicht aussperren
            if (id === me.id && (b.active === false || b.role !== 'admin')) {
                return res.status(400).json({ error: 'Den eigenen Zugang bitte nicht sperren oder herabstufen' });
            }
            const { data, error } = await supabase.rpc('account_save', {
                p_id: id,
                p_username: b.username,
                p_display_name: b.display_name || null,
                p_role: b.role,
                p_active: b.active !== false,
                p_password: b.password || null
            });
            if (error) return res.status(400).json({ error: dbErrorMessage(error) });
            return res.status(method === 'POST' ? 201 : 200).json({ success: true, id: data });
        }

        // Eigenes Passwort ändern (jede angemeldete Rolle)
        if (path === '/accounts/password' && method === 'POST') {
            const me = await requireAccount(req, null);
            if (!me) return res.status(401).json({ error: 'Bitte neu anmelden' });
            const b = req.body || {};
            const { error } = await supabase.rpc('account_change_password', {
                p_id: me.id, p_old: b.oldPassword || '', p_new: b.newPassword || ''
            });
            if (error) return res.status(400).json({ error: dbErrorMessage(error) });
            return res.status(200).json({ success: true });
        }

        // ============ HEALTH CHECK ============
        if (path === '/health') {
            return res.status(200).json({
                status: 'ok',
                timestamp: new Date().toISOString(),
                database: 'connected',
                version: '2.1.0-with-images'
            });
        }

        // ============ NEUER IMAGE UPLOAD ENDPUNKT ============
        if (path === '/upload-image' && method === 'POST') {
            try {
                const { image, fileName, productId } = req.body;
                
                if (!image) {
                    return res.status(400).json({ error: 'Kein Bild bereitgestellt' });
                }

                // Konvertiere Base64 zu Buffer
                const imageBuffer = base64ToBuffer(image);
                
                // Generiere eindeutigen Dateinamen
                const uniqueFileName = generateFileName(fileName, productId || 'temp');
                const filePath = `product-images/${uniqueFileName}`;

                // Upload zu Supabase Storage
                const { data: uploadData, error: uploadError } = await supabase.storage
                    .from('product-images')
                    .upload(filePath, imageBuffer, {
                        contentType: 'image/jpeg',
                        upsert: true
                    });

                if (uploadError) {
                    console.error('Upload Error:', uploadError);
                    return res.status(500).json({ error: 'Fehler beim Hochladen des Bildes' });
                }

                // Generiere Ã¶ffentliche URL
                const { data: urlData } = supabase.storage
                    .from('product-images')
                    .getPublicUrl(filePath);

                return res.status(200).json({
                    success: true,
                    imageUrl: urlData.publicUrl,
                    fileName: uniqueFileName,
                    filePath: filePath
                });

            } catch (error) {
                console.error('Image upload error:', error);
                return res.status(500).json({ error: 'Interner Fehler beim Bildupload' });
            }
        }

// ============ PDF UPLOAD ENDPUNKT ============
        if (path === '/upload-pdf' && method === 'POST') {
            try {
                const { pdf, fileName, itemId } = req.body;
                
                if (!pdf) {
                    return res.status(400).json({ error: 'Keine PDF bereitgestellt' });
                }

                const base64Data = pdf.replace(/^data:application\/pdf;base64,/, '');
                const pdfBuffer = Buffer.from(base64Data, 'base64');
                
                const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
                const uniqueFileName = `${Date.now()}_${itemId}_${safeName}`;
                const filePath = `clothing-pdfs/${uniqueFileName}`;

                const { data: uploadData, error: uploadError } = await supabase.storage
                    .from('clothing-pdfs')
                    .upload(filePath, pdfBuffer, {
                        contentType: 'application/pdf',
                        upsert: true
                    });

                if (uploadError) {
                    console.error('PDF Upload Error:', uploadError);
                    return res.status(500).json({ error: 'Fehler beim Hochladen der PDF' });
                }

                const { data: urlData } = supabase.storage
                    .from('clothing-pdfs')
                    .getPublicUrl(filePath);

                return res.status(200).json({
                    success: true,
                    pdfUrl: urlData.publicUrl,
                    filePath: filePath
                });

            } catch (error) {
                console.error('PDF upload error:', error);
                return res.status(500).json({ error: 'Interner Fehler beim PDF-Upload' });
            }
        }

// ============ CLOTHING PASSWORD CHECK ============
        if (path === '/check-clothing-password' && method === 'POST') {
            const { password } = req.body;
            const correct = process.env.CLOTHING_PASSWORD;
            
            if (!correct) {
                return res.status(500).json({ error: 'Passwort nicht konfiguriert' });
            }
            
            if (password === correct) {
                return res.status(200).json({ success: true });
            } else {
                return res.status(401).json({ error: 'Falsches Passwort' });
            }
        }
        
// ============ IMAGE DELETE ENDPUNKT ============
        if (pathParts[0] === 'delete-image' && method === 'DELETE') {
            try {
                const { filePath } = req.body;
                
                if (!filePath) {
                    return res.status(400).json({ error: 'Kein Dateipfad angegeben' });
                }

                const { error: deleteError } = await supabase.storage
                    .from('product-images')
                    .remove([filePath]);

                if (deleteError) {
                    console.error('Delete Error:', deleteError);
                    return res.status(500).json({ error: 'Fehler beim LÃ¶schen des Bildes' });
                }

                return res.status(200).json({ success: true });

            } catch (error) {
                console.error('Image delete error:', error);
                return res.status(500).json({ error: 'Interner Fehler beim LÃ¶schen' });
            }
        }

        // ============ DASHBOARD ============
if (path === '/dashboard' && method === 'GET') {
            try {
                const { data: users } = await supabase.from('users').select('*').eq('role', 'member');
                const { data: allUsers } = await supabase.from('users').select('balance, role').eq('role', 'member');
                const { data: products } = await supabase.from('products').select('stock, available').eq('available', true);
                const { data: allProducts } = await supabase.from('products').select('stock, min_stock');
                
// Nicht abgerechnete UND nicht stornierte Transaktionen (ohne manuelle Buchungen)
const { data: unbilledTransactions } = await supabase
    .from('transactions')
    .select('total')
    .is('billing_id', null)
    .eq('cancelled', false)
    .not('payment_method', 'in', '(manual_booking,card_settlement)');

                // Mitglieder mit negativem Saldo (offener Betrag)
                const membersWithDebt = allUsers ? allUsers.filter(u => u.balance < 0).length : 0;
                
                const stats = {
                    member_count: users ? users.filter(u => !u.archived_at).length : 0, // ohne Archiv
                    available_products: products ? products.length : 0,
                    total_stock: allProducts ? allProducts.reduce((sum, p) => sum + (p.stock || 0), 0) : 0,
                    low_stock_count: allProducts ? allProducts.filter(p => (p.stock || 0) <= (p.min_stock || 0)).length : 0,
                    members_with_debt: membersWithDebt,
                    unbilled_revenue: unbilledTransactions ? unbilledTransactions.reduce((sum, t) => sum + (t.total || 0), 0) : 0
                };

                return res.status(200).json(stats);            } catch (error) {
                console.error('Dashboard error:', error);
                return res.status(500).json({ error: 'Dashboard data fetch failed' });
            }
        }

        // ============ USERS ENDPUNKTE ============
        
        // GET /users - Alle aktiven Benutzer (Archivierte nur mit ?include_archived=1, 24.12.2026)
        if (path === '/users' && method === 'GET') {
            const fields = 'id, first_name, last_name, email, role, balance, sepa_active, iban, barcodes, user_pin, pin_require_for_name_search, pin_require_for_barcode, voucher_access';
            const includeArchived = new URLSearchParams(String(req.url).split('?')[1] || '').get('include_archived') === '1';
            let { data, error } = await supabase
                .from('users')
                .select(fields + ', archived_at')
                .order('first_name');
            if (error && error.code === '42703') {
                // Spalte fehlt noch (sql/mitglieder_archiv.sql nicht ausgeführt): Kasse muss trotzdem laufen
                ({ data, error } = await supabase.from('users').select(fields).order('first_name'));
            }
            
            if (error) throw error;
            return res.status(200).json((data || []).filter(u => includeArchived || !u.archived_at));
        }// GET /users/id/{id} - Benutzer per ID
if (pathParts[0] === 'users' && pathParts[1] === 'id' && pathParts[2] && method === 'GET') {
    const userId = parseInt(pathParts[2]);
    
    if (isNaN(userId)) {
        return res.status(400).json({ error: 'UngÃ¼ltige Benutzer-ID' });
    }
    
    const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', userId)
        .single();
    
    if (error) {
        if (error.code === 'PGRST116') {
            return res.status(404).json({ error: 'Benutzer nicht gefunden' });
        }
        throw error;
    }
    
    return res.status(200).json(data);
}
        
// GET /users/{barcode} - Benutzer per Barcode
if (pathParts[0] === 'users' && pathParts[1] && method === 'GET') {
    const barcode = pathParts[1].toUpperCase();
    
    const { data, error } = await supabase
        .from('users')
        .select('*')
        .contains('barcodes', [barcode])
        .single();
    
    if (error) {
        if (error.code === 'PGRST116') {
            return res.status(404).json({ error: 'Benutzer nicht gefunden' });
        }
        throw error;
    }
    
    // Archivierte Mitglieder können an der Kasse nicht mehr angemeldet werden
    if (data.archived_at) {
        return res.status(404).json({ error: 'Mitglied ist archiviert' });
    }
    
    return res.status(200).json(data);
}

// POST /voucher-sales - Neuen Gutscheinverkauf speichern
        if (path === '/voucher-sales' && method === 'POST') {
            const voucherData = req.body;
            
            if (!voucherData.member_id || !voucherData.voucher_serial_number || !voucherData.voucher_hologram_number) {
                return res.status(400).json({ 
                    error: 'Pflichtfelder fehlen: member_id, voucher_serial_number, voucher_hologram_number' 
                });
            }

            const { data, error } = await supabase
                .from('voucher_sales')
                .insert([voucherData])
                .select()
                .single();
            
            if (error) throw error;
            return res.status(201).json(data);
        }

        // PUT /voucher-sales/{id} { ticket_shop_completed } - Gutschein im Ticket-Shop eingepflegt (24.12.2026)
        if (pathParts[0] === 'voucher-sales' && /^\d+$/.test(pathParts[1] || '') && method === 'PUT') {
            if (!await requireAccount(req, ['admin', 'erweitert'])) {
                return res.status(403).json({ error: 'Keine Berechtigung – bitte abmelden und neu anmelden' });
            }
            const completed = (req.body || {}).ticket_shop_completed === true;
            const { data, error } = await supabase
                .from('voucher_sales')
                .update({ ticket_shop_completed: completed, ticket_shop_completed_at: completed ? new Date().toISOString() : null })
                .eq('id', parseInt(pathParts[1], 10))
                .select();
            if (error) return res.status(500).json({ error: dbErrorMessage(error) });
            if (!data || !data.length) return res.status(404).json({ error: 'Gutschein nicht gefunden oder Änderung nicht erlaubt' });
            return res.status(200).json(data[0]);
        }

        // GET /voucher-sales - Alle Gutscheinverkäufe
        if (path === '/voucher-sales' && method === 'GET') {
            const { data, error } = await supabase
                .from('voucher_sales')
                .select('*')
                .order('created_at', { ascending: false });
            
            if (error) throw error;
            return res.status(200).json(data || []);
        }
        
// POST /users - Neuen Benutzer erstellen
if (path === '/users' && method === 'POST') {
    const userData = req.body;
    
    if (!userData.first_name || !userData.last_name || !userData.barcodes || userData.barcodes.length === 0) {
        return res.status(400).json({ error: 'Pflichtfelder fehlen: first_name, last_name, barcodes' });
    }

    // Barcode-Eindeutigkeit prüfen für alle Barcodes
    for (const barcode of userData.barcodes) {
        const { data: existingUsers } = await supabase
            .from('users')
            .select('id')
            .contains('barcodes', [barcode]);

        if (existingUsers && existingUsers.length > 0) {
            return res.status(400).json({ error: `Barcode ${barcode} bereits vergeben` });
        }
    }
    
    const { data, error } = await supabase
        .from('users')
        .insert([{
            first_name: userData.first_name,
            last_name: userData.last_name,
            role: userData.role || 'member',
            barcodes: userData.barcodes,  // Array
            balance: userData.balance || 0,
            sepa_active: userData.sepa_active || false,
            email: userData.email || null,
            iban: userData.iban || null,
            user_pin: null,
            pin_require_for_name_search: false,
            pin_require_for_barcode: false,
            voucher_access: userData.voucher_access || false
        }])
        .select()
        .single();
    
    if (error) throw error;
    return res.status(201).json(data);
}

// PUT /users/{id} - Benutzer bearbeiten
if (pathParts[0] === 'users' && pathParts[1] && method === 'PUT') {
    const userId = parseInt(pathParts[1]);
    const userData = req.body;
    
    if (isNaN(userId)) {
        return res.status(400).json({ error: 'UngÃ¼ltige Benutzer-ID' });
    }

    // Barcode-Eindeutigkeit prÃ¼fen (ausgenommen aktueller Benutzer)
    if (userData.barcodes && userData.barcodes.length > 0) {
        for (const barcode of userData.barcodes) {
            const { data: existingUser } = await supabase
                .from('users')
                .select('id')
                .contains('barcodes', [barcode])
                .neq('id', userId)
                .single();

            if (existingUser) {
                return res.status(400).json({ error: `Barcode ${barcode} bereits vergeben` });
            }
        }
    }

    const { data, error } = await supabase
        .from('users')
        .update({
            first_name: userData.first_name,
            last_name: userData.last_name,
            role: userData.role,
            barcodes: userData.barcodes,  // Array
            balance: userData.balance,
            sepa_active: userData.sepa_active,
            email: userData.email,
            iban: userData.iban,
            user_pin: userData.user_pin,
            pin_require_for_name_search: userData.pin_require_for_name_search,
            pin_require_for_barcode: userData.pin_require_for_barcode,
            voucher_access: userData.voucher_access,
            // Nur wenn ausdrücklich archiviert/zurückgeholt wird; sonst bleibt der Wert unverändert
            ...(typeof userData.archived === 'boolean'
                ? { archived_at: userData.archived ? new Date().toISOString() : null } : {})
        })
        .eq('id', userId)
        .select()
        .single();
    
    if (error) {
        if (error.code === 'PGRST116') {
            return res.status(404).json({ error: 'Benutzer nicht gefunden' });
        }
        throw error;
    }
    
    return res.status(200).json(data);
}


        // DELETE /users/{id} - Benutzer lÃ¶schen
        if (pathParts[0] === 'users' && pathParts[1] && method === 'DELETE') {
            const userId = parseInt(pathParts[1]);
            
            if (isNaN(userId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Benutzer-ID' });
            }

            const { error } = await supabase
                .from('users')
                .delete()
                .eq('id', userId);
            
            if (error) throw error;
            return res.status(200).json({ message: 'Benutzer erfolgreich gelÃ¶scht' });
        }

        // ============ PRODUCTS ENDPUNKTE (ERWEITERT) ============
        
        // GET /products - Alle Produkte
        if (path === '/products' && method === 'GET') {
            const { data, error } = await supabase
                .from('products')
                .select('*')
                .order('sort_order', { ascending: true })
                .order('name', { ascending: true });
            
            if (error) throw error;
            return res.status(200).json(data || []);
        }

// GET /products/barcode/{barcode} - Produkt per Barcode
if (pathParts[0] === 'products' && pathParts[1] === 'barcode' && pathParts[2] && method === 'GET') {
    const barcode = pathParts[2];
    
    const { data, error } = await supabase
        .from('products')
        .select('*')
        .contains('barcodes', [barcode])
        .eq('available', true)
        .single();
    
    if (error) {
        if (error.code === 'PGRST116') {
            return res.status(404).json({ error: 'Produkt nicht gefunden' });
        }
        throw error;
    }
    
    return res.status(200).json(data);
}

// GET /products/{id} - Produkt per ID
if (pathParts[0] === 'products' && pathParts[1] && pathParts[1] !== 'barcode' && method === 'GET') {
    const productId = parseInt(pathParts[1]);
    
    if (isNaN(productId)) {
        return res.status(400).json({ error: 'UngÃ¼ltige Produkt-ID' });
    }
    
    const { data, error } = await supabase
        .from('products')
        .select('*')
        .eq('id', productId)
        .single();
    
    if (error) {
        if (error.code === 'PGRST116') {
            return res.status(404).json({ error: 'Produkt nicht gefunden' });
        }
        throw error;
    }
    
    return res.status(200).json(data);
}

// POST /products - Neues Produkt erstellen
if (path === '/products' && method === 'POST') {
    const productData = req.body;
    
    if (!productData.name || !productData.member_price || !productData.guest_price) {
        return res.status(400).json({ error: 'Pflichtfelder fehlen: name, member_price, guest_price' });
    }

    // Barcode-Eindeutigkeit prÃ¼fen (falls angegeben)
    if (productData.barcodes && productData.barcodes.length > 0) {
        for (const barcode of productData.barcodes) {
            const { data: existingProduct } = await supabase
                .from('products')
                .select('id')
                .contains('barcodes', [barcode])
                .single();

            if (existingProduct) {
                return res.status(400).json({ error: `Barcode ${barcode} bereits vergeben` });
            }
        }
    }

    const { data, error } = await supabase
        .from('products')
        .insert([{
            name: productData.name,
            category: productData.category || 'sonstiges',
            tax_rate: (productData.tax_rate != null && productData.tax_rate !== '' && [0, 7, 19].includes(Number(productData.tax_rate))) ? Number(productData.tax_rate) : 19, // sql/products_tax_rate.sql
            image: productData.image || '📦',
            member_price: productData.member_price,
            guest_price: productData.guest_price,
            stock: productData.stock || 0,
            min_stock: productData.min_stock || 5,
            barcodes: productData.barcodes || [],  // Array
            available: productData.available !== false,
            is_favorite: productData.is_favorite || false,
            sort_order: productData.sort_order || 999,
            image_url: productData.image_url || null,
            image_file_path: productData.image_file_path || null
        }])
        .select()
        .single();
    
    if (error) throw error;
    return res.status(201).json(data);
}

// PUT /products/{id} - Produkt bearbeiten
if (pathParts[0] === 'products' && pathParts[1] && method === 'PUT') {
    const productId = parseInt(pathParts[1]);
    const productData = req.body;
    
    if (isNaN(productId)) {
        return res.status(400).json({ error: 'UngÃ¼ltige Produkt-ID' });
    }

    // Barcode-Eindeutigkeit prÃ¼fen (ausgenommen aktuelles Produkt)
    if (productData.barcodes && productData.barcodes.length > 0) {
        for (const barcode of productData.barcodes) {
            const { data: existingProduct } = await supabase
                .from('products')
                .select('id')
                .contains('barcodes', [barcode])
                .neq('id', productId)
                .single();

            if (existingProduct) {
                return res.status(400).json({ error: `Barcode ${barcode} bereits vergeben` });
            }
        }
    }

    // Rest wie vorher, nur barcodes statt barcode
    const { data, error } = await supabase
        .from('products')
        .update({
            name: productData.name,
            category: productData.category,
            // nur ändern, wenn mitgeschickt (undefined wird nicht gespeichert)
            tax_rate: (productData.tax_rate != null && productData.tax_rate !== '' && [0, 7, 19].includes(Number(productData.tax_rate))) ? Number(productData.tax_rate) : undefined,
            image: productData.image,
            member_price: productData.member_price,
            guest_price: productData.guest_price,
            stock: productData.stock,
            min_stock: productData.min_stock,
            barcodes: productData.barcodes,  // Array
            available: productData.available,
            is_favorite: productData.is_favorite,
            sort_order: productData.sort_order,
            image_url: productData.image_url,
            image_file_path: productData.image_file_path
        })
        .eq('id', productId)
        .select()
        .single();
    
    if (error) {
        if (error.code === 'PGRST116') {
            return res.status(404).json({ error: 'Produkt nicht gefunden' });
        }
        throw error;
    }
    
    return res.status(200).json(data);
}

        // DELETE /products/{id} - Produkt lÃ¶schen (MIT BILDLÃ–SCHUNG)
        if (pathParts[0] === 'products' && pathParts[1] && method === 'DELETE') {
            const productId = parseInt(pathParts[1]);
            
            if (isNaN(productId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Produkt-ID' });
            }

            // Produktbild lÃ¶schen
            try {
                const { data: product } = await supabase
                    .from('products')
                    .select('image_file_path')
                    .eq('id', productId)
                    .single();

                if (product && product.image_file_path) {
                    await supabase.storage
                        .from('product-images')
                        .remove([product.image_file_path]);
                }
            } catch (deleteError) {
                console.warn('Could not delete product image:', deleteError);
            }

            const { error } = await supabase
                .from('products')
                .delete()
                .eq('id', productId);
            
            if (error) throw error;
            return res.status(200).json({ message: 'Produkt erfolgreich gelÃ¶scht' });
        }

        // ============ TRANSACTIONS ENDPUNKTE ============
        
// GET /transactions - Alle Transaktionen mit Pagination
if (path === '/transactions' && method === 'GET') {
    const url = new URL(req.url, `https://${req.headers.host}`);
    const limit = parseInt(url.searchParams.get('limit')) || 100;
    const offset = parseInt(url.searchParams.get('offset')) || 0;
    const filter = url.searchParams.get('filter') || 'all';
    const userIdParam = url.searchParams.get('user_id');

    // Nur Buchungen eines Accounts (optional nur nicht abgerechnete).
    // Spart der Kasse das Laden aller Buchungen und umgeht die 1000-Zeilen-Grenze von Supabase.
    if (userIdParam) {
        const userId = parseInt(userIdParam);
        if (isNaN(userId)) {
            return res.status(400).json({ error: 'Ungültige Benutzer-ID' });
        }
        const unbilledOnly = url.searchParams.get('unbilled') === 'true';
        // Kassenabschluss: auch Kontoausgleiche per Karte, die dieser Barkeeper kassiert hat (booked_by)
        const includeBooked = url.searchParams.get('include_booked') === 'true';
        // Optional: nur Buchungen nach diesem Zeitpunkt (Barkasse: seit der letzten Abrechnung)
        const since = url.searchParams.get('since');
        if (since && isNaN(Date.parse(since))) {
            return res.status(400).json({ error: 'Ungültiger Zeitpunkt (since)' });
        }
        // Optional: nur Buchungen bis einschließlich diesem Zeitpunkt (Beleg im Admin nachträglich)
        const until = url.searchParams.get('until');
        if (until && isNaN(Date.parse(until))) {
            return res.status(400).json({ error: 'Ungültiger Zeitpunkt (until)' });
        }
        const pageSize = 1000;
        let all = [];

        for (let from = 0; ; from += pageSize) {
            let userQuery = supabase
                .from('transactions')
                .select('*')
                .order('created_at', { ascending: false })
                .range(from, from + pageSize - 1);
            userQuery = includeBooked
                ? userQuery.or(`user_id.eq.${userId},booked_by.eq.${userId}`)
                : userQuery.eq('user_id', userId);

            if (unbilledOnly) {
                userQuery = userQuery.is('billing_id', null).not('is_billed', 'is', true);
            }
            if (since) {
                userQuery = userQuery.gt('created_at', since);
            }
            if (until) {
                userQuery = userQuery.lte('created_at', until);
            }

            const { data, error } = await userQuery;
            if (error) throw error;

            all = all.concat(data || []);
            if (!data || data.length < pageSize) break;
        }

        return res.status(200).json({
            transactions: all,
            totalCount: all.length,
            limit: all.length,
            offset: 0
        });
    }

    let query = supabase
        .from('transactions')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false });
    
    // Zeitfilter anwenden
    const now = new Date();
    if (filter === 'today') {
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        query = query.gte('created_at', today.toISOString());
    } else if (filter === 'week') {
        const weekAgo = new Date(now);
        weekAgo.setDate(weekAgo.getDate() - 7);
        query = query.gte('created_at', weekAgo.toISOString());
    } else if (filter === 'month') {
        const monthAgo = new Date(now);
        monthAgo.setMonth(monthAgo.getMonth() - 1);
        query = query.gte('created_at', monthAgo.toISOString());
    }
    
    // Pagination anwenden
    query = query.range(offset, offset + limit - 1);
    
    const { data, error, count } = await query;
    
    if (error) throw error;
    return res.status(200).json({
        transactions: data || [],
        totalCount: count || 0,
        limit,
        offset
    });
        }

        // ============ PRETIX-GUTSCHEINE ============
        // POST /pretix/giftcard { code } – Guthaben prüfen (nur angemeldete Kasse/Admin)
        if (path === '/pretix/giftcard' && method === 'POST') {
            if (!process.env.PRETIX_TOKEN) return res.status(503).json({ error: 'pretix ist noch nicht eingerichtet (PRETIX_TOKEN fehlt in Vercel)' });
            if (!readAuthToken(req, ['bartender', 'admin', 'erweitert'])) return res.status(401).json({ error: 'Kasse bitte einmal abmelden und neu anmelden (Anmelde-Schlüssel fehlt)', needLogin: true });
            try {
                const found = await findGiftcard(req.body && req.body.code);
                if (found.error) return res.status(found.status).json({ error: found.error });
                return res.status(200).json(giftcardInfo(found.card));
            } catch (error) {
                console.error('pretix lookup failed:', error);
                return res.status(502).json({ error: 'pretix nicht erreichbar – Internet prüfen' });
            }
        }

        // POST /pretix/redeem { code, giftcardId, expectedAmount, userId, userName, items }
        // Bucht den Gutscheinanteil in pretix ab und speichert danach die Buchung (Zahlungsart 'pretix').
        // Schlägt das Speichern fehl, wird der Betrag in pretix sofort zurückgebucht.
        if (path === '/pretix/redeem' && method === 'POST') {
            if (!process.env.PRETIX_TOKEN) return res.status(503).json({ error: 'pretix ist noch nicht eingerichtet (PRETIX_TOKEN fehlt in Vercel)' });
            const auth = readAuthToken(req, ['bartender', 'admin', 'erweitert']);
            if (!auth) return res.status(401).json({ error: 'Kasse bitte einmal abmelden und neu anmelden (Anmelde-Schlüssel fehlt)', needLogin: true });

            const body = req.body || {};
            const items = Array.isArray(body.items) ? body.items : [];
            if (!body.userId || !items.length) return res.status(400).json({ error: 'Ungültige Buchungsdaten' });
            const totalCents = items.reduce((s, it) => s + toCents(it.total), 0);
            if (totalCents <= 0) return res.status(400).json({ error: 'Betrag muss größer als 0 sein' });

            let card;
            try {
                const found = await findGiftcard(body.code);
                if (found.error) return res.status(found.status).json({ error: found.error });
                card = found.card;
            } catch (error) {
                console.error('pretix lookup failed:', error);
                return res.status(502).json({ error: 'pretix nicht erreichbar – Internet prüfen' });
            }
            const info = giftcardInfo(card);
            if (body.giftcardId && Number(body.giftcardId) !== Number(info.id)) return res.status(409).json({ error: 'Gutschein passt nicht zum geprüften Code – bitte neu prüfen' });
            if (info.expired) return res.status(409).json({ error: 'Gutschein ist abgelaufen' });
            if (info.currency && info.currency !== 'EUR') return res.status(409).json({ error: `Gutschein ist nicht in Euro (${info.currency})` });
            const valueCents = toCents(info.value);
            if (valueCents <= 0) return res.status(409).json({ error: 'Auf dem Gutschein ist kein Guthaben mehr' });
            const amountCents = Math.min(valueCents, totalCents);
            if (body.expectedAmount !== undefined && toCents(body.expectedAmount) !== amountCents) {
                return res.status(409).json({ error: 'Das Guthaben hat sich inzwischen geändert – bitte Gutschein neu prüfen' });
            }

            const ref = crypto.randomUUID();
            const amount = (amountCents / 100).toFixed(2);
            // Rest bar (Standard) oder per Karte am SumUp-Terminal (16.12.2026)
            const restByCard = body.restMethod === 'card' && totalCents > amountCents;
            const itemCount = items.reduce((s, it) => s + (parseInt(it.quantity, 10) || 1), 0);

            // 1. In pretix abbuchen
            let transact;
            try {
                transact = await pretixGiftcards('POST', `${info.id}/transact/`, {
                    value: `-${amount}`,
                    text: `Saarcade Theke: ${itemCount} Artikel, ${(totalCents / 100).toFixed(2)} EUR (Ref ${ref.slice(0, 8)})`
                });
            } catch (error) {
                console.error('pretix transact failed:', error);
                return res.status(502).json({ error: 'pretix nicht erreichbar – nichts abgebucht, bitte erneut versuchen oder bar kassieren' });
            }
            if (transact.status === 409) return res.status(409).json({ error: 'Guthaben reicht nicht (mehr) – bitte Gutschein neu prüfen' });
            if (!transact.ok) {
                console.error('pretix transact error:', transact.status, transact.data);
                return res.status(502).json({ error: `pretix hat die Abbuchung abgelehnt (HTTP ${transact.status}) – nichts abgebucht` });
            }

            // 2. Gutscheinanteil auf die Artikel verteilen (der Reihe nach) und Buchung speichern
            let rest = amountCents;
            const rpcItems = items.map(it => {
                const share = Math.min(rest, Math.max(toCents(it.total), 0));
                rest -= share;
                return {
                    productId: it.productId,
                    productName: it.productName,
                    quantity: it.quantity,
                    price: it.price,
                    total: it.total,
                    pretixAmount: share / 100,
                    cardAmount: restByCard ? (Math.max(toCents(it.total), 0) - share) / 100 : 0,
                    pretixGiftcardId: info.id,
                    pretixCodeHint: info.codeHint,
                    pretixRef: ref
                };
            });
            const { data, error } = await supabase.rpc('create_transaction_atomic', {
                p_user_id: body.userId,
                p_user_name: body.userName,
                p_items: rpcItems,
                p_payment_method: 'pretix',
                p_retried: false,
                p_original_timestamp: null
            });
            if (error || !data || !Array.isArray(data.transactions) || !data.transactions.length) {
                console.error('pretix booking failed, rolling back:', error);
                let rolledBack = false;
                try {
                    const back = await pretixGiftcards('POST', `${info.id}/transact/`, {
                        value: amount,
                        text: `Storno Saarcade Theke (Ref ${ref.slice(0, 8)}): Buchung fehlgeschlagen`
                    });
                    rolledBack = back.ok;
                } catch (e) { rolledBack = false; }
                return res.status(500).json({
                    error: rolledBack
                        ? 'Buchung konnte nicht gespeichert werden – der Gutschein wurde wieder gutgeschrieben. Bitte erneut versuchen.'
                        : `Buchung fehlgeschlagen UND Rückbuchung in pretix fehlgeschlagen: ${amount} € müssen in pretix von Hand gutgeschrieben werden (Gutschein …${info.codeHint}).`
                });
            }

            const remaining = transact.data && transact.data.value !== undefined ? parseFloat(transact.data.value) : (valueCents - amountCents) / 100;
            return res.status(201).json({
                ...data,
                pretixAmount: amountCents / 100,
                cashAmount: restByCard ? 0 : (totalCents - amountCents) / 100,
                cardAmount: restByCard ? (totalCents - amountCents) / 100 : 0,
                remainingValue: remaining,
                testmode: info.testmode,
                codeHint: info.codeHint,
                ref
            });
        }

        // POST /card-settlement { memberId, amount, bartenderId } – Mitglied gleicht sein Konto an der Theke
        // per Karte (SumUp) aus (16.12.2026). Gutschrift auf dem Mitglied, booked_by = Barkeeper-Konto.
        if (path === '/card-settlement' && method === 'POST') {
            const auth = readAuthToken(req, ['bartender', 'admin', 'erweitert']);
            if (!auth) return res.status(401).json({ error: 'Kasse bitte einmal abmelden und neu anmelden (Anmelde-Schlüssel fehlt)', needLogin: true });
            const b = req.body || {};
            const memberId = parseInt(b.memberId, 10);
            const bartenderId = parseInt(b.bartenderId, 10);
            const cents = toCents(b.amount);
            if (!memberId || !bartenderId) return res.status(400).json({ error: 'Mitglied oder Barkeeper fehlt' });
            if (cents <= 0 || cents > 100000) return res.status(400).json({ error: 'Betrag muss zwischen 0,01 € und 1.000 € liegen' });
            const { data: member, error: memberError } = await supabase
                .from('users').select('id, first_name, last_name, role').eq('id', memberId).single();
            if (memberError || !member) return res.status(404).json({ error: 'Mitglied nicht gefunden' });
            if (member.role === 'bartender') return res.status(400).json({ error: 'Kontoausgleich nur für Mitglieder' });
            const amount = cents / 100;
            const { data, error } = await supabase.rpc('create_transaction_atomic', {
                p_user_id: memberId,
                p_user_name: `${member.first_name || ''} ${member.last_name || ''}`.trim(),
                p_items: [{
                    productId: null,
                    productName: `Kontoausgleich per Karte (Theke: ${String(b.bartenderName || 'Barkeeper').slice(0, 60)})`,
                    quantity: 1,
                    price: -amount,
                    total: -amount,
                    bookedBy: bartenderId
                }],
                p_payment_method: 'card_settlement',
                p_retried: false,
                p_original_timestamp: null
            });
            if (error) {
                console.error('card settlement failed:', error);
                return res.status(500).json({ error: 'Kontoausgleich konnte nicht gespeichert werden: ' + (error.message || '') });
            }
            return res.status(201).json({ ...data, amount });
        }

        // POST /transactions - Neue Transaktion erstellen
        if (path === '/transactions' && method === 'POST') {
            const transactionData = req.body;

            // pretix-Gutscheine nur über /pretix/redeem (dort wird zuerst in pretix abgebucht)
            if (transactionData && transactionData.paymentMethod === 'pretix') {
                return res.status(400).json({ error: 'pretix-Zahlungen nur über /api/pretix/redeem' });
            }
            if (transactionData && transactionData.paymentMethod === 'card_settlement') {
                return res.status(400).json({ error: 'Kontoausgleich per Karte nur über /api/card-settlement' });
            }
            
            console.log('📝 Transaction request:', {
                userId: transactionData.userId,
                itemCount: transactionData.items?.length,
                total: transactionData.total
            });
            
            // Validierung
            if (!transactionData.userId || !transactionData.items || transactionData.items.length === 0) {
                console.error('❌ Validation failed:', transactionData);
                return res.status(400).json({ error: 'Ungültige Transaktionsdaten' });
            }

            try {
                // Verwende atomare DB-Funktion (schneller und sicherer!)
                const { data, error } = await supabase.rpc('create_transaction_atomic', {
                    p_user_id: transactionData.userId,
                    p_user_name: transactionData.userName,
                    p_items: transactionData.items,
                    p_payment_method: transactionData.paymentMethod || 'balance',
                    p_retried: transactionData.retried || false,
                    p_original_timestamp: transactionData.originalTimestamp || null
                });
                
                if (error) {
                    console.error('❌ DB function error:', error);
                    throw error;
                }
                
                // data ist ein Array mit einem Element, das unser JSONB zurückgibt
                const result = data;
                
                console.log('✅ Transaction created:', {
                    userId: transactionData.userId,
                    transactionCount: result.transactions?.length || 0,
                    newBalance: result.newBalance
                });
                
                return res.status(201).json(result);
                
            } catch (error) {
                console.error('❌ Transaction creation failed:', error);
                return res.status(500).json({ 
                    error: 'Transaktion fehlgeschlagen',
                    message: error.message,
                    timestamp: new Date().toISOString()
                });
            }
        }

// POST /transaction-logs - Log für Debugging speichern
        if (path === '/transaction-logs' && method === 'POST') {
            try {
                const logData = req.body;
                
                const { error } = await supabase
                    .from('transaction_attempt_logs')
                    .insert({
                        request_id: logData.requestId,
                        timestamp: logData.timestamp,
                        user_id: logData.userId,
                        user_name: logData.userName,
                        item_count: logData.itemCount,
                        total: logData.total,
                        payment_method: logData.paymentMethod,
                        status: logData.status,
                        duration: logData.duration,
                        error: logData.error,
                        error_type: logData.errorType,
                        response_valid: logData.responseValid
                    });
                
                if (error) throw error;
                
                return res.status(201).json({ success: true });
            } catch (error) {
                // Logging-Fehler nicht weiterwerfen
                console.warn('Log save failed:', error);
                return res.status(200).json({ success: false });
            }
        }
        
// DELETE /transactions/{id} - Transaktion stornieren (SOFT DELETE)
        if (pathParts[0] === 'transactions' && pathParts[1] && method === 'DELETE') {
            const transactionId = parseInt(pathParts[1]);
            
            if (isNaN(transactionId)) {
                return res.status(400).json({ error: 'Ungültige Transaktions-ID' });
            }

            // Prüfe ob Transaktion bereits abgerechnet ist
            const { data: transaction, error: fetchError } = await supabase
                .from('transactions')
                .select('*')
                .eq('id', transactionId)
                .single();
            
            if (fetchError) {
                if (fetchError.code === 'PGRST116') {
                    return res.status(404).json({ error: 'Transaktion nicht gefunden' });
                }
                throw fetchError;
            }

            if (transaction.is_billed || transaction.billing_id) {
                return res.status(400).json({ error: 'Abgerechnete Transaktionen können nicht storniert werden' });
            }

            if (transaction.cancelled) {
                return res.status(400).json({ error: 'Transaktion ist bereits storniert' });
            }

            // pretix-Gutschein: Anteil zuerst in pretix zurückbuchen (nur mit Anmelde-Schlüssel)
            const pretixShare = transaction.payment_method === 'pretix' ? (parseFloat(transaction.pretix_amount) || 0) : 0;
            // Kartenanteil (SumUp) ging nicht in die Barkasse – Erstattung erfolgt am Terminal / in der SumUp-App
            const cardShare = (transaction.payment_method === 'card' || transaction.payment_method === 'pretix')
                ? (parseFloat(transaction.card_amount) || 0) : 0;
            if (pretixShare > 0) {
                if (!process.env.PRETIX_TOKEN) return res.status(503).json({ error: 'pretix ist nicht eingerichtet – Storno nicht möglich' });
                if (!readAuthToken(req, ['bartender', 'admin', 'erweitert'])) {
                    return res.status(401).json({ error: 'Gutschein-Buchungen nur an einer angemeldeten Kasse stornieren (bitte neu anmelden)' });
                }
                try {
                    const back = await pretixGiftcards('POST', `${transaction.pretix_giftcard_id}/transact/`, {
                        value: pretixShare.toFixed(2),
                        text: `Storno Saarcade Theke: ${transaction.product_name} (Buchung #${transactionId})`
                    });
                    if (!back.ok) return res.status(502).json({ error: `pretix hat die Rückbuchung abgelehnt (HTTP ${back.status}) – nichts storniert` });
                } catch (e) {
                    return res.status(502).json({ error: 'pretix nicht erreichbar – nichts storniert' });
                }
            }

            // SOFT DELETE: Markiere als storniert
            const { error: cancelError } = await supabase
                .from('transactions')
                .update({
                    cancelled: true,
                    cancelled_at: new Date().toISOString(),
                    cancelled_by: 'barkeeper',
                    cancellation_reason: 'Storniert über Kasse'
                })
                .eq('id', transactionId);
            
            if (cancelError) throw cancelError;

            // BESTANDSKORREKTUR: Produkt zurückbuchen
            if (transaction.product_id && transaction.product_id > 0) {
                try {
                    const { data: product } = await supabase
                        .from('products')
                        .select('stock, name')
                        .eq('id', transaction.product_id)
                        .single();

                    if (product) {
                        const oldStock = product.stock;
                        const newStock = product.stock + transaction.quantity;

                        await supabase
                            .from('products')
                            .update({ stock: newStock })
                            .eq('id', transaction.product_id);

                        await supabase
                            .from('stock_movements')
                            .insert({
                                product_id: transaction.product_id,
                                product_name: product.name,
                                movement_type: 'cancellation',
                                quantity: transaction.quantity,
                                stock_before: oldStock,
                                stock_after: newStock,
                                reason: `Stornierung Transaktion #${transactionId}`,
                                created_by: 'system'
                            });
                    }
                } catch (stockError) {
                    console.warn('Stock correction error:', stockError);
                }
            }

            // SALDO KORRIGIEREN: Nur wenn echtes Geld geflossen ist
            // Bei Verzehrkarten-Einlösungen (voucher_card) NICHT den Saldo ändern!
            if (transaction.payment_method !== 'voucher_card') {
                const { data: user } = await supabase
                    .from('users')
                    .select('balance')
                    .eq('id', transaction.user_id)
                    .single();

                if (user) {
                    // bei pretix nur den bar kassierten Teil zurückrechnen
                    const newBalance = user.balance + transaction.total - pretixShare - cardShare;
                    await supabase
                        .from('users')
                        .update({ balance: newBalance })
                        .eq('id', transaction.user_id);
                }
            }
            
            return res.status(200).json({
                message: 'Transaktion erfolgreich storniert',
                transaction: transaction,
                refunded: transaction.total,
                pretixRefunded: pretixShare,
                cardRefundNeeded: cardShare
            });
        }
        // ============ CLOTHING ORDERS ENDPUNKTE ============
        
        // GET /clothing-orders - Alle Kleidungsbestellungen
        if (path === '/clothing-orders' && method === 'GET') {
            const { data, error } = await supabase
                .from('clothing_orders')
                .select('*')
                .order('created_at', { ascending: false });
            
            if (error) throw error;
            return res.status(200).json(data || []);
        }

        // GET /clothing-orders/{id} - Einzelne Kleidungsbestellung
        // (nicht für /stats und /member/{id}, die weiter unten stehen)
        if (pathParts[0] === 'clothing-orders' && pathParts.length === 2 && pathParts[1] !== 'stats' && method === 'GET') {
            const orderId = parseInt(pathParts[1]);
            
            if (isNaN(orderId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Bestell-ID' });
            }

            const { data, error } = await supabase
                .from('clothing_orders')
                .select('*')
                .eq('id', orderId)
                .single();
            
            if (error) {
                if (error.code === 'PGRST116') {
                    return res.status(404).json({ error: 'Bestellung nicht gefunden' });
                }
                throw error;
            }
            
            return res.status(200).json(data);
        }

        // POST /clothing-orders - Neue Kleidungsbestellung erstellen
        if (path === '/clothing-orders' && method === 'POST') {
            const orderData = req.body;
            
            // Validierung
            if (!orderData.member_id || !orderData.member_name || !orderData.items || 
                orderData.items.length === 0 || !orderData.payment_method) {
                return res.status(400).json({ 
                    error: 'Pflichtfelder fehlen: member_id, member_name, items, payment_method' 
                });
            }

            // Berechne Gesamtsumme
            const total = orderData.items.reduce((sum, item) => sum + item.total, 0);

            const { data, error } = await supabase
                .from('clothing_orders')
                .insert([{
                    member_id: orderData.member_id,
                    member_name: orderData.member_name,
                    items: orderData.items, // JSONB Array
                    payment_method: orderData.payment_method,
                    total: total,
                    status: 'pending', // pending, confirmed, shipped, completed, cancelled
                    notes: orderData.notes || null
                }])
                .select()
                .single();

            if (error) throw error;

            // Positionen anlegen + Bestand abbuchen. Ein Fehler hier darf die Bestellung nicht verhindern.
            try {
                const { error: posError } = await supabase.rpc('clothing_order_create_positions', { p_order_id: data.id });
                if (posError) console.error('Positionen für Bestellung', data.id, 'nicht angelegt:', posError.message);
            } catch (posErr) {
                console.error('Positionen für Bestellung', data.id, 'nicht angelegt:', posErr.message);
            }

            return res.status(201).json(data);
        }

        // PUT /clothing-orders/{id} - Bestellung aktualisieren (Status, Notizen)
        if (pathParts[0] === 'clothing-orders' && pathParts[1] && method === 'PUT') {
            const orderId = parseInt(pathParts[1]);
            const updateData = req.body;
            
            if (isNaN(orderId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Bestell-ID' });
            }
// Nur die Felder updaten, die tatsächlich mitgesendet wurden
            const updateFields = { updated_at: new Date().toISOString() };
            if (updateData.status !== undefined) updateFields.status = updateData.status;
            if (updateData.notes !== undefined) updateFields.notes = updateData.notes;
            if (updateData.payment_method !== undefined) updateFields.payment_method = updateData.payment_method;
            if (updateData.items !== undefined) updateFields.items = updateData.items;
            if (updateData.billed !== undefined) updateFields.billed = updateData.billed;

            // Bestellungen mit Positionen: Bestand wurde schon bei der Bestellung abgebucht,
            // Änderungen werden unten auf die Positionen übertragen.
            const positions = await loadOrderPositions(orderId);
            const hasPositions = Array.isArray(positions) && positions.length > 0;
            const { data: previousOrder } = await supabase
                .from('clothing_orders')
                .select('status')
                .eq('id', orderId)
                .single();

            // Bei Auslieferung: Bestand automatisch reduzieren + Datum setzen
            // (nur noch für alte Bestellungen ohne Positionen)
            if (updateData.status === 'completed') {
                updateFields.delivered_at = new Date().toISOString();
                const { data: currentOrder } = await supabase
                    .from('clothing_orders')
                    .select('items, status')
                    .eq('id', orderId)
                    .single();
                if (!hasPositions && currentOrder && currentOrder.status !== 'completed' && Array.isArray(currentOrder.items)) {
                    const reductions = {};
                    for (const item of currentOrder.items) {
                        if (item.product_id && item.size) {
                            const key = `${item.product_id}__${item.size}`;
                            reductions[key] = (reductions[key] || 0) + (item.quantity || 1);
                        }
                    }
                    for (const key of Object.keys(reductions)) {
                        const [itemId, size] = key.split('__');
                        const { data: stockRow } = await supabase
                            .from('clothing_stock')
                            .select('id, quantity')
                            .eq('clothing_item_id', parseInt(itemId))
                            .eq('size', size)
                            .single();
                        if (stockRow) {
                            const newQty = Math.max(0, stockRow.quantity - reductions[key]);
                            await supabase
                                .from('clothing_stock')
                                .update({ quantity: newQty, updated_at: new Date().toISOString() })
                                .eq('id', stockRow.id);
                        }
                    }
                }
            }

            const { data, error } = await supabase
                .from('clothing_orders')
                .update(updateFields)
                .eq('id', orderId)
                .select()
                .single();

            if (error) throw error;

            // Änderungen der bisherigen Seiten auf die Positionen übertragen
            if (hasPositions) {
                const now = new Date().toISOString();
                const oldStatus = previousOrder ? previousOrder.status : null;

                // Größe/Farbe geändert (Bearbeiten-Fenster): Bestand umbuchen
                if (Array.isArray(updateData.items)) {
                    for (const pos of positions) {
                        const item = updateData.items[pos.item_index];
                        if (!item) continue;
                        await changePositionVariant(pos, item.size, item.color);
                    }
                }

                const st = updateData.status;
                if (st === 'cancelled') {
                    // Stornieren: nicht ausgegebene Stücke zurückbuchen
                    for (const pos of positions.filter(p => POSITION_OPEN_STATUSES.includes(p.status))) {
                        await positionStock(pos.id, false);
                        await supabase.from('clothing_order_positions')
                            .update({ status: 'storniert', updated_at: now })
                            .eq('id', pos.id);
                    }
                } else if (st === 'shipped' || st === 'completed') {
                    // Ausgeliefert: alle offenen Stücke ausgegeben
                    for (const pos of positions.filter(p => POSITION_OPEN_STATUSES.includes(p.status))) {
                        if (!pos.stock_booked) await positionStock(pos.id, true);
                        await supabase.from('clothing_order_positions')
                            .update({ status: 'ausgegeben', delivered_at: now, updated_at: now })
                            .eq('id', pos.id);
                    }
                }

                // Berechnet: "bezahlt" (admin.html), shipped -> completed (admin.html) oder Haken billed
                let billed;
                if (st === 'paid') billed = true;
                if (st === 'completed' && oldStatus === 'shipped') billed = true;
                if (updateData.billed !== undefined) billed = !!updateData.billed;
                if (billed !== undefined) {
                    await supabase.from('clothing_order_positions')
                        .update({ billed, billed_at: billed ? now : null, updated_at: now })
                        .eq('order_id', orderId)
                        .neq('status', 'storniert')
                        .eq('billed', !billed);
                }

                // Zahlungsart geändert
                if (updateData.payment_method !== undefined) {
                    await supabase.from('clothing_order_positions')
                        .update({ payment_method: updateData.payment_method, updated_at: now })
                        .eq('order_id', orderId);
                }
            }

            return res.status(200).json(data);
        }

// DELETE /clothing-orders/{id} - Bestellung löschen
        if (pathParts[0] === 'clothing-orders' && pathParts[1] && method === 'DELETE') {            const orderId = parseInt(pathParts[1]);

            if (isNaN(orderId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Bestell-ID' });
            }

            // Nicht ausgegebene Stücke zurückbuchen (Positionen werden mit der Bestellung gelöscht)
            const positions = await loadOrderPositions(orderId);
            if (positions) {
                for (const pos of positions.filter(p => POSITION_OPEN_STATUSES.includes(p.status) && p.stock_booked)) {
                    await positionStock(pos.id, false);
                }
            }

            const { error } = await supabase
                .from('clothing_orders')
                .delete()
                .eq('id', orderId);
            
            if (error) throw error;
            return res.status(200).json({ message: 'Bestellung erfolgreich gelÃ¶scht' });
        }

        // GET /clothing-orders/member/{memberId} - Bestellungen eines Mitglieds
        if (pathParts[0] === 'clothing-orders' && pathParts[1] === 'member' && pathParts[2] && method === 'GET') {
            const memberId = parseInt(pathParts[2]);
            
            if (isNaN(memberId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Mitglieds-ID' });
            }

            const { data, error } = await supabase
                .from('clothing_orders')
                .select('*')
                .eq('member_id', memberId)
                .order('created_at', { ascending: false });
            
            if (error) throw error;
            return res.status(200).json(data || []);
        }

        // GET /clothing-orders/stats - Statistiken fÃ¼r Kleidungsbestellungen
        if (path === '/clothing-orders/stats' && method === 'GET') {
            try {
                const { data: allOrders } = await supabase
                    .from('clothing_orders')
                    .select('*');

                const stats = {
                    total_orders: allOrders ? allOrders.length : 0,
                    pending_orders: allOrders ? allOrders.filter(o => o.status === 'pending').length : 0,
                    confirmed_orders: allOrders ? allOrders.filter(o => o.status === 'confirmed').length : 0,
                    shipped_orders: allOrders ? allOrders.filter(o => o.status === 'shipped').length : 0,
                    completed_orders: allOrders ? allOrders.filter(o => o.status === 'completed').length : 0,
                    total_revenue: allOrders ? allOrders.reduce((sum, o) => sum + (o.total || 0), 0) : 0,
                    payment_methods: {
                        sepa: allOrders ? allOrders.filter(o => o.payment_method === 'sepa').length : 0,
                        transfer: allOrders ? allOrders.filter(o => o.payment_method === 'transfer').length : 0,
                        paypal: allOrders ? allOrders.filter(o => o.payment_method === 'paypal').length : 0
                    }
                };

                return res.status(200).json(stats);
            } catch (error) {
                console.error('Clothing orders stats error:', error);
                return res.status(500).json({ error: 'Fehler beim Laden der Statistiken' });
            }
        }

// ============ CLOTHING BILLINGS ENDPUNKTE ============

// GET /clothing-billings - Alle Kleidungsabrechnungen
if (path === '/clothing-billings' && method === 'GET') {
    const { data, error } = await supabase
        .from('clothing_billings')
        .select('*')
        .order('created_at', { ascending: false });
    
    if (error) throw error;
    return res.status(200).json(data || []);
}

// GET /clothing-billings/{id} - Einzelne Kleidungsabrechnung
if (pathParts[0] === 'clothing-billings' && pathParts[1] && method === 'GET') {
    const billingId = parseInt(pathParts[1]);
    
    if (isNaN(billingId)) {
        return res.status(400).json({ error: 'UngÃ¼ltige Abrechnungs-ID' });
    }

    const { data, error } = await supabase
        .from('clothing_billings')
        .select('*')
        .eq('id', billingId)
        .single();
    
    if (error) {
        if (error.code === 'PGRST116') {
            return res.status(404).json({ error: 'Abrechnung nicht gefunden' });
        }
        throw error;
    }
    
    return res.status(200).json(data);
}

// POST /clothing-billings - Neue Kleidungsabrechnung erstellen
if (path === '/clothing-billings' && method === 'POST') {
    const billingData = req.body;
    
    if (!billingData.order_ids || billingData.order_ids.length === 0) {
        return res.status(400).json({ error: 'Keine Bestellungen angegeben' });
    }

    // Generiere Abrechnungsnummer
    const now = new Date();
    const billingNumber = `CLO-${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}-${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}`;

    const { data, error } = await supabase
        .from('clothing_billings')
        .insert([{
            billing_number: billingNumber,
            billing_type: billingData.billing_type || 'clothing',
            billing_date: billingData.billing_date,
            order_ids: billingData.order_ids,
            member_ids: billingData.member_ids,
            total_amount: billingData.total_amount,
            order_count: billingData.order_count
        }])
        .select()
        .single();
    
    if (error) throw error;
    return res.status(201).json(data);
}
        
       // ============ CLOTHING ITEMS ENDPUNKTE ============
        
        // GET /clothing-items - Alle KleidungsstÃ¼cke
        if (path === '/clothing-items' && method === 'GET') {
            const { data, error } = await supabase
                .from('clothing_items')
                .select('*')
                .order('sort_order, name');
            
            if (error) throw error;
            return res.status(200).json(data || []);
        }

        // GET /clothing-items/available - Nur verfÃ¼gbare KleidungsstÃ¼cke
        if (path === '/clothing-items/available' && method === 'GET') {
            const { data, error } = await supabase
                .from('clothing_items')
                .select('*')
                .eq('available', true)
                .order('sort_order, name');
            
            if (error) throw error;
            return res.status(200).json(data || []);
        }

        // GET /clothing-items/{id} - Einzelnes KleidungsstÃ¼ck
        if (pathParts[0] === 'clothing-items' && pathParts[1] && method === 'GET') {
            const itemId = parseInt(pathParts[1]);
            
            if (isNaN(itemId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Item-ID' });
            }

            const { data, error } = await supabase
                .from('clothing_items')
                .select('*')
                .eq('id', itemId)
                .single();
            
            if (error) {
                if (error.code === 'PGRST116') {
                    return res.status(404).json({ error: 'KleidungsstÃ¼ck nicht gefunden' });
                }
                throw error;
            }
            
            return res.status(200).json(data);
        }

        // POST /clothing-items - Neues KleidungsstÃ¼ck erstellen
        if (path === '/clothing-items' && method === 'POST') {
            const itemData = req.body;
            
            if (!itemData.name || itemData.price === undefined || itemData.price === null) {
                return res.status(400).json({ 
                    error: 'Pflichtfelder fehlen: name, price' 
                });
            }

            const { data, error } = await supabase
                .from('clothing_items')
                .insert([{
                    name: itemData.name,
                    emoji: itemData.emoji || 'ðŸ‘•',
                    price: itemData.price,
                    sizes: itemData.sizes || ['S', 'M', 'L', 'XL'],
                    colors: itemData.colors || ['Schwarz', 'WeiÃŸ'],
                    available: itemData.available !== false,
                    image_url: itemData.image_url || null,
                    image_file_path: itemData.image_file_path || null,
                    pdf_url: itemData.pdf_url || null,
                    sort_order: itemData.sort_order || 0,
                    stock_by_color: !!itemData.stock_by_color
                }])
                .select()
                .single();
            
            if (error) throw error;
            return res.status(201).json(data);
        }

        // PUT /clothing-items/{id} - KleidungsstÃ¼ck bearbeiten
        if (pathParts[0] === 'clothing-items' && pathParts[1] && method === 'PUT') {
            const itemId = parseInt(pathParts[1]);
            const itemData = req.body;
            
            if (isNaN(itemId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Item-ID' });
            }

            const updateData = {};
            if (itemData.name !== undefined) updateData.name = itemData.name;
            if (itemData.emoji !== undefined) updateData.emoji = itemData.emoji;
            if (itemData.price !== undefined) updateData.price = itemData.price;
            if (itemData.sizes !== undefined) updateData.sizes = itemData.sizes;
            if (itemData.colors !== undefined) updateData.colors = itemData.colors;
            if (itemData.available !== undefined) updateData.available = itemData.available;
            if (itemData.image_url !== undefined) updateData.image_url = itemData.image_url;
            if (itemData.image_file_path !== undefined) updateData.image_file_path = itemData.image_file_path;
            if (itemData.pdf_url !== undefined) updateData.pdf_url = itemData.pdf_url;
            if (itemData.sort_order !== undefined) updateData.sort_order = itemData.sort_order;
            if (itemData.stock_by_color !== undefined) updateData.stock_by_color = !!itemData.stock_by_color;

            const { data, error } = await supabase
                .from('clothing_items')
                .update(updateData)
                .eq('id', itemId)
                .select()
                .single();
            
            if (error) throw error;
            return res.status(200).json(data);
        }

        // DELETE /clothing-items/{id} - KleidungsstÃ¼ck lÃ¶schen
        if (pathParts[0] === 'clothing-items' && pathParts[1] && method === 'DELETE') {
            const itemId = parseInt(pathParts[1]);
            
            if (isNaN(itemId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Item-ID' });
            }

            // Optional: Erst Bild lÃ¶schen wenn vorhanden
            const { data: item } = await supabase
                .from('clothing_items')
                .select('image_file_path')
                .eq('id', itemId)
                .single();

            if (item && item.image_file_path) {
                await supabase.storage
                    .from('product-images')
                    .remove([item.image_file_path]);
            }

            const { error } = await supabase
                .from('clothing_items')
                .delete()
                .eq('id', itemId);
            
            if (error) throw error;
            return res.status(200).json({ message: 'KleidungsstÃ¼ck erfolgreich gelÃ¶scht' });
        }
        
        // ============ STOCK MOVEMENTS ENDPUNKTE ============
        
        // GET /stock-movements - Alle Bestandsbewegungen
        if (path === '/stock-movements' && method === 'GET') {
            const { data, error } = await supabase
                .from('stock_movements')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(200);
            
            if (error) throw error;
            return res.status(200).json(data || []);
        }

        // GET /stock-movements/product/{productId} - Bestandsbewegungen eines Produkts
        if (pathParts[0] === 'stock-movements' && pathParts[1] === 'product' && pathParts[2] && method === 'GET') {
            const productId = parseInt(pathParts[2]);
            
            if (isNaN(productId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Produkt-ID' });
            }

            const { data, error } = await supabase
                .from('stock_movements')
                .select('*')
                .eq('product_id', productId)
                .order('created_at', { ascending: false });
            
            if (error) throw error;
            return res.status(200).json(data || []);
        }

        // POST /stock-movements - Neue Bestandsbewegung erstellen
        if (path === '/stock-movements' && method === 'POST') {
            const movementData = req.body;
            
            // Validierung
            if (!movementData.product_id || !movementData.movement_type || !movementData.quantity) {
                return res.status(400).json({ error: 'Pflichtfelder fehlen: product_id, movement_type, quantity' });
            }

            // Produkt laden
            const { data: product, error: productError } = await supabase
                .from('products')
                .select('*')
                .eq('id', movementData.product_id)
                .single();
            
            if (productError) {
                if (productError.code === 'PGRST116') {
                    return res.status(404).json({ error: 'Produkt nicht gefunden' });
                }
                throw productError;
            }

            const oldStock = product.stock;
            let newStock;
            let quantity = parseInt(movementData.quantity);

            // Berechne neuen Bestand basierend auf Bewegungstyp
            if (movementData.movement_type === 'purchase' || movementData.movement_type === 'initial') {
                // Beschaffung oder Startbestand - immer positiv
                quantity = Math.abs(quantity);
                newStock = oldStock + quantity;
            } else if (movementData.movement_type === 'correction') {
                // Korrektur - kann positiv oder negativ sein
                newStock = oldStock + quantity;
                if (newStock < 0) {
                    return res.status(400).json({ error: 'Bestand kann nicht negativ werden' });
                }
            } else {
                return res.status(400).json({ error: 'UngÃ¼ltiger Bewegungstyp' });
            }

            // Bestand im Produkt aktualisieren
            const { error: updateError } = await supabase
                .from('products')
                .update({ stock: newStock })
                .eq('id', movementData.product_id);
            
            if (updateError) throw updateError;

            // Bestandsbewegung aufzeichnen
            const { data: movement, error: movementError } = await supabase
                .from('stock_movements')
                .insert({
                    product_id: movementData.product_id,
                    product_name: product.name,
                    movement_type: movementData.movement_type,
                    quantity: quantity,
                    stock_before: oldStock,
                    stock_after: newStock,
                    reason: movementData.reason || null,
                    reference: movementData.reference || null,
                    cost_per_unit: movementData.cost_per_unit || null,
                    total_cost: movementData.total_cost || null,
                    created_by: movementData.created_by || 'admin'
                })
                .select()
                .single();
            
            if (movementError) throw movementError;

            return res.status(201).json({
                movement: movement,
                newStock: newStock
            });
        }

        // DELETE /stock-movements/{id} - Bestandsbewegung lÃ¶schen
        if (pathParts[0] === 'stock-movements' && pathParts[1] && method === 'DELETE') {
            const movementId = parseInt(pathParts[1]);
            
            if (isNaN(movementId)) {
                return res.status(400).json({ error: 'UngÃ¼ltige Bewegungs-ID' });
            }

            // Bewegung laden
            const { data: movement, error: fetchError } = await supabase
                .from('stock_movements')
                .select('*')
                .eq('id', movementId)
                .single();
            
            if (fetchError) {
                if (fetchError.code === 'PGRST116') {
                    return res.status(404).json({ error: 'Bestandsbewegung nicht gefunden' });
                }
                throw fetchError;
            }

            // VerkÃ¤ufe kÃ¶nnen nicht gelÃ¶scht werden (nur Ã¼ber Transaktion)
            if (movement.movement_type === 'sale') {
                return res.status(400).json({ error: 'Verkaufsbewegungen kÃ¶nnen nicht direkt gelÃ¶scht werden' });
            }

            // LÃ¶sche die Bewegung
            const { error: deleteError } = await supabase
                .from('stock_movements')
                .delete()
                .eq('id', movementId);
            
            if (deleteError) throw deleteError;

            // Bestand zurÃ¼ckrechnen
            const { data: product } = await supabase
                .from('products')
                .select('stock')
                .eq('id', movement.product_id)
                .single();
            
            if (product) {
                const newStock = product.stock - movement.quantity;
                await supabase
                    .from('products')
                    .update({ stock: newStock >= 0 ? newStock : 0 })
                    .eq('id', movement.product_id);
            }

            return res.status(200).json({ 
                message: 'Bestandsbewegung erfolgreich gelÃ¶scht',
                movement: movement
            });
        }
        
        // ============ SETTINGS ENDPUNKTE ============
        
        // GET /settings - Alle Einstellungen
        if (path === '/settings' && method === 'GET') {
            const { data, error } = await supabase
                .from('settings')
                .select('*');
            
            if (error) throw error;
            
            // In einfaches Key-Value Format umwandeln
            const settings = {};
            if (data) {
                data.forEach(setting => {
                    settings[setting.key] = setting.value;
                });
            }
            
            return res.status(200).json(settings);
        }

        // PUT /settings - Einstellungen speichern
        if (path === '/settings' && method === 'PUT') {
            const settingsData = req.body;
            
            try {
                // Zwei Formate werden geschickt:
                //  - Einzelwert aus der Kasse: { key: 'cash_helper_enabled', value: 'true' }
                //  - Alle Werte aus dem Admin:  { checkout_barcode: '...', creditor_iban: '...', ... }
                // Früher wurden dabei ALLE Einstellungen gelöscht und nur die geschickten neu angelegt.
                // Jetzt werden nur die geschickten Werte aktualisiert bzw. ergänzt, nichts wird gelöscht.
                const isSingle = Object.keys(settingsData).length === 2 &&
                    typeof settingsData.key === 'string' && 'value' in settingsData;
                const entries = isSingle
                    ? [[settingsData.key, settingsData.value]]
                    : Object.entries(settingsData);

                const { data: existing, error: loadError } = await supabase
                    .from('settings')
                    .select('id, key');
                if (loadError) throw loadError;

                for (const [key, rawValue] of entries) {
                    const value = typeof rawValue === 'object' ? JSON.stringify(rawValue) : String(rawValue);
                    const row = (existing || []).find(s => s.key === key);

                    const { error } = row
                        ? await supabase.from('settings').update({ value }).eq('id', row.id)
                        : await supabase.from('settings').insert([{ key, value }]);
                    if (error) throw error;
                }

                return res.status(200).json({ message: 'Einstellungen gespeichert' });
            } catch (error) {
                console.error('Settings error:', error);
                return res.status(500).json({ error: 'Fehler beim Speichern der Einstellungen' });
            }
        }

        // ============ BILLINGS ENDPUNKTE ============

// GET /billings - Alle Abrechnungen
if (path === '/billings' && method === 'GET') {
    const { data, error } = await supabase
        .from('billings')
        .select('*')
        .order('created_at', { ascending: false });
    
    if (error) throw error;
    return res.status(200).json(data || []);
}

// POST /billings - Neue Abrechnung erstellen
if (path === '/billings' && method === 'POST') {
    const billingData = req.body;
    
    const { data, error } = await supabase
        .from('billings')
        .insert([billingData])
        .select()
        .single();
    
    if (error) throw error;
    return res.status(201).json(data);
}

// GET /billings/{id}/transactions - Transaktionen einer Abrechnung
if (pathParts[0] === 'billings' && pathParts[1] && pathParts[2] === 'transactions' && method === 'GET') {
    const billingId = parseInt(pathParts[1]);
    
    const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .eq('billing_id', billingId)
        .order('created_at', { ascending: false });
    
    if (error) throw error;
    return res.status(200).json(data || []);
}

// POST /transactions/mark-billed - Transaktionen als abgerechnet markieren
if (path === '/transactions/mark-billed' && method === 'POST') {
    const { billing_id, user_ids } = req.body;
    
    const { data, error } = await supabase
        .from('transactions')
        .update({ 
            billing_id: billing_id,
            is_billed: true 
        })
        .in('user_id', user_ids)
        .is('billing_id', null);  // Nur Transaktionen ohne billing_id markieren
    
    if (error) throw error;
    return res.status(200).json({ message: 'Transaktionen markiert' });
}

        // ============ BARKASSEN-ABRECHNUNG ENDPUNKTE ============

// GET /cash-closings - Alle Barkassen-Abrechnungen
if (path === '/cash-closings' && method === 'GET') {
    const { data, error } = await supabase
        .from('cash_closings')
        .select('*')
        .order('created_at', { ascending: false });

    if (error) throw error;
    return res.status(200).json(data || []);
}

// GET /cash-closings/state?bartender_user_id=X&date=YYYY-MM-DD
// Für die Kasse (Raspberry Pi): nur die letzte Abrechnung des Accounts und die Abrechnungen des Tages.
// Muss vor /cash-closings/{id} stehen.
if (pathParts[0] === 'cash-closings' && pathParts[1] === 'state' && method === 'GET') {
    const url = new URL(req.url, `https://${req.headers.host}`);
    const bartenderId = parseInt(url.searchParams.get('bartender_user_id'));
    const date = url.searchParams.get('date');

    if (isNaN(bartenderId) || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
        return res.status(400).json({ error: 'bartender_user_id und date (YYYY-MM-DD) erforderlich' });
    }

    const { data: latestRows, error: latestError } = await supabase
        .from('cash_closings')
        .select('*')
        .eq('bartender_user_id', bartenderId)
        .order('created_at', { ascending: false })
        .limit(1);
    if (latestError) throw latestError;

    const { data: today, error: todayError } = await supabase
        .from('cash_closings')
        .select('*')
        .eq('bartender_user_id', bartenderId)
        .eq('closing_date', date)
        .order('created_at', { ascending: true });
    if (todayError) throw todayError;

    // Übernahmen der Kasse von heute (sql/cash_signatures.sql). Fehlt die Tabelle noch, geht es ohne.
    let openings = [];
    const { data: openingRows, error: openingError } = await supabase
        .from('cash_openings')
        .select('*')
        .eq('bartender_user_id', bartenderId)
        .eq('opening_date', date)
        .order('created_at', { ascending: true });
    if (openingError) {
        console.warn('cash_openings nicht lesbar:', openingError.message);
    } else {
        openings = openingRows || [];
    }

    return res.status(200).json({
        latest: (latestRows && latestRows[0]) || null,
        today: today || [],
        openings
    });
}

// GET /cash-closings/{id} - Einzelne Barkassen-Abrechnung
if (pathParts[0] === 'cash-closings' && pathParts[1] && method === 'GET') {
    const closingId = parseInt(pathParts[1]);

    if (isNaN(closingId)) {
        return res.status(400).json({ error: 'Ungültige ID' });
    }

    const { data, error } = await supabase
        .from('cash_closings')
        .select('*')
        .eq('id', closingId)
        .single();

    if (error) throw error;
    return res.status(200).json(data);
}

// POST /cash-closings - Neue Barkassen-Abrechnung speichern
if (path === '/cash-closings' && method === 'POST') {
    const c = req.body;

    if (!c.event_name || !c.closing_name) {
        return res.status(400).json({ error: 'Veranstaltung und Name der Abrechnung erforderlich' });
    }

    const { data, error } = await supabase
        .from('cash_closings')
        .insert([{
            event_name: c.event_name,
            closing_date: c.closing_date,
            bartender_user_id: c.bartender_user_id || null,
            bartender_name: c.bartender_name || null,
            handover_name: c.handover_name || null,
            closing_name: c.closing_name,
            change_counts: c.change_counts || {},
            change_total: c.change_total || 0,
            cash_counts: c.cash_counts || {},
            cash_total: c.cash_total || 0,
            revenue_counted: c.revenue_counted || 0,
            revenue_system: c.revenue_system || 0,
            difference: c.difference || 0,
            system_breakdown: c.system_breakdown || {},
            // Schichtwechsel / Tagesabschluss (sql/cash_closings_schichten.sql)
            closing_type: c.closing_type === 'shift' ? 'shift' : 'final',
            opening_total: c.opening_total ?? null,
            opening_source_id: c.opening_source_id || null,
            withdrawal: c.withdrawal || 0,
            handover_total: c.handover_total ?? null,
            balance_at_closing: c.balance_at_closing ?? null,
            period_start: c.period_start || null,
            // Übernahme + Unterschriften (sql/cash_signatures.sql); nur mitschicken, wenn vorhanden
            ...(c.opening_id ? { opening_id: c.opening_id } : {}),
            ...(c.closing_signature_id ? { closing_signature_id: c.closing_signature_id } : {}),
            ...(c.handover_signature_id ? { handover_signature_id: c.handover_signature_id } : {})
        }])
        .select()
        .single();

    if (error) throw error;
    return res.status(201).json(data);
}

// POST /cash-signatures - Unterschrift vom Touchscreen speichern
if (path === '/cash-signatures' && method === 'POST') {
    const s = req.body || {};
    const image = String(s.image || '');
    const signerName = String(s.signer_name || '').trim();
    const purpose = ['opening', 'closing', 'handover'].includes(s.purpose) ? s.purpose : null;

    if (!signerName || !purpose) {
        return res.status(400).json({ error: 'Name und Zweck der Unterschrift erforderlich' });
    }
    if (!image.startsWith('data:image/png;base64,') || image.length > 300000) {
        return res.status(400).json({ error: 'Ungültige Unterschrift' });
    }

    const { data, error } = await supabase
        .from('cash_signatures')
        .insert([{ purpose, signer_name: signerName, image }])
        .select('id, created_at, purpose, signer_name')
        .single();

    if (error) throw error;
    return res.status(201).json(data);
}

// GET /cash-signatures/{id} - Unterschrift (mit Bild) für den Beleg
if (pathParts[0] === 'cash-signatures' && pathParts[1] && method === 'GET') {
    const signatureId = parseInt(pathParts[1]);
    if (isNaN(signatureId)) {
        return res.status(400).json({ error: 'Ungültige ID' });
    }
    const { data, error } = await supabase
        .from('cash_signatures')
        .select('*')
        .eq('id', signatureId)
        .single();

    if (error) throw error;
    return res.status(200).json(data);
}

// POST /cash-openings - Übernahme der Kasse (Anfangsbestand + Unterschrift)
if (path === '/cash-openings' && method === 'POST') {
    const o = req.body || {};
    const openedBy = String(o.opened_by_name || '').trim();
    const total = parseFloat(o.opening_total);

    if (!openedBy || isNaN(total) || total < 0) {
        return res.status(400).json({ error: 'Name und Anfangsbestand erforderlich' });
    }

    const { data, error } = await supabase
        .from('cash_openings')
        .insert([{
            opening_date: o.opening_date,
            bartender_user_id: o.bartender_user_id || null,
            bartender_name: o.bartender_name || null,
            event_name: o.event_name || null,
            opening_total: Math.round(total * 100) / 100,
            opened_by_name: openedBy,
            signature_id: o.signature_id || null
        }])
        .select()
        .single();

    if (error) throw error;
    return res.status(201).json(data);
}

// GET /cash-openings/{id} - Übernahme für den Beleg
if (pathParts[0] === 'cash-openings' && pathParts[1] && method === 'GET') {
    const openingId = parseInt(pathParts[1]);
    if (isNaN(openingId)) {
        return res.status(400).json({ error: 'Ungültige ID' });
    }
    const { data, error } = await supabase
        .from('cash_openings')
        .select('*')
        .eq('id', openingId)
        .single();

    if (error) throw error;
    return res.status(200).json(data);
}

// DELETE /cash-openings/{id} - versehentliche Übernahme zurücknehmen (29.11.2026)
// Nur solange noch keine Abrechnung darauf verweist. Braucht sql/cash_openings_delete.sql.
if (pathParts[0] === 'cash-openings' && pathParts[1] && method === 'DELETE') {
    const openingId = parseInt(pathParts[1]);
    if (isNaN(openingId)) {
        return res.status(400).json({ error: 'Ungültige ID' });
    }
    const { data: used, error: usedError } = await supabase
        .from('cash_closings')
        .select('id')
        .eq('opening_id', openingId)
        .limit(1);
    if (usedError) throw usedError;
    if (used && used.length) {
        return res.status(409).json({ error: `Übernahme gehört schon zur Abrechnung BK-${used[0].id} und kann nicht mehr zurückgenommen werden` });
    }
    // Nach der ersten Buchung auf dem Barkeeper-Konto ist die Übernahme „in Gebrauch“ (13.12.2026)
    const { data: opening, error: openingError } = await supabase
        .from('cash_openings')
        .select('id, created_at, bartender_user_id')
        .eq('id', openingId)
        .single();
    if (openingError) throw openingError;
    if (opening && opening.bartender_user_id) {
        const { data: sales, error: salesError } = await supabase
            .from('transactions')
            .select('id')
            .eq('user_id', opening.bartender_user_id)
            .gt('created_at', opening.created_at)
            .limit(1);
        if (salesError) throw salesError;
        if (sales && sales.length) {
            return res.status(409).json({ error: 'Seit der Übernahme wurde schon gebucht – Übernahme kann nicht mehr zurückgenommen werden' });
        }
    }
    const { data, error } = await supabase
        .from('cash_openings')
        .delete()
        .eq('id', openingId)
        .select('id');
    if (error) throw error;
    if (!data || !data.length) {
        // Ohne Lösch-Berechtigung (RLS) meldet Supabase keinen Fehler, löscht aber nichts
        return res.status(403).json({ error: 'Übernahme konnte nicht gelöscht werden (Berechtigung fehlt? sql/cash_openings_delete.sql ausführen)' });
    }
    return res.status(200).json({ deleted: openingId });
}

        // ============ SEPA ENDPUNKTE ============
        
        // GET /sepa-users - SEPA-fÃ¤hige Benutzer
        if (path === '/sepa-users' && method === 'GET') {
            const { data, error } = await supabase
                .from('users')
                .select('*')
                .eq('sepa_active', true)
                .lt('balance', 0)
                .not('iban', 'is', null)
                .order('first_name');
            
            if (error) throw error;
            
            const sepaUsers = (data || []).map(user => ({
                ...user,
                debit_amount: Math.abs(user.balance)
            }));
            
            return res.status(200).json(sepaUsers);
        }

// GET /users/id/{id} - Benutzer per ID
if (pathParts[0] === 'users' && pathParts[1] === 'id' && pathParts[2] && method === 'GET') {
    const userId = parseInt(pathParts[2]);
    
    if (isNaN(userId)) {
        return res.status(400).json({ error: 'UngÃ¼ltige Benutzer-ID' });
    }
    
    const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', userId)
        .single();
    
    if (error) {
        if (error.code === 'PGRST116') {
            return res.status(404).json({ error: 'Benutzer nicht gefunden' });
        }
        throw error;
    }
    
    return res.status(200).json(data);
}

// GET /users/{barcode} - Benutzer per Barcode
if (pathParts[0] === 'users' && pathParts[1] && method === 'GET') {
    const barcode = pathParts[1].toUpperCase();
    
    const { data, error } = await supabase
        .from('users')
        .select('*')
        .contains('barcodes', [barcode])
        .single();
    
    if (error) {
        if (error.code === 'PGRST116') {
            return res.status(404).json({ error: 'Benutzer nicht gefunden' });
        }
        throw error;
    }
    
    return res.status(200).json(data);
}
        
        // ============ TEST ENDPUNKTE ============
        
        // Debug-Test ohne Supabase
        if (path === '/test' && method === 'GET') {
            return res.status(200).json({
                message: 'API funktioniert',
                path: path,
                method: method,
                env_url_exists: !!supabaseUrl,
                env_key_exists: !!supabaseKey,
                timestamp: new Date().toISOString()
            });
        }

        // Supabase-Verbindungstest
        if (path === '/supabase-test' && method === 'GET') {
            try {
                const { data, error, count } = await supabase
                    .from('users')
                    .select('*', { count: 'exact' })
                    .limit(1);
                
                return res.status(200).json({
                    supabase_connection: error ? 'failed' : 'success',
                    error_message: error ? error.message : null,
                    data_length: data ? data.length : 0,
                    count: count,
                    first_user: data && data[0] ? data[0].first_name : null
                });
            } catch (e) {
                return res.status(500).json({
                    supabase_connection: 'exception',
                    error: e.message
                });
            }
        }

// ============ CLOTHING STOCK ENDPUNKTE ============

        // GET /clothing-stock - Alle Bestände mit Artikelname
        if (path === '/clothing-stock' && method === 'GET') {
            const { data, error } = await supabase
                .from('clothing_stock')
                .select('*, clothing_items(name, emoji)')
 .order('clothing_item_id').order('size').order('color');
            if (error) throw error;
            return res.status(200).json(data || []);
        }

        // POST /clothing-stock/book - Zugang buchen (Upsert), optional mit Farbe
        // (Farbe zählt nur bei Artikeln mit "Bestand nach Farbe")
        if (path === '/clothing-stock/book' && method === 'POST') {
            const { clothing_item_id, color, quantity } = req.body;
            const size = req.body.size || ''; // leer = Artikel ohne Größen (z. B. Cap)
            if (!clothing_item_id || quantity === undefined) {
                return res.status(400).json({ error: 'clothing_item_id und quantity erforderlich' });
            }
            const qty = parseInt(quantity);
            if (isNaN(qty) || qty <= 0) return res.status(400).json({ error: 'Ungültige Menge' });
            const { data: stockColor, error: colorError } = await supabase
                .rpc('clothing_stock_color', { p_item_id: clothing_item_id, p_color: color || '' });
            if (colorError) throw colorError;
            const { error: bookError } = await supabase.rpc('clothing_stock_adjust', {
                p_item_id: clothing_item_id, p_size: size, p_color: stockColor || '', p_delta: qty
            });
            if (bookError) throw bookError;
            const { data: result, error } = await supabase
                .from('clothing_stock')
                .select('*, clothing_items(name, emoji)')
                .eq('clothing_item_id', clothing_item_id)
                .eq('size', size)
                .eq('color', stockColor || '')
                .order('id')
                .limit(1)
                .single();
            if (error) throw error;
            return res.status(200).json(result);
        }

        // GET /clothing-demand - Bestellbedarf: was fehlt, damit alle offenen Stücke ausgegeben werden können
        // (Bestand ist schon um die offenen Stücke gemindert, negativer Bestand = Bedarf)
        if (path === '/clothing-demand' && method === 'GET') {
            const stock = await fetchAllRows(() => supabase
                .from('clothing_stock')
                .select('*, clothing_items(name, emoji)')
                .order('id'));
            const openPositions = await fetchAllRows(() => supabase
                .from('clothing_order_positions')
                .select('clothing_item_id, stock_size, stock_color, status')
                .in('status', POSITION_OPEN_STATUSES)
                .eq('stock_booked', true)
                .order('id'));

            const rows = {};
            const keyOf = (itemId, size, color) => `${itemId}__${size || ''}__${color || ''}`;
            for (const s of stock) {
                const key = keyOf(s.clothing_item_id, s.size, s.color);
                rows[key] = {
                    clothing_item_id: s.clothing_item_id,
                    name: s.clothing_items ? s.clothing_items.name : null,
                    emoji: s.clothing_items ? s.clothing_items.emoji : null,
                    size: s.size || '',
                    color: s.color || '',
                    stock: (rows[key] ? rows[key].stock : 0) + (s.quantity || 0),
                    open: 0,
                    not_packed: 0
                };
            }
            for (const p of openPositions) {
                const key = keyOf(p.clothing_item_id, p.stock_size, p.stock_color);
                if (!rows[key]) continue; // Bestandszeile entsteht beim Abbuchen, fehlt also nie
                rows[key].open += 1;
                if (p.status !== 'abholbereit') rows[key].not_packed += 1;
            }
            const result = Object.values(rows)
                .map(r => ({ ...r, missing: Math.max(0, -r.stock) }))
                .filter(r => r.open > 0 || r.stock < 0)
                .sort((a, b) => (a.name || '').localeCompare(b.name || '') || a.size.localeCompare(b.size) || a.color.localeCompare(b.color));
            return res.status(200).json(result);
        }

        // ============ CLOTHING POSITIONS (Status je Artikel) ============

        // GET /clothing-positions - Positionen, Filter: ?status=a,b &open=1 &unbilled=1 &member_id= &order_id=
        if (path === '/clothing-positions' && method === 'GET') {
            const query = new URLSearchParams(url.split('?')[1] || '');
            const data = await fetchAllRows(() => {
                let q = supabase.from('clothing_order_positions').select('*');
                if (query.get('status')) q = q.in('status', query.get('status').split(','));
                if (query.get('open') === '1') q = q.in('status', POSITION_OPEN_STATUSES);
                if (query.get('unbilled') === '1') q = q.eq('billed', false).neq('status', 'storniert');
                if (query.get('member_id')) q = q.eq('member_id', parseInt(query.get('member_id')));
                if (query.get('order_id')) q = q.eq('order_id', parseInt(query.get('order_id')));
                return q.order('member_name').order('order_id').order('id');
            });
            return res.status(200).json(data);
        }

        // POST /clothing-positions/update - mehrere Positionen auf einmal ändern
        // Body: { ids: [..], status?, notes?, billed?, billing_id? }
        if (path === '/clothing-positions/update' && method === 'POST') {
            const { ids, ...changes } = req.body || {};
            if (!Array.isArray(ids) || ids.length === 0) {
                return res.status(400).json({ error: 'ids erforderlich' });
            }
            delete changes.size;   // Größe/Farbe nur einzeln ändern
            delete changes.color;
            const updated = [];
            const orderIds = new Set();
            try {
                for (const id of ids) {
                    const pos = await updatePosition(parseInt(id), changes);
                    updated.push(pos);
                    orderIds.add(pos.order_id);
                }
            } catch (e) {
                for (const oid of orderIds) await syncOrderFromPositions(oid);
                if (e.statusCode) return res.status(e.statusCode).json({ error: e.message, updated });
                throw e;
            }
            for (const oid of orderIds) await syncOrderFromPositions(oid);
            return res.status(200).json(updated);
        }

        // PUT /clothing-positions/{id} - eine Position ändern
        // Body: { status?, size?, color?, notes?, billed?, billing_id? }
        if (pathParts[0] === 'clothing-positions' && pathParts.length === 2 && method === 'PUT') {
            const positionId = parseInt(pathParts[1]);
            if (isNaN(positionId)) return res.status(400).json({ error: 'Ungültige ID' });
            try {
                const pos = await updatePosition(positionId, req.body || {});
                await syncOrderFromPositions(pos.order_id);
                return res.status(200).json(pos);
            } catch (e) {
                if (e.statusCode) return res.status(e.statusCode).json({ error: e.message });
                throw e;
            }
        }

        // PUT /clothing-stock/{id} - Bestand direkt setzen
        if (pathParts[0] === 'clothing-stock' && pathParts[1] && pathParts[1] !== 'book' && method === 'PUT') {
            const stockId = parseInt(pathParts[1]);
            if (isNaN(stockId)) return res.status(400).json({ error: 'Ungültige ID' });
            const { quantity } = req.body;
            if (quantity === undefined) return res.status(400).json({ error: 'quantity erforderlich' });
            const { data, error } = await supabase
                .from('clothing_stock')
                .update({ quantity: parseInt(quantity), updated_at: new Date().toISOString() })
                .eq('id', stockId)
                .select('*, clothing_items(name, emoji)')
                .single();
            if (error) throw error;
            return res.status(200).json(data);
        }
    
        // ============ FREE SHIRTS ============
        // GET /free-shirts - Alle Einträge
        if (path === '/free-shirts' && method === 'GET') {
            const { data, error } = await supabase
                .from('free_shirts')
                .select('*')
                .order('created_at', { ascending: false });
            if (error) throw error;
            return res.status(200).json(data || []);
        }

        // POST /free-shirts - Neuer Eintrag
        if (path === '/free-shirts' && method === 'POST') {
            const { first_name, last_name, size, color, notes, clothing_item_id } = req.body;
            if (!first_name || !last_name) {
                return res.status(400).json({ error: 'Vorname und Nachname erforderlich' });
            }
            const newShirt = { first_name, last_name, size: size || null, color: color || null, notes: notes || null };
            if (clothing_item_id) newShirt.clothing_item_id = clothing_item_id;
            const { data, error } = await supabase
                .from('free_shirts')
                .insert([newShirt])
                .select()
                .single();
            if (error) throw error;
            return res.status(201).json(data);
        }

        // PUT /free-shirts/{id} - Eintrag aktualisieren (z.B. ausgeliefert)
        if (pathParts[0] === 'free-shirts' && pathParts[1] && method === 'PUT') {
            const shirtId = parseInt(pathParts[1]);
            if (isNaN(shirtId)) return res.status(400).json({ error: 'Ungültige ID' });
            const updateData = req.body;
            const fields = { updated_at: new Date().toISOString() };
            if (updateData.delivered !== undefined)    fields.delivered    = updateData.delivered;
            if (updateData.delivered_at !== undefined) fields.delivered_at = updateData.delivered_at;
            if (updateData.notes !== undefined)        fields.notes        = updateData.notes;
            // Artikel/Größe/Farbe (werden bei "ausgeliefert" für die Bestandsabbuchung gebraucht)
            if (updateData.clothing_item_id !== undefined) fields.clothing_item_id = updateData.clothing_item_id || null;
            if (updateData.size !== undefined)         fields.size         = updateData.size || null;
            if (updateData.color !== undefined)        fields.color        = updateData.color || null;
            const { data, error } = await supabase
                .from('free_shirts')
                .update(fields)
                .eq('id', shirtId)
                .select()
                .single();
            if (error) throw error;

            // Ausgeliefert: Bestand abbuchen (nur mit Artikel); zurückgenommen: zurückbuchen
            if (updateData.delivered !== undefined) {
                const { error: stockError } = await supabase
                    .rpc('clothing_free_shirt_stock', { p_shirt_id: shirtId, p_book: !!updateData.delivered });
                if (stockError) {
                    console.error('Bestandsbuchung Freimitglieder-Shirt fehlgeschlagen:', stockError.message);
                } else {
                    const { data: fresh } = await supabase.from('free_shirts').select('*').eq('id', shirtId).single();
                    if (fresh) return res.status(200).json(fresh);
                }
            }
            return res.status(200).json(data);
        }

        // DELETE /free-shirts/{id} - Eintrag löschen
        if (pathParts[0] === 'free-shirts' && pathParts[1] && method === 'DELETE') {
            const shirtId = parseInt(pathParts[1]);
            if (isNaN(shirtId)) return res.status(400).json({ error: 'Ungültige ID' });
            const { error } = await supabase
                .from('free_shirts')
                .delete()
                .eq('id', shirtId);
            if (error) throw error;
            return res.status(200).json({ message: 'Eintrag gelöscht' });
        }

        // ============ 404 - ENDPUNKT NICHT GEFUNDEN ============
        return res.status(404).json({ 
            error: 'Endpunkt nicht gefunden',
            path: path,
            method: method
        });

    } catch (error) {
        console.error('API Error:', error);
        return res.status(500).json({ 
            error: 'Interner Serverfehler',
            message: error.message,
            timestamp: new Date().toISOString()
        });
    }
};
