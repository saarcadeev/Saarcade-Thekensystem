// ====================================================================
// SAARCADE - Druckbeleg für die Barkassen-Abrechnung
// Wird von kasse.html und admin.html gemeinsam genutzt.
// ====================================================================

(function () {
    const CASH_VALUES = [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
    const CHANGE_VALUES = [20, 10, 5, 2, 1, 0.5];

    function euro(amount) {
        return (parseFloat(amount) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    }

    function signed(amount) {
        const value = parseFloat(amount) || 0;
        return (value > 0 ? '+' : '') + euro(value);
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML;
    }

    function denomination(value) {
        return value >= 1 ? `${value} €` : `${Math.round(value * 100)} ct`;
    }

    function formatDate(dateString) {
        // closing_date ist ein reines Datum (YYYY-MM-DD) ohne Zeitzone
        const [y, m, d] = String(dateString).split('-');
        return `${d}.${m}.${y}`;
    }

    function countRows(values, counts) {
        return values.map(value => {
            const count = (counts || {})[String(value)] || 0;
            return `
                <tr>
                    <td>${denomination(value)}</td>
                    <td class="num">${count || ''}</td>
                    <td class="num">${count ? euro(Math.round(value * 100) * count / 100) : ''}</td>
                </tr>`;
        }).join('');
    }

    // Wechselgeld-Tabelle: die üblichen Werte plus alle weiteren, die tatsächlich gezählt wurden
    function changeValues(counts) {
        return CASH_VALUES.filter(v => CHANGE_VALUES.includes(v) || (counts || {})[String(v)]);
    }

    function formatTime(dateTime) {
        return new Date(dateTime).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    }

    // Tagesübersicht: alle Abrechnungen des Tages (Schichtwechsel + Tagesabschluss)
    function dayOverview(dayClosings) {
        const list = (dayClosings || []).slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
        if (list.length < 2) return '';
        const sum = (key) => list.reduce((s, x) => s + (parseFloat(x[key]) || 0), 0);
        const rows = list.map(x => `
                <tr>
                    <td>${formatTime(x.created_at)}</td>
                    <td>${x.closing_type === 'shift' ? 'Schichtwechsel' : 'Tagesabschluss'}</td>
                    <td>BK-${x.id}</td>
                    <td>${escapeHtml(x.closing_name || '')}</td>
                    <td class="num">${euro(x.revenue_counted)}</td>
                    <td class="num">${euro(x.revenue_system)}</td>
                    <td class="num">${signed(x.difference)}</td>
                </tr>`).join('');
        return `
    <h2 style="margin-top: 12px;">Tagesübersicht</h2>
    <table class="count">
        <thead><tr><th>Uhrzeit</th><th>Art</th><th>Beleg</th><th>Abgerechnet von</th><th class="num">Einnahmen gezählt</th><th class="num">laut Tablet</th><th class="num">Differenz</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td colspan="4">Tag gesamt</td><td class="num">${euro(sum('revenue_counted'))}</td><td class="num">${euro(sum('revenue_system'))}</td><td class="num">${signed(sum('difference'))}</td></tr></tfoot>
    </table>`;
    }

    // ---------------- Produktübersicht (Seite 2) ----------------

    // Steuersatz eines Produkts: gepflegter Wert, sonst Vorschlag nach Kategorie
    function productTaxRate(product) {
        if (product && product.tax_rate !== null && product.tax_rate !== undefined && product.tax_rate !== '') {
            return Number(product.tax_rate);
        }
        const category = product && product.category;
        if (category === 'snacks' || category === 'tickets') return 7;
        if (['geschenkgutscheine', 'verzehrkarten', 'restzahlungen'].includes(category)) return 0;
        return 19;
    }

    // Spalte/Konto einer Produktzeile (14.12.2026): Tickets eigene Gruppe 'tickets', sonst der Steuersatz 19/7/0
    const GROUPS = ['19', '7', 'tickets', '0'];
    function rowGroup(r) {
        if (r && r.group === 'tickets') return 'tickets';
        const rate = Number(r && r.tax_rate);
        return [19, 7, 0].includes(rate) ? String(rate) : '19';
    }

    // Fasst die Buchungen eines Barkeeper-Accounts zu einer Zeile pro Produkt zusammen.
    // Barverkäufe und mit Verzehrkarte bezahlte Produkte zählen mit ihrem Steuersatz,
    // verkaufte Verzehrkarten/Gutscheine mit 0 % (Mehrzweck-Gutschein), Rückgaben negativ mit 0 %.
    // Ergebnis: [{ name, quantity, total, tax_rate, voucher_total }] – wird mit der Abrechnung gespeichert.
    function summarizeProductSales(transactions, products) {
        const byId = {};
        (products || []).forEach(p => { byId[p.id] = p; });
        const rows = {};
        (transactions || []).forEach(t => {
            if (!t || t.cancelled) return;
            const method = t.payment_method;
            if (method !== 'cash' && method !== 'voucher_card' && method !== 'voucher_refund' && method !== 'pretix' && method !== 'card') return;
            const product = byId[t.product_id];
            const isRefund = method === 'voucher_refund';
            const baseName = t.product_name || (product && product.name) || 'Unbekanntes Produkt';
            const name = isRefund ? `${baseName} (Rückgabe)` : baseName;
            const rate = isRefund ? 0 : productTaxRate(product);
            const amount = Math.abs(parseFloat(t.total) || 0) * (isRefund ? -1 : 1);
            const quantity = (parseInt(t.quantity, 10) || 1) * (isRefund ? -1 : 1);
            const group = (!isRefund && product && product.category === 'tickets') ? 'tickets' : null;
            const key = `${name}|${rate}|${group || ''}`;
            if (!rows[key]) rows[key] = { name, quantity: 0, total: 0, tax_rate: rate, voucher_total: 0, pretix_total: 0, card_total: 0 };
            if (group) rows[key].group = group;
            rows[key].quantity += quantity;
            rows[key].total = Math.round((rows[key].total + amount) * 100) / 100;
            if (method === 'voucher_card') {
                rows[key].voucher_total = Math.round((rows[key].voucher_total + amount) * 100) / 100;
            }
            // pretix-Wertgutschein (13.12.2026): Umsatz zum Steuersatz des Produkts, Gutscheinanteil kein Bargeld
            if (method === 'pretix') {
                const share = Math.min(Math.max(parseFloat(t.pretix_amount) || 0, 0), amount);
                rows[key].pretix_total = Math.round(((rows[key].pretix_total || 0) + share) * 100) / 100;
            }
            // Kartenzahlung SumUp (16.12.2026): Umsatz zum Steuersatz des Produkts, Kartenanteil kein Bargeld
            if (method === 'card' || (method === 'pretix' && parseFloat(t.card_amount) > 0)) {
                const cardShare = method === 'card' ? amount : Math.min(Math.max(parseFloat(t.card_amount) || 0, 0), amount);
                rows[key].card_total = Math.round(((rows[key].card_total || 0) + cardShare) * 100) / 100;
            }
        });
        return Object.values(rows).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    }

    // Zeilen mehrerer Abrechnungen (z. B. alle Schichten des Tages) zusammenführen
    function mergeProductSales(lists) {
        const rows = {};
        lists.forEach(list => (list || []).forEach(r => {
            const key = `${r.name}|${r.tax_rate}|${r.group || ''}`;
            if (!rows[key]) rows[key] = { name: r.name, quantity: 0, total: 0, tax_rate: r.tax_rate, voucher_total: 0, pretix_total: 0, card_total: 0 };
            if (r.group) rows[key].group = r.group;
            rows[key].quantity += r.quantity || 0;
            rows[key].total = Math.round((rows[key].total + (parseFloat(r.total) || 0)) * 100) / 100;
            rows[key].voucher_total = Math.round((rows[key].voucher_total + (parseFloat(r.voucher_total) || 0)) * 100) / 100;
            rows[key].pretix_total = Math.round((rows[key].pretix_total + (parseFloat(r.pretix_total) || 0)) * 100) / 100;
            rows[key].card_total = Math.round((rows[key].card_total + (parseFloat(r.card_total) || 0)) * 100) / 100;
        }));
        return Object.values(rows).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    }

    // Welche Abrechnungen gehören auf Seite 2? Schichtwechsel: nur diese Schicht. Tagesabschluss: der ganze Tag.
    function productScope(c, dayClosings) {
        if (c.closing_type === 'shift') return [c];
        const list = (dayClosings || []).filter(x => x && x.id !== c.id);
        return list.concat([c]);
    }

    // Gespeicherte Produktzeilen der Abrechnungen; null, wenn bei einer Abrechnung keine vorliegen (ältere Belege)
    function storedProductSales(c, dayClosings) {
        const scope = productScope(c, dayClosings);
        const lists = scope.map(x => (x.system_breakdown || {}).products);
        if (lists.some(l => !Array.isArray(l))) return null;
        return mergeProductSales(lists);
    }

    // Seite 2 des kompletten Belegs: Kopf + Produkttabelle
    function productSalesPage(c, rows, dayClosings) {
        if (!rows) return '';
        return `
    <div class="page2">
        ${sheetHead(c, 'Verkaufte Produkte', `BK-${c.id} (Seite 2)`)}
        ${productSalesTable(c, rows, dayClosings)}
    </div>`;
    }

    // Kopf für Seite 2 / Kassenwart-Blatt
    function sheetHead(c, title, receiptNo) {
        return `
        <div class="head">
            <h1>${title}</h1>
            <img src="${location.origin}/Saarcade-Logo.png" alt="Saarcade e.V." onerror="this.style.display='none'">
        </div>
        <table class="meta">
            <tr><td style="width: 25%;"><strong>Veranstaltung:</strong></td><td>${escapeHtml(c.event_name)}</td>
                <td style="width: 20%;"><strong>Beleg-Nr.:</strong></td><td>${receiptNo}</td></tr>
            <tr><td><strong>Datum:</strong></td><td>${formatDate(c.closing_date)}</td>
                <td><strong>Kasse:</strong></td><td>${escapeHtml(c.bartender_name || '–')}</td></tr>
        </table>`;
    }

    // Konten für die Eintragungen des Kassenwarts
    // tickets: Erlöskonto Eintrittsgelder/Ticketverkauf (14.12.2026)
    const ACCOUNTS = { 19: '44000', 7: '43000', tickets: '43010', 0: '37860', donations: '40500' };

    function parseAmount(value) {
        if (value === null || value === undefined || value === '') return null;
        const n = typeof value === 'number' ? value : parseFloat(String(value).replace(/\./g, '').replace(',', '.'));
        return isNaN(n) ? null : Math.round(n * 100) / 100;
    }

    // Zahlen für das Kassenwart-Feld: Bareinnahmen je Steuersatz, Überschuss (= Spenden) und Fehlbetrag des Tages
    function treasurerFigures(c, rows, dayClosings) {
        const scope = productScope(c, dayClosings);
        const cash = { 19: 0, 7: 0, tickets: 0, 0: 0 };
        const unbar = { 19: 0, 7: 0, tickets: 0, 0: 0 }; // Umsatz ohne Bargeld (Gutschein, Karte, Verzehrkarte)
        (rows || []).forEach(r => {
            const group = rowGroup(r);
            // mit Verzehrkarte bezahlte Produkte brachten kein Bargeld (Geld kam beim Kartenverkauf, 0 %)
            const noCash = (parseFloat(r.voucher_total) || 0) + (parseFloat(r.pretix_total) || 0) + (parseFloat(r.card_total) || 0);
            cash[group] += (parseFloat(r.total) || 0) - noCash;
            unbar[group] += noCash;
        });
        Object.keys(cash).forEach(k => {
            cash[k] = Math.round(cash[k] * 100) / 100;
            unbar[k] = Math.round(unbar[k] * 100) / 100;
        });
        const surplus = Math.round(scope.reduce((s, x) => s + Math.max(parseFloat(x.difference) || 0, 0), 0) * 100) / 100;
        const shortage = Math.round(scope.reduce((s, x) => s + Math.max(-(parseFloat(x.difference) || 0), 0), 0) * 100) / 100;
        const system = Math.round(scope.reduce((s, x) => s + (parseFloat(x.revenue_system) || 0), 0) * 100) / 100;
        return { cash, unbar, surplus, shortage, system, hasRows: Array.isArray(rows), nonCash: nonCashFigures(scope) };
    }

    // Unbare Zahlungen (16.12.2026): Karte (SumUp, inkl. Kontoausgleich von Mitgliedern) und pretix-Gutscheine
    function nonCashFigures(closings) {
        const sum = key => Math.round((closings || []).reduce((s, x) => s + (parseFloat((x && x.system_breakdown || {})[key]) || 0), 0) * 100) / 100;
        const card = sum('card_total');
        const settlement = sum('card_settlement_total');
        return { card, settlement, cardAll: Math.round((card + settlement) * 100) / 100, pretix: sum('pretix_total') };
    }

    function nonCashBlock(n) {
        if (!n || (!n.cardAll && !n.pretix)) return '';
        return `
        <table class="result" style="margin-top: 6px;">
            <tr><td colspan="2"><strong>Unbar – nicht in der Barkasse</strong></td></tr>
            ${n.card ? `<tr><td>Verkäufe per Karte (SumUp)</td><td class="num">${euro(n.card)}</td></tr>` : ''}
            ${n.settlement ? `<tr><td>Kontoausgleich Mitglieder per Karte</td><td class="num">${euro(n.settlement)}</td></tr>` : ''}
            ${n.card && n.settlement ? `<tr class="sep"><td>Karte gesamt (= SumUp-Bericht)</td><td class="num">${euro(n.cardAll)}</td></tr>` : ''}
            ${n.pretix ? `<tr><td>pretix-Gutscheine eingelöst</td><td class="num">${euro(n.pretix)}</td></tr>` : ''}
        </table>`;
    }

    // Kasten „Eintragungen Kassenwart“. t = { oldBalance, donations } aus dem Admin; ohne t bleiben die Felder leer.
    function treasurerBox(c, rows, dayClosings, t) {
        const f = treasurerFigures(c, rows, dayClosings);
        const filled = !!t;
        const oldBalance = filled ? parseAmount(t.oldBalance) : null;
        const donations = filled ? (parseAmount(t.donations) ?? f.surplus) : null;
        const field = value => `<td class="field num">${value === null || value === undefined ? '' : euro(value)}</td>`;
        const rateRow = rate => `<tr><td>+ Einnahmen ${rate} % (Konto ${ACCOUNTS[rate]})</td>${field(filled && f.hasRows ? f.cash[rate] : null)}</tr>`;
        // Tickets nur zeigen, wenn welche verkauft wurden
        const ticketRow = (f.cash.tickets || (rows || []).some(r => r.group === 'tickets'))
            ? `<tr><td>+ Einnahmen Tickets 7 % (Konto ${ACCOUNTS.tickets || '____'})</td>${field(filled && f.hasRows ? f.cash.tickets : null)}</tr>` : '';
        let newBalance = null;
        if (filled && f.hasRows && oldBalance !== null) {
            newBalance = Math.round((oldBalance + f.cash[19] + f.cash[7] + f.cash.tickets + f.cash[0] + donations - f.shortage) * 100) / 100;
        }
        const cashSum = Math.round((f.cash[19] + f.cash[7] + f.cash.tickets + f.cash[0]) * 100) / 100;
        const mismatch = filled && f.hasRows && Math.abs(cashSum - f.system) >= 0.01;
        const today = new Date().toLocaleDateString('de-DE');
        const hasUnbar = GROUPS.some(g => f.unbar[g]) || f.nonCash.cardAll || f.nonCash.pretix;
        return `
    <div class="treasurer">
        <h2>Eintragungen Kassenwart</h2>
        <table>
            <tr><td>Barkassenbestand alt</td>${field(oldBalance)}</tr>
            ${rateRow(19)}
            ${rateRow(7)}
            ${ticketRow}
            ${rateRow(0)}
            <tr><td>+ Spenden / Trinkgeldkasse (Konto ${ACCOUNTS.donations})</td>${field(donations)}</tr>
            ${filled && f.shortage ? `<tr><td>− Fehlbetrag laut Abrechnung</td><td class="field num">− ${euro(f.shortage)}</td></tr>` : ''}
            <tr class="sep"><td>= Barkassenbestand neu</td>${field(newBalance)}</tr>
        </table>
        ${mismatch ? `<p class="small">Hinweis: Einnahmen nach Steuersatz ${euro(cashSum)}, laut Tablet ${euro(f.system)} – bitte prüfen.</p>` : ''}
        ${hasUnbar ? `<p class="small" style="margin: 6px 0 0;">Oben nur Bargeld. Umsätze ohne Bargeld: siehe Beleg <strong>BK-${c.id} unbar</strong>.</p>` : ''}
        <table class="treasurer-sign">
            <tr>
                <td>${filled ? today : ''}<div class="line">Datum</div></td>
                <td><div class="line">Unterschrift Kassenwart</div></td>
            </tr>
        </table>
    </div>`;
    }

    // Kassenwart-Blatt (Admin): Kopf, ausgefülltes Kassenwart-Feld und verkaufte Produkte – wird an den Thekenbeleg geheftet
    function treasurerSheet(c, rows, dayClosings, t) {
        return `
        ${sheetHead(c, 'Kassenwart – Abrechnung Barkasse', `BK-${c.id}`)}
        ${treasurerBox(c, rows, dayClosings, t)}
        <h2 style="margin-top: 14px;">Verkaufte Produkte</h2>
        ${rows ? productSalesTable(c, rows, dayClosings) : '<p>Keine Produktdaten vorhanden.</p>'}`;
    }

    // ---------------- Beleg „unbar“ (24.12.2026) ----------------
    // Eigener Beleg je Tagesabschluss für alles, was nicht in der Barkasse liegt. Fehlende Kontonummern
    // hier eintragen (leer = Leerfeld auf dem Beleg zum Ausfüllen von Hand).
    const UNBAR_ACCOUNTS = {
        pretix: '',   // Gutscheinkonto (dasselbe wie bei den in pretix ausgegebenen Gutscheinen)
        transit: '',  // Geldtransit SumUp
        members: ''   // Konto, auf dem die Mitglieder-Abrechnungen (SEPA) gebucht werden
    };

    // Gibt es an diesem Tag unbare Umsätze oder Kontoausgleiche? (Schichtwechsel: nein, steht im Tagesabschluss)
    function hasUnbarSales(c, rows, dayClosings) {
        if (c.closing_type === 'shift') return false;
        const n = nonCashFigures(productScope(c, dayClosings));
        return !!(n.cardAll || n.pretix || (rows || []).some(r =>
            parseFloat(r.voucher_total) || parseFloat(r.pretix_total) || parseFloat(r.card_total)));
    }

    function unbarSheet(c, rows, dayClosings) {
        const cents = v => Math.round(v * 100) / 100;
        const scope = productScope(c, dayClosings);
        const n = nonCashFigures(scope);
        const blank = '________';
        const taxOf = (amount, group) => {
            const pct = group === 'tickets' ? 7 : Number(group);
            return cents(amount - amount / (1 + pct / 100));
        };
        const rateLabel = g => g === 'tickets' ? '7 %' : `${g} %`;
        const revenueName = { 19: 'Erlöse 19 %', 7: 'Erlöse 7 %', tickets: 'Tickets 7 %', 0: 'Gutscheine/Verzehrkarten 0 %' };
        const kinds = [
            { key: 'pretix_total', title: 'Eingelöste pretix-Gutscheine', debit: 'Gutscheinkonto', account: UNBAR_ACCOUNTS.pretix, expected: n.pretix },
            { key: 'card_total', title: 'Verkäufe per Karte (SumUp)', debit: 'Geldtransit SumUp', account: UNBAR_ACCOUNTS.transit, expected: n.card },
            { key: 'voucher_total', title: 'Mit Verzehrkarte bezahlt', debit: 'Verzehrkarten', account: ACCOUNTS[0], expected: null }
        ];
        const bookings = [];
        const hints = [];
        let blocks = '';

        kinds.forEach(k => {
            const list = (rows || []).filter(r => parseFloat(r[k.key]));
            const sums = {};
            let total = 0;
            const body = list.map(r => {
                const amount = parseFloat(r[k.key]);
                const group = rowGroup(r);
                sums[group] = cents((sums[group] || 0) + amount);
                total = cents(total + amount);
                return `<tr><td>${escapeHtml(r.name)}</td><td class="num">${rateLabel(group)}</td><td class="num">${ACCOUNTS[group]}</td><td class="num">${euro(amount)}</td></tr>`;
            }).join('');
            if (k.expected !== null && Math.abs(total - k.expected) >= 0.01) {
                hints.push(`${k.title}: Produkte ${euro(total)}, laut Abrechnung ${euro(k.expected)}`);
            }
            if (!list.length) return;
            let taxSum = 0;
            GROUPS.filter(g => sums[g]).forEach(g => {
                const tax = taxOf(sums[g], g);
                taxSum = cents(taxSum + tax);
                bookings.push({ debit: k.debit, debitNo: k.account, credit: revenueName[g], creditNo: ACCOUNTS[g], amount: sums[g], tax });
            });
            blocks += `
        <h2 style="margin-top: 14px;">${k.title}</h2>
        <table class="count">
            <thead><tr><th>Produkt</th><th class="num">Steuersatz</th><th class="num">Konto</th><th class="num">Betrag</th></tr></thead>
            <tbody>${body}</tbody>
            <tfoot><tr><td colspan="3">Summe (enthaltene Umsatzsteuer ${euro(taxSum)})</td><td class="num">${euro(total)}</td></tr></tfoot>
        </table>`;
        });

        if (n.settlement) {
            const count = scope.reduce((s, x) => s + (parseInt((x.system_breakdown || {}).card_settlement_count, 10) || 0), 0);
            blocks += `
        <h2 style="margin-top: 14px;">Kontoausgleich Mitglieder per Karte (SumUp)</h2>
        <table class="count">
            <tfoot><tr><td>${count} ${count === 1 ? 'Zahlung' : 'Zahlungen'} – kein neuer Umsatz, bezahlt frühere Einkäufe</td><td class="num">${euro(n.settlement)}</td></tr></tfoot>
        </table>`;
            bookings.push({ debit: 'Geldtransit SumUp', debitNo: UNBAR_ACCOUNTS.transit, credit: 'Mitgliederkonto', creditNo: UNBAR_ACCOUNTS.members, amount: n.settlement, tax: 0 });
        }

        const bookingRows = bookings.map(b => `
                <tr><td>${b.debit}: ${b.debitNo || blank}</td><td>${b.credit}: ${b.creditNo || blank}</td><td class="num">${euro(b.amount)}</td><td class="num">${euro(b.tax)}</td></tr>`).join('');
        const sum = key => cents(bookings.reduce((s, b) => s + b[key], 0));

        return `
        ${sheetHead(c, 'Umsätze ohne Bargeld', `BK-${c.id} unbar`)}
        <p class="small" style="margin: 0;">Nicht in der Barkasse enthalten${scope.length > 1 ? ` · ganzer Tag, Abrechnungen ${scope.map(x => 'BK-' + x.id).join(', ')}` : ''}</p>
        ${rows ? '' : '<p>Keine Produktdaten vorhanden – Aufteilung nach Steuersatz nicht möglich.</p>'}
        ${blocks}
        ${n.cardAll ? `<p style="margin: 10px 0 0;"><strong>Karte gesamt: ${euro(n.cardAll)}</strong> <span class="small">– mit dem SumUp-Tagesbericht vergleichen</span></p>` : ''}
        ${hints.length ? `<p class="small"><strong>Bitte prüfen:</strong> ${hints.join(' · ')}</p>` : ''}
        <div style="page-break-inside: avoid;">
        <h2 style="margin-top: 16px;">Buchungsvorschlag</h2>
        <table class="count">
            <thead><tr><th>Soll</th><th>Haben</th><th class="num">Betrag</th><th class="num">darin USt</th></tr></thead>
            <tbody>${bookingRows}</tbody>
            <tfoot><tr><td colspan="2">Gesamt</td><td class="num">${euro(sum('amount'))}</td><td class="num">${euro(sum('tax'))}</td></tr></tfoot>
        </table>
        <table class="sign">
            <tr>
                <td style="width: 50%; padding-top: 28px;"><div class="line">Datum</div></td>
                <td style="padding-top: 28px;"><div class="line">Unterschrift Kassenwart</div></td>
            </tr>
        </table>
        </div>`;
    }

    // Produkttabelle mit Spalten je Steuersatz
    function productSalesTable(c, rows, dayClosings) {
        const isShift = c.closing_type === 'shift';
        // Spalte „Tickets“ nur, wenn Tickets verkauft wurden
        const rates = GROUPS.filter(g => g !== 'tickets' || rows.some(r => rowGroup(r) === 'tickets'));
        const labels = { '19': 'Getränke<br>19 %', '7': 'Speisen<br>7 %', 'tickets': 'Tickets<br>7 %', '0': 'Gutscheine<br>0 %' };
        const sums = { '19': 0, '7': 0, 'tickets': 0, '0': 0 };
        const taxes = { '19': 0, '7': 0, 'tickets': 0, '0': 0 };
        const paid = { voucher_total: {}, pretix_total: {}, card_total: {} }; // unbar bezahlt je Zahlungsart und Steuersatz
        let qtySum = 0, totalSum = 0;
        const body = rows.map(r => {
            const rate = rowGroup(r);
            const total = parseFloat(r.total) || 0;
            const pct = Number(r.tax_rate) || 0;
            sums[rate] += total;
            taxes[rate] += total - total / (1 + pct / 100);
            qtySum += r.quantity || 0;
            totalSum += total;
            Object.keys(paid).forEach(k => { paid[k][rate] = (paid[k][rate] || 0) + (parseFloat(r[k]) || 0); });
            return `
                <tr>
                    <td>${escapeHtml(r.name)}</td>
                    <td class="num">${r.quantity}</td>
                    <td class="num">${euro(total)}</td>
                    ${rates.map(x => `<td class="num">${x === rate ? euro(total) : ''}</td>`).join('')}
                </tr>`;
        }).join('');
        const tax = group => Math.round(taxes[group] * 100) / 100;
        const scope = productScope(c, dayClosings);
        // Aufteilung nach Zahlungsart je Steuersatz (24.12.2026): „bar“ entspricht dem Kassenwart-Feld
        const cents = v => Math.round(v * 100) / 100;
        const paidSum = k => cents(rates.reduce((s, x) => s + (paid[k][x] || 0), 0));
        const voucherSum = paidSum('voucher_total'), pretixSum = paidSum('pretix_total'), cardSum = paidSum('card_total');
        const splitRow = (label, value) => `<tr class="split"><td colspan="2">${label}</td><td class="num">${euro(cents(rates.reduce((s, x) => s + value(x), 0)))}</td>${rates.map(x => `<td class="num">${euro(cents(value(x)))}</td>`).join('')}</tr>`;
        const unbarOf = x => Object.keys(paid).reduce((s, k) => s + (paid[k][x] || 0), 0);
        const splitRows = (voucherSum || pretixSum || cardSum) ? [
            splitRow('davon bar (Barkasse)', x => sums[x] - unbarOf(x)),
            pretixSum ? splitRow('davon mit pretix-Gutschein', x => paid.pretix_total[x] || 0) : '',
            cardSum ? splitRow('davon per Karte (SumUp)', x => paid.card_total[x] || 0) : '',
            voucherSum ? splitRow('davon mit Verzehrkarte', x => paid.voucher_total[x] || 0) : ''
        ].join('') : '';
        const taxSum = cents(rates.reduce((s, x) => s + tax(x), 0));
        const scopeText = isShift
            ? 'Verkäufe dieser Schicht'
            : (scope.length > 1 ? `Verkäufe des ganzen Tages (${scope.length} Abrechnungen: ${scope.map(x => 'BK-' + x.id).join(', ')})` : 'Verkäufe des Tages');

        return `
        <p class="small" style="margin: 0 0 6px;">${scopeText}</p>
        ${rows.length ? `
        <table class="count products">
            <thead><tr><th>Produkt</th><th class="num">Menge</th><th class="num">Gesamt</th>${rates.map(x => `<th class="num">${labels[x]}</th>`).join('')}</tr></thead>
            <tbody>${body}</tbody>
            <tfoot>
                <tr><td>Gesamt</td><td class="num">${qtySum}</td><td class="num">${euro(totalSum)}</td>${rates.map(x => `<td class="num">${euro(sums[x])}</td>`).join('')}</tr>
                ${splitRows}
                <tr><td colspan="2">enthaltene Umsatzsteuer (bar + unbar)</td><td class="num">${euro(taxSum)}</td>${rates.map(x => `<td class="num">${euro(tax(x))}</td>`).join('')}</tr>
            </tfoot>
        </table>
        ${voucherSum ? `<p class="small" style="margin-top: 6px;">davon mit Verzehrkarte bezahlt: ${euro(voucherSum)} (kein Bargeld – das Geld kam beim Kartenverkauf in die Kasse)</p>` : ''}
        ${pretixSum ? `<p class="small" style="margin-top: 6px;">davon mit pretix-Gutschein bezahlt: ${euro(pretixSum)} (kein Bargeld – der Gutschein wurde über pretix verkauft)</p>` : ''}
        ${cardSum ? `<p class="small" style="margin-top: 6px;">davon per Karte bezahlt (SumUp): ${euro(Math.round(cardSum * 100) / 100)} (kein Bargeld – kommt per Auszahlung aufs Bankkonto)</p>` : ''}
        ` : '<p>Keine Verkäufe gebucht.</p>'}`;
    }

    // Baut den kompletten Beleg als HTML-Dokument (A4).
    // c.closing_type: 'shift' = Zwischenabrechnung beim Schichtwechsel, sonst Tagesabschluss (auch ältere Belege).
    // dayClosings: alle Abrechnungen des Tages (für die Tagesübersicht beim Tagesabschluss).
    // productSales (optional): fertige Produktzeilen für Seite 2 (z. B. im Admin aus den Buchungen berechnet);
    // ohne Angabe werden die mit der Abrechnung gespeicherten Zeilen genommen.
    // options.mode: 'theke' (Standard, Kasse) = nur Seite 1 ohne Kassenwart-Feld,
    //               'full' (Admin) = Seite 1 mit Kassenwart-Feld + Seite 2 Produkte,
    //               'treasurer' (Admin) = nur Kassenwart-Blatt (Feld + Produkte) zum Anheften an den Thekenbeleg.
    //               'unbar' (Admin) = nur der Beleg über Umsätze ohne Bargeld. Bei 'full' und 'treasurer' hängt er
    //               beim Tagesabschluss automatisch als eigene Seite an, wenn es unbare Zahlungen gab.
    // options.treasurer: { oldBalance, donations } zum Ausfüllen des Kassenwart-Felds.
    function buildCashClosingReceipt(c, dayClosings, productSales, options) {
        const opts = options || {};
        const mode = opts.mode || 'theke';
        const rows = productSales || storedProductSales(c, dayClosings);
        const unbarPage = (mode === 'full' || mode === 'treasurer') && hasUnbarSales(c, rows, dayClosings)
            ? `<div class="page2">${unbarSheet(c, rows, dayClosings)}</div>` : '';
        const b = c.system_breakdown || {};
        const diff = parseFloat(c.difference) || 0;
        let diffNote = 'Kasse stimmt.';
        if (diff > 0) diffNote = `Überschuss von ${euro(diff)} – bleibt in der Kasse (Spende).`;
        if (diff < 0) diffNote = `Fehlbetrag von ${euro(-diff)}.`;

        const created = new Date(c.created_at);
        const isShift = c.closing_type === 'shift';
        const fromShift = !!c.opening_source_id;
        const opening = (c.opening_total !== null && c.opening_total !== undefined) ? c.opening_total : c.change_total;
        const withdrawal = parseFloat(c.withdrawal) || 0;
        const title = isShift ? 'Zwischenabrechnung Barkasse – Schichtwechsel' : 'Abrechnung Barkasse – Tagesabschluss';

        // Rechte Spalte: Anfangsbestand bzw. Wechselgeld
        const openingBox = `
            <h2>Anfangsbestand</h2>
            <p style="margin: 0 0 10px;">${euro(opening)} – übernommen aus der Zwischenabrechnung BK-${c.opening_source_id}</p>`;
        const changeTable = (heading, totalLabel) => `
            <h2>${heading}</h2>
            <table class="count">
                <thead><tr><th>Wert</th><th class="num">Anzahl</th><th class="num">Summe</th></tr></thead>
                <tbody>${countRows(changeValues(c.change_counts), c.change_counts)}</tbody>
                <tfoot><tr><td colspan="2">${totalLabel}</td><td class="num">${euro(c.change_total)}</td></tr></tfoot>
            </table>`;
        // Abrechnungen vor dem Schichtwechsel-Umbau (ohne closing_type) behalten ihre alte Darstellung
        const legacy = !c.closing_type;
        // Seit der Kassenübernahme mit Unterschrift (21.12.2026) wird nur noch der Gesamtbetrag bestätigt:
        // ohne gezählte Stückelung keine leere Tabelle, sondern nur der Betrag
        const hasChangeCounts = Object.values(c.change_counts || {}).some(n => (parseInt(n, 10) || 0) > 0);
        // Abrechnung rückt nach oben; der Betrag steht in „abzügl. Anfangsbestand“ und bei der Unterschrift
        const confirmedBox = `<h2>Abrechnung</h2>`;
        const rightColumn = fromShift
            ? openingBox
            : (legacy
                ? changeTable('Wechselgeld', 'Wechselgeld gesamt')
                : (hasChangeCounts ? changeTable('Anfangsbestand', 'Anfangsbestand gesamt') : confirmedBox));

        const revenueLabel = isShift ? 'Einnahmen dieser Schicht' : (fromShift ? 'Einnahmen letzte Schicht' : 'Tageseinnahmen');
        // Seit 29.11.2026 bleibt der Überschuss in der Kasse (Spende). Ältere Schichtwechsel haben ihn
        // noch von der Übergabe abgezogen (Trinkgeldkasse) – nur dann die Zeile zeigen.
        const surplus = diff > 0 ? diff : 0;
        const cashTotal = parseFloat(c.cash_total) || 0;
        const storedHandover = (c.handover_total !== null && c.handover_total !== undefined) ? parseFloat(c.handover_total) : null;
        const surplusDeducted = surplus > 0 && storedHandover !== null
            && Math.abs(storedHandover - (cashTotal - withdrawal - surplus)) < 0.005;
        const surplusRow = surplusDeducted ? `<tr><td>Überschuss in die Trinkgeldkasse</td><td class="num">− ${euro(surplus)}</td></tr>` : '';
        const extraRows = isShift
            ? `<tr><td colspan="2" style="height: 6px;"></td></tr>
        ${withdrawal ? `<tr><td>Entnahme</td><td class="num">− ${euro(withdrawal)}</td></tr>` : ''}
        ${surplusRow}
        <tr class="sep"><td>Übergabe an neue Schicht</td><td class="num">${euro(storedHandover !== null ? storedHandover : (cashTotal - withdrawal))}</td></tr>`
            : ''; // Tagesabschluss: Abschöpfen/Auffüllen des Wechselgelds erfolgt später zu Hause

        // Unterschriften vom Touchscreen (opts.signatures: { opening, closing, handover } je { name, image, time, note })
        const sigs = opts.signatures || {};
        const sigCell = sig => {
            const img = sig && typeof sig.image === 'string' && sig.image.startsWith('data:image/png;base64,')
                ? `<img src="${sig.image}" alt="Unterschrift" style="display: block; height: 36px; max-width: 100%;">` : '';
            return `<td>${img}<div class="line">Unterschrift${sig && sig.time ? ` · ${escapeHtml(sig.time)}` : ''}</div></td>`;
        };
        const nameCell = (sig, fallback, width) => `
            <td${width ? ` style="width: ${width};"` : ''}>${escapeHtml((sig && sig.name) || fallback || '')}${sig && sig.note ? `<div class="small">${escapeHtml(sig.note)}</div>` : ''}<div class="line">Name</div></td>`;
        const signRows = isShift
            ? `<tr>
            <td style="width: 25%;"><strong>Übergabe (alte Schicht)</strong></td>
            ${nameCell(sigs.closing, c.closing_name, '35%')}
            ${sigCell(sigs.closing)}
        </tr>
        <tr>
            <td><strong>Übernahme (neue Schicht)</strong></td>
            ${nameCell(sigs.handover, c.handover_name)}
            ${sigCell(sigs.handover)}
        </tr>`
            : `<tr>
            <td style="width: 25%;"><strong>Übernahme Kasse</strong></td>
            ${nameCell(sigs.opening, c.handover_name, '35%')}
            ${sigCell(sigs.opening)}
        </tr>
        <tr>
            <td><strong>Abrechnung Kasse</strong></td>
            ${nameCell(sigs.closing, c.closing_name)}
            ${sigCell(sigs.closing)}
        </tr>`;

        return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8">
<title>Barkasse ${formatDate(c.closing_date)} - ${escapeHtml(c.event_name)}</title>
<style>
    @page { size: A4; margin: 15mm; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 11pt; color: #000; margin: 0; }
    .head { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #000; padding-bottom: 8px; margin-bottom: 12px; }
    .head img { height: 40px; }
    h1 { font-size: 16pt; margin: 0; }
    .meta { width: 100%; margin-bottom: 8px; }
    .meta td { padding: 2px 0; }
    .cols { display: flex; gap: 20px; }
    .cols > div { flex: 1; }
    h2 { font-size: 11pt; margin: 0 0 4px; }
    table.count { width: 100%; border-collapse: collapse; }
    table.count th, table.count td { border: 1px solid #999; padding: 2px 6px; }
    table.count th { background: #eee; }
    .num { text-align: right; }
    table.count tfoot td { font-weight: bold; background: #f5f5f5; }
    table.count tfoot tr.split td { font-weight: normal; }
    table.result { width: 100%; margin: 14px 0 0; border-collapse: collapse; }
    h2 + table.result { margin-top: 0; }
    td.num, th.num { white-space: nowrap; }
    table.result td { padding: 3px 6px; }
    table.result tr.sep td { border-top: 1px solid #000; font-weight: bold; }
    .small { font-size: 9pt; color: #444; }
    .note { margin-top: 8px; text-align: right; font-weight: bold; }
    .sign { width: 100%; margin-top: 14px; border-collapse: collapse; }
    .sign td { padding: 12px 8px 4px 0; vertical-align: bottom; }
    .line { border-top: 1px solid #000; padding-top: 3px; font-size: 9pt; }
    .foot { margin-top: 12px; font-size: 8pt; color: #666; }
    /* Bereich zum Ausfüllen von Hand durch den Kassenwart */
    .treasurer { margin-top: 10px; border: 1px solid #000; padding: 6px 12px; page-break-inside: avoid; }
    .treasurer table { width: 100%; border-collapse: collapse; }
    .treasurer td { padding: 6px 6px 2px 0; vertical-align: bottom; }
    .treasurer td.field { width: 45mm; border-bottom: 1px solid #000; }
    .treasurer tr.sep td { font-weight: bold; padding-top: 8px; }
    .treasurer tr.sep td.field { border-bottom: 3px double #000; }
    .treasurer-sign td { width: 50%; padding: 14px 12px 0 0; }
    /* Seite 2: verkaufte Produkte */
    .page2 { page-break-before: always; break-before: page; }
    table.products { font-size: 10pt; }
    table.products th { vertical-align: bottom; }
    table.products td:nth-child(n+4), table.products th:nth-child(n+4) { width: 22mm; }
    table.products tr { page-break-inside: avoid; }
</style>
</head>
<body>
    ${mode === 'unbar' ? unbarSheet(c, rows, dayClosings) : mode === 'treasurer' ? treasurerSheet(c, rows, dayClosings, opts.treasurer) : `
    <div class="head">
        <h1>${title}</h1>
        <img src="${location.origin}/Saarcade-Logo.png" alt="Saarcade e.V." onerror="this.style.display='none'">
    </div>

    <table class="meta">
        <tr><td style="width: 25%;"><strong>Veranstaltung:</strong></td><td>${escapeHtml(c.event_name)}</td>
            <td style="width: 20%;"><strong>Beleg-Nr.:</strong></td><td>BK-${c.id}</td></tr>
        <tr><td><strong>Datum:</strong></td><td>${formatDate(c.closing_date)}, ${formatTime(c.created_at)} Uhr</td>
            <td><strong>Kasse:</strong></td><td>${escapeHtml(c.bartender_name || '–')}</td></tr>
    </table>

    <div class="cols">
        <div>
            <h2>Kasse gezählt</h2>
            <table class="count">
                <thead><tr><th>Wert</th><th class="num">Anzahl</th><th class="num">Summe</th></tr></thead>
                <tbody>${countRows(CASH_VALUES, c.cash_counts)}</tbody>
                <tfoot><tr><td colspan="2">Summe Kasse gesamt</td><td class="num">${euro(c.cash_total)}</td></tr></tfoot>
            </table>
        </div>
        <div>
            ${rightColumn}

    <!-- Ergebnis steht rechts unter dem Anfangsbestand (10.11.2026), damit unten Platz frei wird -->
    <table class="result">
        <tr><td>Summe Kasse gesamt</td><td class="num">${euro(c.cash_total)}</td></tr>
        <tr><td>abzügl. ${legacy ? 'Wechselgeld' : 'Anfangsbestand'}${!legacy && !fromShift && !hasChangeCounts ? ' <span class="small">(bei Übernahme bestätigt)</span>' : ''}</td><td class="num">− ${euro(opening)}</td></tr>
        <tr class="sep"><td>${revenueLabel}</td><td class="num">${euro(c.revenue_counted)}</td></tr>
        <tr><td>Einnahmen gemäß Tablet</td><td class="num">${euro(c.revenue_system)}</td></tr>
        <tr><td class="small" colspan="2">
            davon Barverkäufe ${euro(b.cash_sales_total)} (${b.cash_sales_count || 0} Buchungen)${b.voucher_sales_count ? `,
            Verzehrkarten ${euro(b.voucher_sales_total)} (${b.voucher_sales_count})` : ''}${b.voucher_refunds_count ? `, Rückgaben −${euro(b.voucher_refunds_total)} (${b.voucher_refunds_count})` : ''}
        </td></tr>
        <tr class="sep"><td>Differenz (+/-)</td><td class="num">${signed(diff)}</td></tr>
        ${extraRows}
    </table>
    <div class="note">${diffNote}</div>
    ${nonCashBlock(nonCashFigures([c]))}
        </div>
    </div>

    ${isShift ? '' : dayOverview(dayClosings)}

    <table class="sign">
        ${signRows}
    </table>

    ${(!isShift && mode === 'full') ? treasurerBox(c, rows, dayClosings, opts.treasurer) : ''}

    <div class="foot">
        Erfasst an der Kasse am ${created.toLocaleDateString('de-DE')} um ${created.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr · Saarcade e.V. Thekensystem
    </div>

    ${mode === 'full' ? productSalesPage(c, rows, dayClosings) : ''}
    `}
    ${unbarPage}

    <script>window.onload = () => window.print();<\/script>
</body>
</html>`;
    }

    // Schreibt den Beleg in ein (bereits geöffnetes) Fenster und startet den Druck
    function writeCashClosingReceipt(win, closing, dayClosings, productSales, options) {
        win.document.open();
        win.document.write(buildCashClosingReceipt(closing, dayClosings, productSales, options));
        win.document.close();
    }

    // Druckt den Beleg direkt aus der aktuellen Seite (unsichtbarer Rahmen, kein Pop-up nötig)
    function printCashClosingReceipt(closing, dayClosings, productSales, options) {
        let frame = document.getElementById('cashClosingPrintFrame');
        if (!frame) {
            frame = document.createElement('iframe');
            frame.id = 'cashClosingPrintFrame';
            frame.style.cssText = 'position: fixed; right: 0; bottom: 0; width: 0; height: 0; border: 0;';
            document.body.appendChild(frame);
        }
        writeCashClosingReceipt(frame.contentWindow, closing, dayClosings, productSales, options);
    }

    window.summarizeProductSales = summarizeProductSales;
    window.treasurerFigures = treasurerFigures;
    window.storedProductSales = storedProductSales;
    window.productScope = productScope;
    window.hasUnbarSales = hasUnbarSales;
    window.buildCashClosingReceipt = buildCashClosingReceipt;
    window.writeCashClosingReceipt = writeCashClosingReceipt;
    window.printCashClosingReceipt = printCashClosingReceipt;
})();
