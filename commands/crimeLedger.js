'use strict';
/**
 * 🗂️ CASIER JUDICIAIRE SECRET — .vol / .crime / .hack
 *
 * Chaque tentative (réussie OU ratée) des trois commandes est enregistrée
 * ici, à l'insu de la personne. Tant qu'elle n'est jamais prise, rien ne
 * transparaît. Le jour où l'une des trois échoue, tout son historique de
 * vols réussis (vol + hack, qui ont une victime précise) est :
 *   1. Exposé publiquement dans le groupe (qui a volé qui, et combien).
 *   2. Remboursé de force aux victimes, AVEC intérêts, prélevés sur le
 *      voleur (portefeuille d'abord, puis banque).
 *   3. Effacé du casier une fois remboursé (pas de double-remboursement).
 * La durée de suspension qui accompagne l'échec grandit aussi avec le
 * montant total volé au fil du temps — un petit délit coûte peu, un long
 * passif de vols coûte cher.
 */
const fs   = require('fs');
const path = require('path');

const LEDGER_PATH = path.join(__dirname, '../data/crimeLedger.json');
const RETURN_INTEREST_PCT = 0.20; // intérêts payés à la victime lors de l'exposition
const MAX_ENTRIES_PER_USER = 200; // évite une croissance illimitée du fichier
const EXTRA_HOUR_PER_AMOUNT = 5000; // +1h de suspension par tranche de 5000🪙 volés (lifetime)
const MAX_EXTRA_HOURS = 48; // plafond de la majoration liée au passif

function loadLedger() {
    try { return JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8')); }
    catch { return {}; }
}
function saveLedger(db) {
    fs.writeFileSync(LEDGER_PATH, JSON.stringify(db, null, 2));
}

// Enregistre une tentative (.vol/.crime/.hack), réussie ou non. `victim` doit
// être le JID de la victime pour .vol et .hack ; null pour .crime (qui n'a
// pas de victime précise à qui rendre l'argent).
function logCrimeAction(actorId, { type, victim = null, amount = 0, success }) {
    const db = loadLedger();
    if (!db[actorId]) db[actorId] = [];
    db[actorId].push({ type, victim, amount, success, returned: false, timestamp: Date.now() });
    if (db[actorId].length > MAX_ENTRIES_PER_USER) db[actorId] = db[actorId].slice(-MAX_ENTRIES_PER_USER);
    saveLedger(db);
}

// Retire `amount` du portefeuille puis de la banque, sans jamais aller sous
// zéro. Renvoie le montant RÉELLEMENT prélevé (peut être moins que demandé
// si la personne n'a pas assez).
function deductUpTo(u, amount) {
    const fromWallet = Math.min(u.coins, amount);
    u.coins -= fromWallet;
    const remaining = amount - fromWallet;
    const fromBank = Math.min(u.bank, remaining);
    u.bank -= fromBank;
    return fromWallet + fromBank;
}

// Appelée quand un .vol/.crime/.hack ÉCHOUE. Expose et rembourse tout le
// passif de vols réussis (vol + hack) jamais encore restitué, puis calcule
// et applique la suspension (base + majoration selon le passif).
// `deps` = { getUser, setUser, fmt, COIN, suspendUser } — injectés pour
// éviter une dépendance circulaire avec economy.js.
async function exposeAndPunish(sock, chatId, actorId, { baseMs, baseReason }, deps) {
    const { getUser, setUser, fmt, COIN, suspendUser } = deps;
    const db = loadLedger();
    const entries = db[actorId] || [];
    const toExpose = entries.filter(e => e.success && e.victim && !e.returned);

    let extraHours = 0;
    const exposureLines = [];
    const mentions = [actorId];

    if (toExpose.length > 0) {
        const actor = getUser(actorId);
        const lifetimeStolen = toExpose.reduce((s, e) => s + e.amount, 0);
        extraHours = Math.min(MAX_EXTRA_HOURS, Math.floor(lifetimeStolen / EXTRA_HOUR_PER_AMOUNT));

        for (const entry of toExpose) {
            const interest = Math.floor(entry.amount * RETURN_INTEREST_PCT);
            const totalDue = entry.amount + interest;
            const actuallyPaid = deductUpTo(actor, totalDue);

            const victim = getUser(entry.victim);
            victim.coins += actuallyPaid;
            setUser(entry.victim, victim);

            entry.returned = true;
            entry.paidBack = actuallyPaid;

            exposureLines.push({
                victim: entry.victim, type: entry.type, amount: entry.amount,
                interest, actuallyPaid
            });
            if (!mentions.includes(entry.victim)) mentions.push(entry.victim);
        }

        setUser(actorId, actor);
        saveLedger(db); // les entrées `returned: true` sont déjà mutées en place

        const list = exposureLines.map((l, i) =>
            `│ ${i + 1}. ${l.type === 'hack' ? '💻' : '🦹'} Volé à @${l.victim.split('@')[0]} : ` +
            `${fmt(l.amount)} ${COIN} → remboursé ${fmt(l.actuallyPaid)} ${COIN} (dont ${fmt(l.interest)} d'intérêts)`
        ).join('\n');

        await sock.sendMessage(chatId, {
            text:
                `🚨 *CASIER JUDICIAIRE EXPOSÉ*\n\n` +
                `👤 @${actorId.split('@')[0]} vient d'être démasqué, Monsieur.\n\n` +
                `📋 *Méfaits révélés :*\n${list}\n\n` +
                `> _"Toute dette finit par se révéler, tôt ou tard."_ — Alfred 🎩`,
            mentions
        }).catch(() => {});
    }

    const totalMs = baseMs + extraHours * 3600000;
    suspendUser(actorId, totalMs, baseReason + (extraHours > 0 ? ` (+${extraHours}h pour passif criminel)` : ''));

    return {
        exposedCount: toExpose.length,
        totalReturned: exposureLines.reduce((s, l) => s + l.actuallyPaid, 0),
        suspensionMs: totalMs
    };
}

module.exports = { logCrimeAction, exposeAndPunish };
