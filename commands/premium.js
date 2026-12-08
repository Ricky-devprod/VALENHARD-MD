const fs = require('fs');
const path = require('path');
const { getUser, setUser, fmt } = require('./economy');

const COIN = '🪙';
const premiumPath = path.join(__dirname, '..', 'data', 'premium.json');

// Deux paliers — le palier 30 jours a délibérément plus d'avantages que le palier 7 jours
// (pas seulement des pourcentages plus élevés : un bonus .crime exclusif en plus).
const TIERS = {
    '7': {
        days: 7,
        price: 200000,
        dailyBonusPct: 0.15,       // +15% sur .daily
        travailBonusPct: 0.10,     // +10% sur .travail
        coffreBonusPct: 0.10,      // +10% sur .coffre
        cooldownReductionPct: 0.15, // -15% sur les cooldowns .daily/.travail/.coffre/.hack
        crimeBoostPct: 0,          // aucun bonus sur .crime à ce palier
        volBoostPct: 0.05,         // +5% de chance de réussite sur .vol
        hackBoostPct: 0.05,        // +5% de chance de réussite sur .hack
    },
    '30': {
        days: 30,
        price: 1000000,
        dailyBonusPct: 0.30,       // +30% sur .daily
        travailBonusPct: 0.20,     // +20% sur .travail
        coffreBonusPct: 0.20,      // +20% sur .coffre
        cooldownReductionPct: 0.30, // -30% sur les cooldowns .daily/.travail/.coffre/.hack
        crimeBoostPct: 0.05,       // exclusif 30 jours : +5% de chance de réussite sur .crime
        volBoostPct: 0.10,         // +10% de chance de réussite sur .vol
        hackBoostPct: 0.10,        // +10% de chance de réussite sur .hack
    },
};

function loadPremium() {
    if (fs.existsSync(premiumPath)) {
        try {
            const data = JSON.parse(fs.readFileSync(premiumPath));
            // L'ancien format était un tableau de numéros (données de test inutilisées) — on l'ignore.
            if (Array.isArray(data)) return {};
            return data;
        } catch {}
    }
    return {};
}
function savePremium(data) {
    fs.writeFileSync(premiumPath, JSON.stringify(data, null, 2));
}

function isPremium(userId) {
    const data = loadPremium();
    const entry = data[userId];
    return !!(entry && entry.expiresAt > Date.now());
}

// Exportée pour que d'autres commandes (ex: hack.js) puissent lire le détail des
// avantages sans dépendance circulaire (elles ne passent pas par economy.js pour ça).
function getPremiumEntry(userId) {
    const data = loadPremium();
    const entry = data[userId];
    return (entry && entry.expiresAt > Date.now()) ? entry : null;
}

function pct(n) { return Math.round(n * 100); }

function benefitsLines(tier) {
    const lines = [
        `badge 👑 sur .solde et .rich`,
        `+${pct(tier.dailyBonusPct)}% sur .daily`,
        `+${pct(tier.travailBonusPct)}% sur .travail`,
        `+${pct(tier.coffreBonusPct)}% sur .coffre`,
        `cooldowns .daily/.travail/.coffre/.hack réduits de ${pct(tier.cooldownReductionPct)}%`,
        `+${pct(tier.volBoostPct)}% de réussite sur .vol`,
        `+${pct(tier.hackBoostPct)}% de réussite sur .hack`,
    ];
    if (tier.crimeBoostPct > 0) lines.push(`exclusif : +${pct(tier.crimeBoostPct)}% de réussite sur .crime`);
    return lines;
}

function tierMenuText() {
    return Object.entries(TIERS).map(([key, t]) =>
        `│ *.premium acheter ${key}* — ${fmt(t.price)} ${COIN} (${t.days} jours)\n` +
        benefitsLines(t).map(b => `│    ▫️ ${b}`).join('\n')
    ).join('\n');
}

async function premiumCommand(sock, chatId, msg, senderId, args = []) {
    try {
        const sub = (args[0] || '').toLowerCase();
        const data = loadPremium();
        const entry = data[senderId];
        const active = !!(entry && entry.expiresAt > Date.now());

        if (sub === 'acheter' || sub === 'buy') {
            const tierKey = String(args[1] || '').replace(/[^0-9]/g, '');
            const tier = TIERS[tierKey];

            if (!tier) {
                await sock.sendMessage(chatId, {
                    text: `🎩 Précisez une durée valide, Monsieur :\n\n${tierMenuText()}`
                }, { quoted: msg });
                return;
            }

            const u = getUser(senderId);
            if (u.coins < tier.price) {
                await sock.sendMessage(chatId, {
                    text: `🎩 Il vous faut *${fmt(tier.price)} ${COIN}* pour ce palier Premium, Monsieur. Vous n'avez que ${fmt(u.coins)} ${COIN}.`
                }, { quoted: msg });
                return;
            }

            u.coins -= tier.price;
            setUser(senderId, u);

            const base = active ? entry.expiresAt : Date.now();
            data[senderId] = {
                expiresAt: base + tier.days * 24 * 60 * 60 * 1000,
                dailyBonusPct: tier.dailyBonusPct,
                travailBonusPct: tier.travailBonusPct,
                coffreBonusPct: tier.coffreBonusPct,
                cooldownReductionPct: tier.cooldownReductionPct,
                crimeBoostPct: tier.crimeBoostPct,
                volBoostPct: tier.volBoostPct,
                hackBoostPct: tier.hackBoostPct,
            };
            savePremium(data);

            const newExpiry = new Date(data[senderId].expiresAt).toLocaleDateString('fr-FR');
            await sock.sendMessage(chatId, {
                text: `🎩 *Bienvenue parmi les membres Premium de la Maison VALENHART* 👑\n\n` +
                      `│ 📦 *Palier :* ${tier.days} jours\n` +
                      `│ 💸 *Coût :* ${fmt(tier.price)} ${COIN}\n` +
                      `│ 📅 *Valable jusqu'au :* ${newExpiry}\n` +
                      `│ 🎁 *Avantages :*\n` +
                      benefitsLines(tier).map(b => `│    ▫️ ${b}`).join('\n') + `\n\n` +
                      `> _"Un service irréprochable, désormais à votre disposition."_ — Alfred 🎩`,
                mentions: [senderId]
            }, { quoted: msg });
            return;
        }

        // .premium seul -> afficher le statut actuel
        if (active) {
            const expiry = new Date(entry.expiresAt).toLocaleDateString('fr-FR');
            const currentTier = { dailyBonusPct: entry.dailyBonusPct || 0, travailBonusPct: entry.travailBonusPct || 0, coffreBonusPct: entry.coffreBonusPct || 0, cooldownReductionPct: entry.cooldownReductionPct || 0, crimeBoostPct: entry.crimeBoostPct || 0, volBoostPct: entry.volBoostPct || 0, hackBoostPct: entry.hackBoostPct || 0 };
            await sock.sendMessage(chatId, {
                text: `👑 *Statut Premium — Maison VALENHART*\n\n` +
                      `│ ✅ Actif jusqu'au *${expiry}*\n` +
                      `│ 🎁 *Avantages actifs :*\n` +
                      benefitsLines(currentTier).map(b => `│    ▫️ ${b}`).join('\n') + `\n\n` +
                      `> Tapez *.premium acheter <7|30>* pour prolonger, Monsieur :\n${tierMenuText()}`
            }, { quoted: msg });
        } else {
            await sock.sendMessage(chatId, {
                text: `👑 *Statut Premium — Maison VALENHART*\n\n` +
                      `│ ❌ Vous n'êtes pas encore Premium\n\n` +
                      `${tierMenuText()}\n\n` +
                      `> Tapez *.premium acheter <7|30>* pour rejoindre, Monsieur.`
            }, { quoted: msg });
        }
    } catch (err) {
        console.error('Premium command error:', err.message);
    }
}

module.exports = { premiumCommand, isPremium, getPremiumEntry };
