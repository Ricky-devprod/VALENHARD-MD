/**
 * 💰 ECONOMY SYSTEM — MAISON VALENHART
 * Commandes: .solde .daily .roulette .crime .travail .vol .pari .mines .duel .banque .transfert .rich
 */

const fs = require('fs');
const path = require('path');
const { logCrimeAction, exposeAndPunish } = require('./crimeLedger');
const { normalizeJid } = require('../lib/normalizeJid');

const walletPath = path.join(__dirname, '..', 'data', 'wallet.json');

// ─── Storage ──────────────────────────────────────────────────────────────────
function loadWallet() {
    if (fs.existsSync(walletPath)) {
        try { return JSON.parse(fs.readFileSync(walletPath)); } catch {}
    }
    return {};
}
function saveWallet(data) {
    fs.writeFileSync(walletPath, JSON.stringify(data, null, 2));
}

function getUser(userId) {
    const data = loadWallet();
    if (!data[userId]) {
        data[userId] = { coins: 500, bank: 0, lastDaily: 0, lastWork: 0, lastCrime: 0, lastRob: 0, lastHack: 0, streak: 0 };
        saveWallet(data);
    }
    return data[userId];
}
function setUser(userId, userData) {
    const data = loadWallet();
    data[userId] = userData;
    saveWallet(data);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const COIN = '🪙';
const now = () => Date.now();
const elapsed = (ts) => now() - ts;
const fmt = (n) => Number(n).toLocaleString('fr-FR');

// Statut Premium — lu directement ici (plutôt que require('./premium')) pour éviter une
// dépendance circulaire : premium.js a lui-même besoin de getUser/setUser/fmt d'ici.
const premiumPath = path.join(__dirname, '..', 'data', 'premium.json');
function getPremiumEntry(userId) {
    try {
        const data = JSON.parse(fs.readFileSync(premiumPath));
        if (Array.isArray(data)) return null; // ancien format (inutilisé), ignoré
        const entry = data[userId];
        return (entry && entry.expiresAt > now()) ? entry : null;
    } catch { return null; }
}

function header(title) {
    return `┏━━━━━━━━━━━━━━━━━━━━━━━┓\n┃  ${COIN}  *${title}*  ❄️\n┗━━━━━━━━━━━━━━━━━━━━━━━┛\n`;
}

function cooldownMsg(ms, label) {
    const s = Math.ceil(ms / 1000);
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    if (h > 0) return `⏳ Attendez encore *${h}h ${m % 60}min*, Monsieur.`;
    if (m > 0) return `⏳ Attendez encore *${m}min ${s % 60}s*, Monsieur.`;
    return `⏳ Attendez encore *${s}s*, Monsieur.`;
}

// ═══════════════════════════════════════════════════════════════════════════
// SUSPENSION DE COMPTE — déclenchée par un .crime, .vol ou .hack raté.
// Le compte ET le portefeuille sont gelés : toute commande d'argent
// (banque, prêt, crime, vol, hack) est bloquée jusqu'à la levée.
//
// BUG CORRIGÉ : .hack normalisait le JID avec sa propre fonction locale, qui
// force le domaine en "@s.whatsapp.net" — ce qui casse silencieusement les
// comptes @lid (de plus en plus courants sur WhatsApp) puisqu'ils ne
// correspondent alors plus jamais à leur véritable identité utilisée
// partout ailleurs (getUser/setUser, le verrou global dans main.js, etc.).
// On utilise maintenant la normalisation PARTAGÉE (lib/normalizeJid.js),
// qui retire le suffixe ":device" tout en conservant le VRAI domaine
// (@s.whatsapp.net ou @lid) — la même utilisée par main.js pour tout le
// reste, garantissant que tout le monde retombe enfin sur la même clé.
function isSuspended(userId) {
    const uid = normalizeJid(userId);
    const u = getUser(uid);
    if (u.suspendedUntil && u.suspendedUntil > now()) {
        return { suspended: true, until: u.suspendedUntil, reason: u.suspendReason || 'activité illégale' };
    }
    return { suspended: false };
}

function suspendUser(userId, durationMs, reason) {
    const uid = normalizeJid(userId);
    const u = getUser(uid);
    u.suspendedUntil = now() + durationMs;
    u.suspendReason = reason;
    setUser(uid, u);
}

// Renvoie le texte de blocage si le compte est suspendu, sinon null.
function suspendMsgIfBlocked(userId) {
    const check = isSuspended(userId);
    if (!check.suspended) return null;
    const uid = normalizeJid(userId);
    const remaining = check.until - now();
    const h = Math.floor(remaining / 3600000);
    const m = Math.floor((remaining % 3600000) / 60000);
    return (
        header('🚫 COMPTE SUSPENDU') +
        `╭────〔 ⛔ ACCÈS BLOQUÉ 〕────\n` +
        `│ 👤 @${uid.split('@')[0]}\n│\n` +
        `│ 📋 *Motif :* ${check.reason}\n` +
        `│ ⏳ *Suspendu pour encore :* ${h}h ${m}min\n` +
        `│\n` +
        `│ 🔒 Compte, portefeuille ET carte d'identité\n` +
        `│    (accès au bot) bloqués jusqu'à la levée.\n` +
        `╰──────────────────────────\n\n` +
        `> _"La Maison ne traite plus avec vous pour l'instant, Monsieur."_ 🎩`
    );
}

// Durées de suspension par gravité de l'infraction ratée
const SUSPEND_DURATIONS = {
    crime: { ms: 8 * 60 * 60 * 1000, reason: 'Crime raté — repéré par la police locale' },
    vol: { ms: 16 * 60 * 60 * 1000, reason: 'Vol à la tire raté — identifié par la victime' },
    hackFail: { ms: 24 * 60 * 60 * 1000, reason: 'Intrusion tracée par la cybersécurité' },
    hackCounter: { ms: 24 * 60 * 60 * 1000, reason: 'Sécurité compromise lors d\'une contre-attaque' },
};

// ═══════════════════════════════════════════════════════════════════════════
// PRÊT BANCAIRE — .pret <montant> | .pret rembourser <montant> | .pret info
// Non remboursé à temps (48h) → 30% du MONTANT DU PRÊT est prélevé en guise
// d'intérêts (et non 30% de la fortune totale) — l'amende grossit donc
// naturellement avec la somme empruntée, un petit prêt coûte peu, un prêt
// de plusieurs millions coûte cher.
// ═══════════════════════════════════════════════════════════════════════════
const LOAN_CAP = 5_000_000;
const LOAN_DURATION_MS = 48 * 60 * 60 * 1000; // 48h pour rembourser
const LOAN_PENALTY_PCT = 0.30;

// Vérifie et applique la pénalité si un prêt est arrivé à échéance sans être
// remboursé. Appelé de façon "paresseuse" (pas de cron) à chaque .solde,
// .banque ou .pret — le prélèvement a donc lieu à la prochaine interaction
// suivant l'échéance, pas exactement à la seconde près.
function checkLoanPenalty(userId) {
    const u = getUser(userId);
    if (u.loan && !u.loan.penaltyApplied && u.loan.dueAt < now()) {
        // 30% du MONTANT DU PRÊT restant dû — pas de la fortune totale —
        // donc l'amende grossit avec la somme empruntée, pas avec une
        // richesse par ailleurs sans rapport avec ce prêt précis.
        const penalty = Math.floor(u.loan.amount * LOAN_PENALTY_PCT);
        const fromWallet = Math.min(u.coins, penalty);
        u.coins -= fromWallet;
        const remaining = penalty - fromWallet;
        if (remaining > 0) u.bank = Math.max(0, u.bank - remaining);
        u.loan = null; // dette soldée de force par la pénalité
        setUser(userId, u);
        return { applied: true, penalty };
    }
    return { applied: false };
}

function loanPenaltyNotice(result) {
    if (!result.applied) return '';
    return (
        header('⚠️ PRÊT NON REMBOURSÉ') +
        `╭────〔 💸 PÉNALITÉ 〕────\n` +
        `│ Votre prêt n'a pas été remboursé à temps.\n` +
        `│ 📉 *Intérêts prélevés (30% du prêt) :* -${fmt(result.penalty)} ${COIN}\n` +
        `│ La dette est désormais soldée.\n` +
        `╰──────────────────────────\n\n` +
        `> _"Un retard se paie toujours, Monsieur."_ 🎩\n\n`
    );
}

async function pretCommand(sock, chatId, msg, senderId, args) {
    const susp = suspendMsgIfBlocked(senderId);
    if (susp) return await sock.sendMessage(chatId, { text: susp, mentions: [senderId] }, { quoted: msg });

    const penaltyResult = checkLoanPenalty(senderId);
    const penaltyText = loanPenaltyNotice(penaltyResult);

    const sub = args[0]?.toLowerCase();
    const u = getUser(senderId);
    getOrCreateAccountNumber(u); // résolu AVANT tout setUser, pour être bien persisté

    // ── .pret rembourser <montant> ──
    if (sub === 'rembourser' || sub === 'remb') {
        if (!u.loan) {
            return await sock.sendMessage(chatId, {
                text: penaltyText + `🎩 Vous n'avez aucun prêt en cours, Monsieur.`
            }, { quoted: msg });
        }
        const montant = parseInt(args[1]);
        if (!montant || isNaN(montant) || montant <= 0) {
            return await sock.sendMessage(chatId, {
                text: penaltyText + `🎩 Usage : *.pret rembourser <montant>*`
            }, { quoted: msg });
        }
        if (montant > u.coins) {
            return await sock.sendMessage(chatId, {
                text: penaltyText + `🎩 Portefeuille insuffisant. Vous avez *${fmt(u.coins)} ${COIN}*.`
            }, { quoted: msg });
        }

        const walletAvant = u.coins, bankAvant = u.bank;
        const remb = Math.min(montant, u.loan.amount);
        u.coins -= remb;
        u.loan.amount -= remb;
        const solde = u.loan.amount <= 0;
        if (solde) u.loan = null;
        setUser(senderId, u);

        const statement = await buildBankStatement(sock, chatId, senderId, {
            opType: 'remboursement', montant: remb,
            walletAvant, walletApres: u.coins, bankAvant, bankApres: u.bank, u
        });

        return await sock.sendMessage(chatId, {
            text:
                penaltyText + statement +
                (solde ? `\n\n🎉 *Prêt intégralement soldé, Monsieur !*` : `\n\n📋 *Reste dû sur le prêt :* ${fmt(u.loan.amount)} ${COIN}`),
            mentions: [senderId]
        }, { quoted: msg });
    }

    // ── .pret info ──
    if (sub === 'info' || sub === 'solde') {
        if (!u.loan) {
            return await sock.sendMessage(chatId, {
                text: penaltyText + `🎩 Vous n'avez aucun prêt en cours, Monsieur.\n\n_Pour en demander un : *.pret <montant>* (max ${fmt(LOAN_CAP)} ${COIN})_`
            }, { quoted: msg });
        }
        const remaining = u.loan.dueAt - now();
        const h = Math.max(0, Math.floor(remaining / 3600000));
        const m = Math.max(0, Math.floor((remaining % 3600000) / 60000));
        return await sock.sendMessage(chatId, {
            text:
                penaltyText +
                header('🏦 PRÊT EN COURS') +
                `╭────〔 ✦ DETTE 〕────\n` +
                `│ 👤 @${senderId.split('@')[0]}\n` +
                `│ 📋 *Montant dû :* ${fmt(u.loan.amount)} ${COIN}\n` +
                `│ ⏳ *Échéance dans :* ${h}h ${m}min\n` +
                `│ ⚠️ *Pénalité si retard :* 30% du montant du prêt\n` +
                `╰──────────────────────────`,
            mentions: [senderId]
        }, { quoted: msg });
    }

    // ── .pret <montant> — nouvelle demande ──
    const montant = parseInt(sub);
    if (!montant || isNaN(montant) || montant <= 0) {
        return await sock.sendMessage(chatId, {
            text:
                penaltyText +
                `🎩 *Prêt bancaire — Maison VALENHART*\n\n` +
                `• *.pret <montant>* — demander un prêt (max ${fmt(LOAN_CAP)} ${COIN})\n` +
                `• *.pret rembourser <montant>* — rembourser\n` +
                `• *.pret info* — voir votre dette en cours\n\n` +
                `⚠️ _Non remboursé sous 48h → 30% du prêt sera prélevé sur votre solde._`
        }, { quoted: msg });
    }
    if (u.loan) {
        return await sock.sendMessage(chatId, {
            text: penaltyText + `🎩 Vous avez déjà un prêt en cours, Monsieur. Remboursez-le d'abord : *.pret info*`
        }, { quoted: msg });
    }
    if (montant > LOAN_CAP) {
        return await sock.sendMessage(chatId, {
            text: penaltyText + `🎩 Le prêt maximal autorisé est de *${fmt(LOAN_CAP)} ${COIN}*, Monsieur.`
        }, { quoted: msg });
    }

    const walletAvant = u.coins, bankAvant = u.bank;
    u.coins += montant;
    u.loan = { amount: montant, dueAt: now() + LOAN_DURATION_MS, penaltyApplied: false };
    setUser(senderId, u);

    const statement = await buildBankStatement(sock, chatId, senderId, {
        opType: 'pret', montant, walletAvant, walletApres: u.coins, bankAvant, bankApres: u.bank, u
    });

    await sock.sendMessage(chatId, {
        text:
            penaltyText + statement +
            `\n\n⏳ *À rembourser sous 48h* — sinon -30% du montant emprunté en intérêts.\n` +
            `> _"La confiance de la Maison a un prix, Monsieur."_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════════════════
// RELEVÉ BANCAIRE — gabarit "vraie banque" utilisé par dépôt/retrait/prêt
// ═══════════════════════════════════════════════════════════════════════════
function getOrCreateAccountNumber(u) {
    if (!u.accountNumber) {
        u.accountNumber = String(Math.floor(1_000_000_000 + Math.random() * 9_000_000_000));
    }
    return u.accountNumber;
}

// Identité client — reprend le nom/ID de la carte .register si le membre en
// a une (dans la Communauté de ce groupe), sinon "Non inscrit".
async function getClientIdentity(sock, chatId, senderId) {
    try {
        const { getScopeInfo } = require('./register');
        const scope = await getScopeInfo(sock, chatId);
        const regPath = path.join(__dirname, '..', 'data', 'registrations.json');
        const db = JSON.parse(fs.readFileSync(regPath, 'utf8'));
        const rec = db[`${scope.scopeId}::${senderId}`];
        if (rec) {
            const parts = rec.name.trim().split(/\s+/);
            return { prenom: parts[0] || rec.name, nom: parts.slice(1).join(' ') || '—', id: `#${rec.idNumber}` };
        }
    } catch {}
    return { prenom: '—', nom: '—', id: 'Non inscrit (.register)' };
}

// opType: 'depot' | 'retrait' | 'transfert' | 'pret' | 'remboursement'
function buildBankStatementSync(identity, numCompte, { opType, montant, walletAvant, walletApres, bankAvant, bankApres }) {
    const dateStr = new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
    const totalApres = walletApres + bankApres;

    // Les 5 lignes du gabarit original (Dépôt/Retrait/Transfert + Prêt/Remb.
    // ajoutés pour couvrir .pret) — seule celle de l'opération en cours est
    // remplie, les autres restent à "—" comme des cases vides du gabarit.
    const opLignes = {
        depot:         `+ ${fmt(montant)} ${COIN}`,
        retrait:       `− ${fmt(montant)} ${COIN}`,
        transfert:     `${fmt(montant)} ${COIN}`,
        pret:          `+ ${fmt(montant)} ${COIN}`,
        remboursement: `− ${fmt(montant)} ${COIN}`,
    };
    const opLabelsHist = {
        depot: 'Dépôt', retrait: 'Retrait', transfert: 'Transfert',
        pret: 'Prêt accordé', remboursement: 'Remboursement prêt',
    };
    const val = (key) => (opType === key ? opLignes[key] : '—');

    return (
        `╔═══════════════════════════════════════╗\n` +
        `║  𝐌𝐀𝐈𝐒𝐎𝐍 𝐕𝐀𝐋𝐄𝐍𝐇𝐀𝐑𝐓 𝐁𝐀𝐍𝐊\n` +
        `║\n` +
        `║  👤 𝐂𝐋𝐈𝐄𝐍𝐓\n` +
        `║  Nom        : ${identity.nom}\n` +
        `║  Prénom     : ${identity.prenom}\n` +
        `║  ID         : ${identity.id}\n` +
        `║\n` +
        `║  💳 𝐂𝐎𝐌𝐏𝐓𝐄\n` +
        `║  Type       : Compte courant\n` +
        `║  N° compte  : ${numCompte}\n` +
        `║  Solde      : ${fmt(totalApres)} ${COIN}\n` +
        `║  Portefeuille : ${fmt(walletApres)} ${COIN}\n` +
        `║  Banque       : ${fmt(bankApres)} ${COIN}\n` +
        `║  Statut     : 🟢 Actif\n` +
        `║\n` +
        `║  💰 𝐎𝐏É𝐑𝐀𝐓𝐈𝐎𝐍𝐒\n` +
        `║  Dépôt      : ${val('depot')}\n` +
        `║  Retrait    : ${val('retrait')}\n` +
        `║  Transfert  : ${val('transfert')}\n` +
        `║  Prêt       : ${val('pret')}\n` +
        `║  Remb. prêt : ${val('remboursement')}\n` +
        `║  Solde      : ${fmt(totalApres)} ${COIN}\n` +
        `║\n` +
        `║  📋 𝐇𝐈𝐒𝐓𝐎𝐑𝐈𝐐𝐔𝐄\n` +
        `║  Date       : ${dateStr}\n` +
        `║  Opération  : ${opLabelsHist[opType] || opType}\n` +
        `║  Montant    : ${fmt(montant)} ${COIN}\n` +
        `║  Solde      : ${fmt(totalApres)} ${COIN}\n` +
        `║    𝑺𝑰𝑮𝑵𝑨𝑻𝑼𝑹𝑬 𝑨𝑳𝑭𝑹𝑬𝑫 🎩\n` +
        `╚═══════════════════════════════════════╝`
    );
}

// Wrapper async : résout l'identité (registre communautaire) + le n° de
// compte (persisté sur l'objet utilisateur — l'appelant doit avoir déjà fait
// getOrCreateAccountNumber(u) AVANT son propre setUser, sinon le numéro
// généré ici ne serait jamais sauvegardé).
async function buildBankStatement(sock, chatId, senderId, { opType, montant, walletAvant, walletApres, bankAvant, bankApres, u }) {
    const identity = await getClientIdentity(sock, chatId, senderId);
    const numCompte = getOrCreateAccountNumber(u);
    return buildBankStatementSync(identity, numCompte, { opType, montant, walletAvant, walletApres, bankAvant, bankApres });
}

// ─── .solde ───────────────────────────────────────────────────────────────────
async function soldeCommand(sock, chatId, msg, senderId) {
    const u = getUser(senderId);
    const total = u.coins + u.bank;
    const premiumBadge = getPremiumEntry(senderId) ? ' 👑' : '';
    await sock.sendMessage(chatId, {
        text:
            header('COFFRE PERSONNEL') +
            `╭────〔 ✦ FINANCES 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}${premiumBadge}\n` +
            `│\n` +
            `│ 👝 *Portefeuille :* ${fmt(u.coins)} ${COIN}\n` +
            `│ 🏦 *Banque :* ${fmt(u.bank)} ${COIN}\n` +
            `│ 💰 *Fortune totale :* ${fmt(total)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"La richesse se construit avec patience,_\n> _Monsieur."_ — *Alfred* 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .daily ───────────────────────────────────────────────────────────────────
async function dailyCommand(sock, chatId, msg, senderId) {
    const BASE_COOLDOWN = 20 * 60 * 60 * 1000; // 20h
    const premiumEntry = getPremiumEntry(senderId);
    const cooldownReduction = premiumEntry ? (premiumEntry.cooldownReductionPct || 0) : 0;
    const COOLDOWN = Math.round(BASE_COOLDOWN * (1 - cooldownReduction));

    const u = getUser(senderId);
    const diff = elapsed(u.lastDaily);

    if (diff < COOLDOWN) {
        return await sock.sendMessage(chatId, {
            text: `🎩 *Récompense journalière*\n\n${cooldownMsg(COOLDOWN - diff)}\n\n> La Maison VALENHART n'est pas une fontaine, Monsieur.`
        }, { quoted: msg });
    }

    // Streak bonus
    const yesterday = elapsed(u.lastDaily) < 44 * 60 * 60 * 1000;
    u.streak = yesterday ? (u.streak || 0) + 1 : 1;
    const streakBonus = Math.min(u.streak * 50, 500);
    const base = 300 + Math.floor(Math.random() * 200); // 300–500
    const premiumPct = premiumEntry ? (premiumEntry.dailyBonusPct || 0) : 0;
    const premiumBonus = premiumEntry ? Math.round((base + streakBonus) * premiumPct) : 0;
    const total = base + streakBonus + premiumBonus;

    u.coins += total;
    u.lastDaily = now();
    setUser(senderId, u);

    const premiumLine = premiumEntry ? `│ 👑 *Bonus Premium (+${Math.round(premiumPct * 100)}%) :* +${fmt(premiumBonus)} ${COIN}\n` : '';

    await sock.sendMessage(chatId, {
        text:
            header('RÉCOMPENSE JOURNALIÈRE') +
            `╭────〔 ✦ GAINS 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n` +
            `│\n` +
            `│ 🎁 *Récompense :* +${fmt(base)} ${COIN}\n` +
            `│ 🔥 *Bonus streak (×${u.streak}) :* +${fmt(streakBonus)} ${COIN}\n` +
            premiumLine +
            `│ ✨ *Total reçu :* +${fmt(total)} ${COIN}\n` +
            `│\n` +
            `│ 👝 *Nouveau solde :* ${fmt(u.coins)} ${COIN}\n` +
            `│ 📅 *Streak :* ${u.streak} jour(s) consécutif(s)\n` +
            `╰──────────────────────────\n\n` +
            `> _"La régularité est la marque des grands,_\n> _Monsieur."_ — *Alfred* 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .roulette ────────────────────────────────────────────────────────────────
async function rouletteCommand(sock, chatId, msg, senderId, args) {
    const u = getUser(senderId);
    const input = args[0];
    let mise;

    if (input === 'tout' || input === 'all') mise = u.coins;
    else mise = parseInt(input);

    if (!mise || isNaN(mise) || mise <= 0) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Usage: *.roulette <montant|tout>*\nEx: .roulette 200 ou .roulette tout`
        }, { quoted: msg });
    }
    if (mise > u.coins) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Vous n'avez que *${fmt(u.coins)} ${COIN}* en poche, Monsieur.`
        }, { quoted: msg });
    }

    const roll = Math.floor(Math.random() * 37); // 0–36
    const color = roll === 0 ? '⬜' : roll % 2 === 0 ? '🔴' : '⚫';
    const win = Math.random() < 0.47; // légère edge pour la maison
    const gain = win ? mise : -mise;
    u.coins += gain;
    setUser(senderId, u);

    await sock.sendMessage(chatId, {
        text:
            header('🎰 ROULETTE VALENHART') +
            `╭────〔 ✦ RÉSULTAT 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n` +
            `│\n` +
            `│ 🎯 *Numéro sorti :* ${color} ${roll}\n` +
            `│ 💸 *Mise :* ${fmt(mise)} ${COIN}\n` +
            `│ ${win ? '🏆 *Résultat :* GAGNÉ !' : '💔 *Résultat :* PERDU'}\n` +
            `│ ${win ? `✅ *Gain :* +${fmt(mise)}` : `❌ *Perte :* -${fmt(mise)}`} ${COIN}\n` +
            `│\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"${win ? 'La fortune sourit aux audacieux.' : 'La Maison reprend toujours ce qu\'elle a donné.'}"_\n> — *Alfred* 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .travail ─────────────────────────────────────────────────────────────────
// ─── Carrière .travail — postes persistants avec paliers, niveaux et promotions ───
const CAREER_TIERS = [
    { label: 'Débutant', jobs: [
        { name: 'Artisan du manoir', gain: [80, 200] },
        { name: 'Cuisinier royal', gain: [90, 220] },
        { name: 'Butler de la Maison', gain: [100, 250] },
        { name: 'Garde du manoir', gain: [120, 280] },
    ]},
    { label: 'Confirmé', jobs: [
        { name: 'Messager discret', gain: [150, 350] },
        { name: 'Comptable de la Maison', gain: [200, 400] },
    ]},
    { label: 'Expert', jobs: [
        { name: 'Négociant en armes', gain: [250, 500] },
        { name: 'Espion du Maître', gain: [300, 600] },
    ]},
];
const MAX_LEVEL = 5;
const MAX_TIER = CAREER_TIERS.length;
const LEVEL_XP_NEEDED = { 1: 5, 2: 8, 3: 13, 4: 20 }; // XP pour passer du niveau N à N+1
const LEVEL_BONUS_PCT = { 1: 0, 2: 0.08, 3: 0.16, 4: 0.24, 5: 0.32 }; // ancienneté = salaire en hausse

function pickJob(tier) {
    const jobs = CAREER_TIERS[tier - 1].jobs;
    return jobs[Math.floor(Math.random() * jobs.length)];
}
function currentJobDef(u) {
    const jobs = CAREER_TIERS[u.travail.tier - 1].jobs;
    return jobs.find(j => j.name === u.travail.jobName) || jobs[0];
}

async function travailCommand(sock, chatId, msg, senderId, args = []) {
    const sub = (args[0] || '').toLowerCase();
    const u = getUser(senderId);

    if (sub === 'statut' || sub === 'status') {
        if (!u.travail) {
            return await sock.sendMessage(chatId, {
                text: `🎩 Vous n'avez pas encore de poste, Monsieur. Tapez *.travail* pour débuter votre carrière.`
            }, { quoted: msg });
        }
        const tierInfo = CAREER_TIERS[u.travail.tier - 1];
        const xpNeeded = LEVEL_XP_NEEDED[u.travail.level];
        const xpLine = xpNeeded ? `${u.travail.xp}/${xpNeeded} XP vers le niveau ${u.travail.level + 1}` : `Niveau maximum de ce palier`;
        const promoLine = (u.travail.level >= MAX_LEVEL && u.travail.tier < MAX_TIER)
            ? `\n│ 🏅 Éligible à une promotion — tapez *.travail promotion*\n` : '';
        await sock.sendMessage(chatId, {
            text: `🎩 *Carrière — Maison VALENHART*\n\n` +
                  `│ 🏷️ *Poste :* ${u.travail.jobName}\n` +
                  `│ 📶 *Palier :* ${tierInfo.label} (${u.travail.tier}/${MAX_TIER})\n` +
                  `│ ⭐ *Niveau :* ${u.travail.level}/${MAX_LEVEL} (+${Math.round((LEVEL_BONUS_PCT[u.travail.level] || 0) * 100)}% de salaire)\n` +
                  `│ 📊 *Expérience :* ${xpLine}\n` +
                  promoLine
        }, { quoted: msg });
        return;
    }

    if (sub === 'choisir' || sub === 'choose') {
        if (u.travail) {
            return await sock.sendMessage(chatId, {
                text: `🎩 Vous avez déjà un poste, Monsieur (*${u.travail.jobName}*). Pour en changer, tapez d'abord *.travail demission*.`
            }, { quoted: msg });
        }
        const jobs = CAREER_TIERS[0].jobs;
        const choice = parseInt(args[1]);
        if (!choice || choice < 1 || choice > jobs.length) {
            const list = jobs.map((j, i) => `${i + 1}. *${j.name}* — ${fmt(j.gain[0])}-${fmt(j.gain[1])} ${COIN}`).join('\n');
            return await sock.sendMessage(chatId, {
                text: `🎩 Choisissez votre premier poste, Monsieur :\n\n${list}\n\n> Tapez *.travail choisir <numéro>*`
            }, { quoted: msg });
        }
        const job = jobs[choice - 1];
        u.travail = { tier: 1, jobName: job.name, level: 1, xp: 0 };
        setUser(senderId, u);
        await sock.sendMessage(chatId, {
            text: `🎩 Vous voilà *${job.name}*, Monsieur ! Tapez *.travail* pour votre première session.`,
            mentions: [senderId]
        }, { quoted: msg });
        return;
    }

    if (sub === 'demission' || sub === 'démission' || sub === 'quit') {
        if (!u.travail) {
            return await sock.sendMessage(chatId, {
                text: `🎩 Vous n'avez pas de poste à quitter, Monsieur.`
            }, { quoted: msg });
        }
        const oldJob = u.travail.jobName;
        u.travail = null;
        setUser(senderId, u);
        await sock.sendMessage(chatId, {
            text: `🎩 Vous démissionnez de votre poste de *${oldJob}*, Monsieur.\n\n> Tapez *.travail* quand vous serez prêt à reprendre du service — ailleurs.`
        }, { quoted: msg });
        return;
    }

    if (sub === 'promotion' || sub === 'promouvoir') {
        if (!u.travail) {
            return await sock.sendMessage(chatId, {
                text: `🎩 Vous n'avez pas encore de poste, Monsieur. Tapez *.travail* pour débuter votre carrière.`
            }, { quoted: msg });
        }
        if (u.travail.level < MAX_LEVEL) {
            return await sock.sendMessage(chatId, {
                text: `🎩 Il vous faut d'abord atteindre le niveau *${MAX_LEVEL}* dans votre poste actuel, Monsieur (actuellement niveau ${u.travail.level}).`
            }, { quoted: msg });
        }
        if (u.travail.tier >= MAX_TIER) {
            return await sock.sendMessage(chatId, {
                text: `🎩 Vous avez déjà atteint le sommet de votre carrière, Monsieur. Il n'y a plus rien au-dessus.`
            }, { quoted: msg });
        }
        const oldJob = u.travail.jobName;
        const newTier = u.travail.tier + 1;
        const jobs = CAREER_TIERS[newTier - 1].jobs;
        const choice = parseInt(args[1]);
        let newJob;
        if (args[1] && (!choice || choice < 1 || choice > jobs.length)) {
            const list = jobs.map((j, i) => `${i + 1}. *${j.name}* — ${fmt(j.gain[0])}-${fmt(j.gain[1])} ${COIN}`).join('\n');
            return await sock.sendMessage(chatId, {
                text: `🎩 Numéro invalide, Monsieur. Choisissez parmi :\n\n${list}\n\n> Tapez *.travail promotion <numéro>* — ou *.travail promotion* seul pour un poste au hasard.`
            }, { quoted: msg });
        }
        newJob = choice ? jobs[choice - 1] : pickJob(newTier);
        u.travail = { tier: newTier, jobName: newJob.name, level: 1, xp: 0 };
        setUser(senderId, u);
        await sock.sendMessage(chatId, {
            text: `🎩 *Promotion — Maison VALENHART* 🏅\n\n` +
                  `De *${oldJob}* à *${newJob.name}* (palier ${CAREER_TIERS[newTier - 1].label}) !\n\n` +
                  `> _"Vos efforts sont enfin reconnus, Monsieur."_ — Alfred 🎩`,
            mentions: [senderId]
        }, { quoted: msg });
        return;
    }

    // ── .travail seul : une session de travail ──
    if (!u.travail) {
        const jobs = CAREER_TIERS[0].jobs;
        const list = jobs.map((j, i) => `${i + 1}. *${j.name}* — ${fmt(j.gain[0])}-${fmt(j.gain[1])} ${COIN}`).join('\n');
        return await sock.sendMessage(chatId, {
            text: `🎩 Vous n'avez pas encore de poste, Monsieur. Choisissez-en un :\n\n${list}\n\n> Tapez *.travail choisir <numéro>*`
        }, { quoted: msg });
    }

    const BASE_COOLDOWN = 2 * 60 * 60 * 1000; // 2h
    const premiumEntry = getPremiumEntry(senderId);
    const cooldownReduction = premiumEntry ? (premiumEntry.cooldownReductionPct || 0) : 0;
    const COOLDOWN = Math.round(BASE_COOLDOWN * (1 - cooldownReduction));

    const diff = elapsed(u.lastWork);
    if (diff < COOLDOWN) {
        return await sock.sendMessage(chatId, {
            text: `🎩 *Travail*\n\n${cooldownMsg(COOLDOWN - diff)}\n\n> Même les meilleurs serviteurs ont besoin de repos.`
        }, { quoted: msg });
    }

    const job = currentJobDef(u);
    let gain = Math.floor(Math.random() * (job.gain[1] - job.gain[0] + 1)) + job.gain[0];
    const levelPct = LEVEL_BONUS_PCT[u.travail.level] || 0;
    const levelBonus = Math.round(gain * levelPct);
    gain += levelBonus;
    const premiumPct = premiumEntry ? (premiumEntry.travailBonusPct || 0) : 0;
    const premiumBonus = premiumEntry ? Math.round(gain * premiumPct) : 0;
    gain += premiumBonus;


    u.coins += gain;
    u.lastWork = now();

    // Expérience et niveau
    u.travail.xp += 1;
    let leveledUp = false;
    const xpNeeded = LEVEL_XP_NEEDED[u.travail.level];
    if (xpNeeded && u.travail.xp >= xpNeeded && u.travail.level < MAX_LEVEL) {
        u.travail.level += 1;
        u.travail.xp = 0;
        leveledUp = true;
    }
    const promotionReady = u.travail.level >= MAX_LEVEL && u.travail.tier < MAX_TIER;

    setUser(senderId, u);

    const premiumLine = premiumEntry ? `│ 👑 *Bonus Premium (+${Math.round(premiumPct * 100)}%) inclus*\n` : '';
    const levelLine = levelBonus > 0 ? ` (dont +${fmt(levelBonus)} ${COIN} d'ancienneté)` : '';
    const xpLine = xpNeeded ? `│ 📊 *Expérience :* ${u.travail.xp}/${xpNeeded} vers le niveau ${u.travail.level + 1}\n` : '';
    const levelUpLine = leveledUp ? `│ 🎉 *Augmentation ! Vous passez au niveau ${u.travail.level}* (+${Math.round((LEVEL_BONUS_PCT[u.travail.level] || 0) * 100)}% désormais)\n` : '';
    const promoLine = promotionReady ? `│ 🏅 *Niveau maximum atteint — tapez .travail promotion, Monsieur*\n` : '';
    const quote = leveledUp
        ? `> _"Votre travail acharné n'est pas passé inaperçu, Monsieur."_ — *Alfred* 🎩`
        : `> _"Un bon serviteur est toujours récompensé,_\n> _Monsieur."_ — *Alfred* 🎩`;

    await sock.sendMessage(chatId, {
        text:
            header('💼 TRAVAIL') +
            `╭────〔 ✦ MISSION 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n` +
            `│\n` +
            `│ 🏷️ *Poste :* ${job.name} (Niveau ${u.travail.level})\n` +
            `│ ✅ *Mission accomplie !*\n` +
            `│ 💵 *Salaire :* +${fmt(gain)} ${COIN}${levelLine}\n` +
            premiumLine +
            xpLine +
            levelUpLine +
            promoLine +
            `│\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            quote,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .crime ───────────────────────────────────────────────────────────────────
const CRIMES = [
    { name: 'contrefaçon de pièces', win: [400, 900], fine: [200, 500] },
    { name: 'trafic de fourrure', win: [500, 1200], fine: [300, 700] },
    { name: 'cambriolage du voisin', win: [300, 800], fine: [150, 400] },
    { name: 'vente de faux tableaux', win: [600, 1400], fine: [400, 900] },
    { name: 'piratage de la bourse', win: [800, 2000], fine: [500, 1200] },
    { name: 'vol de carrosse', win: [350, 750], fine: [200, 500] },
];

async function crimeCommand(sock, chatId, msg, senderId) {
    const susp = suspendMsgIfBlocked(senderId);
    if (susp) return await sock.sendMessage(chatId, { text: susp, mentions: [senderId] }, { quoted: msg });

    const COOLDOWN = 4 * 60 * 60 * 1000; // 4h
    const u = getUser(senderId);
    const diff = elapsed(u.lastCrime);

    if (diff < COOLDOWN) {
        return await sock.sendMessage(chatId, {
            text: `🎩 *Crime*\n\n${cooldownMsg(COOLDOWN - diff)}\n\n> La police vous surveille encore, Monsieur.`
        }, { quoted: msg });
    }

    const crime = CRIMES[Math.floor(Math.random() * CRIMES.length)];
    const premiumEntry = getPremiumEntry(senderId);
    const crimeBoost = premiumEntry ? (premiumEntry.crimeBoostPct || 0) : 0;
    const success = Math.random() < (0.55 + crimeBoost);
    let amount, result;

    if (success) {
        amount = Math.floor(Math.random() * (crime.win[1] - crime.win[0] + 1)) + crime.win[0];
        u.coins += amount;
        logCrimeAction(senderId, { type: 'crime', victim: null, amount, success: true });
        result = `✅ *Succès !* Vous avez réussi votre ${crime.name}.\n│ 💰 *Butin :* +${fmt(amount)} ${COIN}`;
    } else {
        amount = Math.floor(Math.random() * (crime.fine[1] - crime.fine[0] + 1)) + crime.fine[0];
        amount = Math.min(amount, u.coins);
        u.coins -= amount;
        logCrimeAction(senderId, { type: 'crime', victim: null, amount, success: false });
        const punish = await exposeAndPunish(sock, chatId, senderId,
            { baseMs: SUSPEND_DURATIONS.crime.ms, baseReason: SUSPEND_DURATIONS.crime.reason },
            { getUser, setUser, fmt, COIN, suspendUser }
        );
        const h = Math.floor(punish.suspensionMs / 3600000);
        result = `🚔 *Arrêté !* Votre ${crime.name} a échoué.\n│ 💸 *Amende :* -${fmt(amount)} ${COIN}\n│ 🚫 *Compte suspendu ${h}h*` +
            (punish.exposedCount > 0 ? `\n│ 🚨 *${punish.exposedCount} vol(s) passé(s) exposé(s) et remboursé(s) !*` : '');
    }

    u.lastCrime = now();
    setUser(senderId, u);

    await sock.sendMessage(chatId, {
        text:
            header('🦹 ACTIVITÉ CRIMINELLE') +
            `╭────〔 ✦ OPÉRATION 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n` +
            `│\n` +
            `│ 🎭 *Crime tenté :* ${crime.name}\n` +
            `│ ${result}\n` +
            `│\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"${success ? 'Alfred détourne pudiquement le regard...' : 'Alfred vous avait prévenu, Monsieur.'}"_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .vol @target ─────────────────────────────────────────────────────────────
async function volCommand(sock, chatId, msg, senderId, mentionedJid) {
    const susp = suspendMsgIfBlocked(senderId);
    if (susp) return await sock.sendMessage(chatId, { text: susp, mentions: [senderId] }, { quoted: msg });

    if (!mentionedJid || mentionedJid.length === 0) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Usage: *.vol @personne*\nTagguez votre cible, Monsieur.`
        }, { quoted: msg });
    }

    const targetId = mentionedJid[0];
    if (targetId === senderId) {
        return await sock.sendMessage(chatId, {
            text: `🎩 On ne se vole pas soi-même, Monsieur.`
        }, { quoted: msg });
    }

    const COOLDOWN = 6 * 60 * 60 * 1000;
    const robber = getUser(senderId);
    const diff = elapsed(robber.lastRob);

    if (diff < COOLDOWN) {
        return await sock.sendMessage(chatId, {
            text: `🎩 *Vol*\n\n${cooldownMsg(COOLDOWN - diff)}\n\n> Votre dernière victime est encore sur ses gardes.`
        }, { quoted: msg });
    }

    const target = getUser(targetId);
    if (target.coins < 100) {
        return await sock.sendMessage(chatId, {
            text: `🎩 @${targetId.split('@')[0]} est trop pauvre pour être volé, Monsieur. Cherchez une meilleure cible.`,
            mentions: [targetId]
        }, { quoted: msg });
    }

    const premiumEntry = getPremiumEntry(senderId);
    const volBoost = premiumEntry ? (premiumEntry.volBoostPct || 0) : 0;
    const success = Math.random() < (0.45 + volBoost);
    robber.lastRob = now();

    let resultText;
    if (success) {
        const stolen = Math.floor(target.coins * (0.1 + Math.random() * 0.2));
        robber.coins += stolen;
        target.coins -= stolen;
        setUser(targetId, target);
        logCrimeAction(senderId, { type: 'vol', victim: targetId, amount: stolen, success: true });
        resultText =
            `│ ✅ *Vol réussi !*\n` +
            `│ 💰 *Volé à @${targetId.split('@')[0]} :* ${fmt(stolen)} ${COIN}\n` +
            `│ 👝 *Votre solde :* ${fmt(robber.coins)} ${COIN}`;
    } else {
        const fine = Math.floor(robber.coins * 0.15);
        robber.coins = Math.max(0, robber.coins - fine);
        logCrimeAction(senderId, { type: 'vol', victim: targetId, amount: fine, success: false });
        const punish = await exposeAndPunish(sock, chatId, senderId,
            { baseMs: SUSPEND_DURATIONS.vol.ms, baseReason: SUSPEND_DURATIONS.vol.reason },
            { getUser, setUser, fmt, COIN, suspendUser }
        );
        const h = Math.floor(punish.suspensionMs / 3600000);
        resultText =
            `│ 🚔 *Pris en flagrant délit !*\n` +
            `│ 💸 *Amende :* -${fmt(fine)} ${COIN}\n` +
            `│ 🚫 *Compte suspendu ${h}h*\n` +
            `│ 👝 *Votre solde :* ${fmt(robber.coins)} ${COIN}` +
            (punish.exposedCount > 0 ? `\n│ 🚨 *${punish.exposedCount} vol(s) passé(s) exposé(s) et remboursé(s) !*` : '');
    }

    setUser(senderId, robber);

    await sock.sendMessage(chatId, {
        text:
            header('🥷 VOL À LA TIRE') +
            `╭────〔 ✦ CIBLE 〕────\n` +
            `│ 🦹 @${senderId.split('@')[0]}\n` +
            `│ 🎯 @${targetId.split('@')[0]}\n` +
            `│\n` +
            `│ ${resultText}\n` +
            `╰──────────────────────────\n\n` +
            `> _"${success ? 'Alfred est consterné, mais impressionné.' : 'La justice de la Maison est implacable.'}"_ 🎩`,
        mentions: [senderId, targetId]
    }, { quoted: msg });
}

// ─── .pari <montant> <pile|face> ─────────────────────────────────────────────
async function pariCommand(sock, chatId, msg, senderId, args) {
    const u = getUser(senderId);
    const mise = parseInt(args[0]);
    const choix = args[1]?.toLowerCase();

    if (!mise || isNaN(mise) || mise <= 0 || !['pile', 'face'].includes(choix)) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Usage: *.pari <montant> <pile|face>*\nEx: .pari 500 pile`
        }, { quoted: msg });
    }
    if (mise > u.coins) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Vous n'avez que *${fmt(u.coins)} ${COIN}*, Monsieur.`
        }, { quoted: msg });
    }

    const result = Math.random() < 0.5 ? 'pile' : 'face';
    const win = result === choix;
    u.coins += win ? mise : -mise;
    setUser(senderId, u);

    await sock.sendMessage(chatId, {
        text:
            header('🪙 PILE OU FACE') +
            `╭────〔 ✦ RÉSULTAT 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n` +
            `│\n` +
            `│ 🎯 *Votre choix :* ${choix}\n` +
            `│ 🪙 *Résultat :* ${result}\n` +
            `│ 💸 *Mise :* ${fmt(mise)} ${COIN}\n` +
            `│ ${win ? `🏆 *GAGNÉ !* +${fmt(mise)} ${COIN}` : `💔 *PERDU !* -${fmt(mise)} ${COIN}`}\n` +
            `│\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"${win ? 'La chance est avec vous ce soir, Monsieur.' : 'Le hasard est cruel, même pour les nobles.'}"_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .mines ───────────────────────────────────────────────────────────────────
async function minesCommand(sock, chatId, msg, senderId, args) {
    const u = getUser(senderId);
    const mise = parseInt(args[0]);

    if (!mise || isNaN(mise) || mise <= 0) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Usage: *.mines <montant>*\nChoisissez une case (1–9) dans la prochaine réponse.`
        }, { quoted: msg });
    }
    if (mise > u.coins) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Vous n'avez que *${fmt(u.coins)} ${COIN}*, Monsieur.`
        }, { quoted: msg });
    }

    // Simple auto-mines: 9 cases, 3 bombes, pick random
    const grid = Array(9).fill('💎');
    const bombs = new Set();
    while (bombs.size < 3) bombs.add(Math.floor(Math.random() * 9));
    bombs.forEach(i => grid[i] = '💣');

    const pick = Math.floor(Math.random() * 9);
    const hit = grid[pick] === '💣';

    const multiplier = hit ? 0 : [1.5, 2, 2.5, 3][Math.floor(Math.random() * 4)];
    const gain = hit ? -mise : Math.floor(mise * multiplier) - mise;
    u.coins += gain;
    setUser(senderId, u);

    // Reveal grid (hide unpicked safe tiles)
    const display = grid.map((v, i) => i === pick ? v : (v === '💣' && hit ? '💣' : '⬛'));

    await sock.sendMessage(chatId, {
        text:
            header('💎 MINES DE VALENHART') +
            `╭────〔 ✦ GRILLE 〕────\n` +
            `│ ${display.slice(0,3).join(' ')}  ${display.slice(3,6).join(' ')}  ${display.slice(6).join(' ')}\n` +
            `│\n` +
            `│ 👤 @${senderId.split('@')[0]}\n` +
            `│ 💸 *Mise :* ${fmt(mise)} ${COIN}\n` +
            `│ ${hit ? `💥 *BOMBE ! Perdu :* -${fmt(mise)} ${COIN}` : `💎 *SAFE ! ×${multiplier} → +${fmt(gain)} ${COIN}`}\n` +
            `│\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"${hit ? 'Même les mines les plus sûres réservent des surprises.' : 'Les joyaux de la Maison vous appartiennent, Monsieur.'}"_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .duel @target <montant> ──────────────────────────────────────────────────
async function duelCommand(sock, chatId, msg, senderId, mentionedJid, args) {
    if (!mentionedJid || mentionedJid.length === 0) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Usage: *.duel @personne <montant>*`
        }, { quoted: msg });
    }

    const targetId = mentionedJid[0];
    if (targetId === senderId) {
        return await sock.sendMessage(chatId, {
            text: `🎩 On ne se bat pas contre soi-même, Monsieur.`
        }, { quoted: msg });
    }

    const mise = parseInt(args.find(a => !a.includes('@') && !isNaN(parseInt(a))));
    if (!mise || isNaN(mise) || mise <= 0) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Usage: *.duel @personne <montant>*\nEx: .duel @Ali 500`
        }, { quoted: msg });
    }

    const challenger = getUser(senderId);
    const opponent = getUser(targetId);

    if (mise > challenger.coins) {
        return await sock.sendMessage(chatId, { text: `🎩 Vous n'avez pas assez de pièces, Monsieur.` }, { quoted: msg });
    }
    if (mise > opponent.coins) {
        return await sock.sendMessage(chatId, {
            text: `🎩 @${targetId.split('@')[0]} n'a pas assez de pièces pour ce duel.`,
            mentions: [targetId]
        }, { quoted: msg });
    }

    const challengerWins = Math.random() < 0.5;
    const winner = challengerWins ? senderId : targetId;
    const loser = challengerWins ? targetId : senderId;

    challenger.coins += challengerWins ? mise : -mise;
    opponent.coins += challengerWins ? -mise : mise;
    setUser(senderId, challenger);
    setUser(targetId, opponent);

    const attacks = [
        'une botte secrète foudroyante', 'un coup d\'estoc parfait',
        'une feinte magistrale', 'une attaque surprise au flambeau',
        'un désarmement éclair', 'une prise de judo noble'
    ];
    const atk = attacks[Math.floor(Math.random() * attacks.length)];

    await sock.sendMessage(chatId, {
        text:
            header('⚔️ DUEL D\'HONNEUR') +
            `╭────〔 ✦ COMBAT 〕────\n` +
            `│ ⚔️ @${senderId.split('@')[0]}\n` +
            `│       vs\n` +
            `│ 🛡️ @${targetId.split('@')[0]}\n` +
            `│\n` +
            `│ 💸 *Enjeu :* ${fmt(mise)} ${COIN} chacun\n` +
            `│ 🎯 *Coup décisif :* ${atk}\n` +
            `│\n` +
            `│ 🏆 *Vainqueur :* @${winner.split('@')[0]}\n` +
            `│ 💰 *Gains :* +${fmt(mise)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"L'honneur du vainqueur rejaillit sur toute la Maison."_ 🎩`,
        mentions: [senderId, targetId]
    }, { quoted: msg });
}

// ─── .banque <depot|retrait> <montant> ───────────────────────────────────────
async function banqueCommand(sock, chatId, msg, senderId, args) {
    const susp = suspendMsgIfBlocked(senderId);
    if (susp) return await sock.sendMessage(chatId, { text: susp, mentions: [senderId] }, { quoted: msg });

    const penaltyResult = checkLoanPenalty(senderId);
    const penaltyText = loanPenaltyNotice(penaltyResult);

    const u = getUser(senderId);
    getOrCreateAccountNumber(u); // s'assure que le n° de compte est résolu AVANT tout setUser, sinon il ne serait jamais sauvegardé

    const action = args[0]?.toLowerCase();
    const montant = parseInt(args[1]);

    if (!['depot', 'retrait', 'dépôt'].includes(action) || !montant || isNaN(montant) || montant <= 0) {
        return await sock.sendMessage(chatId, {
            text:
                penaltyText +
                `🎩 Usage:\n` +
                `• *.banque depot <montant>* — déposer\n` +
                `• *.banque retrait <montant>* — retirer\n` +
                `• *.pret <montant>* — demander un prêt`
        }, { quoted: msg });
    }

    if (action === 'depot' || action === 'dépôt') {
        if (montant > u.coins) return await sock.sendMessage(chatId, { text: penaltyText + `🎩 Portefeuille insuffisant. Vous avez *${fmt(u.coins)} ${COIN}*.` }, { quoted: msg });
        const walletAvant = u.coins, bankAvant = u.bank;
        u.coins -= montant;
        u.bank += montant;
        setUser(senderId, u);
        const statement = await buildBankStatement(sock, chatId, senderId, {
            opType: 'depot', montant, walletAvant, walletApres: u.coins, bankAvant, bankApres: u.bank, u
        });
        await sock.sendMessage(chatId, {
            text: penaltyText + statement,
            mentions: [senderId]
        }, { quoted: msg });
    } else {
        if (montant > u.bank) return await sock.sendMessage(chatId, { text: penaltyText + `🎩 Banque insuffisante. Vous avez *${fmt(u.bank)} ${COIN}* en banque.` }, { quoted: msg });
        const walletAvant = u.coins, bankAvant = u.bank;
        u.bank -= montant;
        u.coins += montant;
        setUser(senderId, u);
        const statement = await buildBankStatement(sock, chatId, senderId, {
            opType: 'retrait', montant, walletAvant, walletApres: u.coins, bankAvant, bankApres: u.bank, u
        });
        await sock.sendMessage(chatId, {
            text: penaltyText + statement,
            mentions: [senderId]
        }, { quoted: msg });
    }
}

// ─── .transfert @target <montant> ────────────────────────────────────────────
async function transfertCommand(sock, chatId, msg, senderId, mentionedJid, args) {
    if (!mentionedJid || mentionedJid.length === 0) {
        return await sock.sendMessage(chatId, { text: `🎩 Usage: *.transfert @personne <montant>*` }, { quoted: msg });
    }
    const targetId = mentionedJid[0];
    if (targetId === senderId) return await sock.sendMessage(chatId, { text: `🎩 On ne se transfère pas à soi-même, Monsieur.` }, { quoted: msg });

    const montant = parseInt(args.find(a => !a.includes('@') && !isNaN(parseInt(a))));
    if (!montant || isNaN(montant) || montant <= 0) {
        return await sock.sendMessage(chatId, { text: `🎩 Usage: *.transfert @personne <montant>*` }, { quoted: msg });
    }

    const sender = getUser(senderId);
    if (montant > sender.coins) {
        return await sock.sendMessage(chatId, { text: `🎩 Portefeuille insuffisant. Vous avez *${fmt(sender.coins)} ${COIN}*.` }, { quoted: msg });
    }

    const target = getUser(targetId);
    sender.coins -= montant;
    target.coins += montant;
    setUser(senderId, sender);
    setUser(targetId, target);

    await sock.sendMessage(chatId, {
        text:
            header('💸 TRANSFERT') +
            `╭────〔 ✦ ENVOI 〕────\n` +
            `│ 📤 @${senderId.split('@')[0]}\n` +
            `│ 📥 @${targetId.split('@')[0]}\n` +
            `│\n` +
            `│ 💰 *Montant :* ${fmt(montant)} ${COIN}\n` +
            `│ 👝 *Votre solde :* ${fmt(sender.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"La générosité est la plus belle des vertus."_ — *Alfred* 🎩`,
        mentions: [senderId, targetId]
    }, { quoted: msg });
}

// ─── .rich (classement richesse) ─────────────────────────────────────────────
async function richCommand(sock, chatId, msg) {
    const data = loadWallet();
    const entries = Object.entries(data)
        .filter(([jid, u]) => typeof u === 'object' && u !== null && (typeof u.coins === 'number' || typeof u.bank === 'number'))
        .map(([jid, u]) => ({ jid, total: (u.coins || 0) + (u.bank || 0) }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 10);

    if (entries.length === 0) {
        return await sock.sendMessage(chatId, {
            text:
                `🎩 *Classement des Fortunés*\n\n` +
                `│ Les coffres de la Maison sont encore vides.\n` +
                `│\n` +
                `│ Utilisez *.daily*, *.travail* ou jouez\n` +
                `│ au casino pour accumuler des 🪙 !\n\n` +
                `> — *Alfred* 🎩`
        }, { quoted: msg });
    }

    const medals = ['🥇', '🥈', '🥉', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
    const rows = entries.map((e, i) =>
        `│ ${medals[i]} @${e.jid.split('@')[0]}${getPremiumEntry(e.jid) ? ' 👑' : ''} — *${fmt(e.total)} ${COIN}*`
    ).join('\n');

    await sock.sendMessage(chatId, {
        text:
            header('👑 CLASSEMENT DES FORTUNÉS') +
            `╭────〔 ✦ TOP ${entries.length} 〕────\n` +
            rows + '\n' +
            `╰──────────────────────────\n\n` +
            `> _"La fortune distingue les grands de la Maison."_ — *Alfred* 🎩`,
        mentions: entries.map(e => e.jid)
    }, { quoted: msg });
}

// ─── .loto <montant> ──────────────────────────────────────────────────────────
async function lotoCommand(sock, chatId, msg, senderId, args) {
    const u = getUser(senderId);
    const ticket = parseInt(args[0]) || 100;

    if (ticket > u.coins) {
        return await sock.sendMessage(chatId, { text: `🎩 Ticket à *${fmt(ticket)} ${COIN}*. Vous n'avez que *${fmt(u.coins)} ${COIN}*.` }, { quoted: msg });
    }

    const nums = Array.from({ length: 5 }, () => Math.floor(Math.random() * 49) + 1);
    const lucky = Array.from({ length: 5 }, () => Math.floor(Math.random() * 49) + 1);
    const matches = nums.filter(n => lucky.includes(n)).length;

    const prizes = { 0: 0, 1: 0, 2: ticket, 3: ticket * 5, 4: ticket * 20, 5: ticket * 100 };
    const prize = prizes[matches];
    u.coins -= ticket;
    u.coins += prize;
    setUser(senderId, u);

    await sock.sendMessage(chatId, {
        text:
            header('🎟️ LOTERIE VALENHART') +
            `╭────〔 ✦ TIRAGE 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n` +
            `│\n` +
            `│ 🎯 *Vos numéros :* ${nums.join(' - ')}\n` +
            `│ 🍀 *Tirage :* ${lucky.join(' - ')}\n` +
            `│ ✅ *Correspondances :* ${matches}/5\n` +
            `│\n` +
            `│ ${prize > 0 ? `🏆 *GAGNÉ ! +${fmt(prize)} ${COIN}*` : `💔 *Rien cette fois...*`}\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"${prize > 0 ? 'La Maison honore ses gagnants, Monsieur.' : 'Retentez votre chance, la Maison reste généreuse.'}"_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .blackjack <montant> ─────────────────────────────────────────────────────
function drawCard() {
    const values = ['2','3','4','5','6','7','8','9','10','V','D','R','As'];
    const suits = ['♠️','♥️','♦️','♣️'];
    return { val: values[Math.floor(Math.random() * values.length)], suit: suits[Math.floor(Math.random() * suits.length)] };
}
function cardValue(card) {
    if (['V','D','R'].includes(card.val)) return 10;
    if (card.val === 'As') return 11;
    return parseInt(card.val);
}
function handTotal(cards) {
    let total = cards.reduce((s, c) => s + cardValue(c), 0);
    let aces = cards.filter(c => c.val === 'As').length;
    while (total > 21 && aces > 0) { total -= 10; aces--; }
    return total;
}
function showHand(cards) { return cards.map(c => `${c.val}${c.suit}`).join(' '); }

async function blackjackCommand(sock, chatId, msg, senderId, args) {
    const u = getUser(senderId);
    const input = args[0];
    let mise = input === 'tout' || input === 'all' ? u.coins : parseInt(input);
    if (!mise || isNaN(mise) || mise <= 0) return await sock.sendMessage(chatId, { text: `🎩 Usage: *.blackjack <montant|tout>*` }, { quoted: msg });
    if (mise > u.coins) return await sock.sendMessage(chatId, { text: `🎩 Fonds insuffisants. Vous avez *${fmt(u.coins)} ${COIN}*.` }, { quoted: msg });

    const player = [drawCard(), drawCard()];
    const dealer = [drawCard(), drawCard()];
    const pTotal = handTotal(player);
    const dTotal = handTotal(dealer);

    let result, gain;
    if (pTotal === 21) {
        gain = Math.floor(mise * 1.5);
        result = `🎉 *BLACKJACK !* +${fmt(gain)} ${COIN}`;
        u.coins += gain;
    } else if (dTotal === 21) {
        gain = mise;
        result = `😱 *Dealer BLACKJACK !* -${fmt(gain)} ${COIN}`;
        u.coins -= gain;
    } else if (pTotal > 21) {
        result = `💥 *Bust ! Dépassé.* -${fmt(mise)} ${COIN}`;
        u.coins -= mise;
    } else if (dTotal > 21 || pTotal > dTotal) {
        result = `🏆 *Victoire !* +${fmt(mise)} ${COIN}`;
        u.coins += mise;
    } else if (pTotal === dTotal) {
        result = `🤝 *Égalité !* Mise remboursée.`;
    } else {
        result = `💔 *Perdu !* -${fmt(mise)} ${COIN}`;
        u.coins -= mise;
    }
    setUser(senderId, u);

    await sock.sendMessage(chatId, {
        text:
            header('🃏 BLACKJACK VALENHART') +
            `╭────〔 ✦ PARTIE 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n│\n` +
            `│ 🧑 *Votre main :* ${showHand(player)} *(${pTotal})*\n` +
            `│ 🎩 *Dealer :* ${showHand(dealer)} *(${dTotal})*\n│\n` +
            `│ 💸 *Mise :* ${fmt(mise)} ${COIN}\n` +
            `│ ${result}\n│\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"Alfred supervise la table avec élégance."_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .poker <montant> ─────────────────────────────────────────────────────────
const POKER_MIN_FORTUNE = 500000000000; // solde minimum (portefeuille + banque) requis pour jouer

async function pokerCommand(sock, chatId, msg, senderId, args) {
    const u = getUser(senderId);
    const fortune = (u.coins || 0) + (u.bank || 0);
    if (fortune < POKER_MIN_FORTUNE) {
        return await sock.sendMessage(chatId, {
            text: `🎩 Le poker de la Maison VALENHART est réservé aux joueurs disposant d'au moins *${fmt(POKER_MIN_FORTUNE)} ${COIN}*, Monsieur.\n\n│ Votre solde actuel : *${fmt(fortune)} ${COIN}*\n\n> _"Certaines tables ne sont pas pour tout le monde."_ — Alfred 🎩`
        }, { quoted: msg });
    }
    const input = args[0];
    let mise = (input === 'tout' || input === 'all') ? u.coins : parseInt(input);
    if (!mise || isNaN(mise) || mise <= 0) return await sock.sendMessage(chatId, { text: `🎩 Usage: *.poker <montant|tout>*` }, { quoted: msg });
    if (mise > u.coins) return await sock.sendMessage(chatId, { text: `🎩 Fonds insuffisants. Vous avez *${fmt(u.coins)} ${COIN}*.` }, { quoted: msg });

    const hand = Array.from({ length: 5 }, drawCard);
    const vals = hand.map(c => cardValue(c));
    const suits = hand.map(c => c.suit);
    const valCounts = vals.reduce((a, v) => { a[v] = (a[v]||0)+1; return a; }, {});
    const counts = Object.values(valCounts).sort((a,b)=>b-a);
    const isFlush = new Set(suits).size === 1;
    // Fix: tri sur les valeurs numériques uniques, suite = 5 valeurs distinctes consécutives
    const uniqueVals = [...new Set(vals)].sort((a,b)=>a-b);
    const isStraight = uniqueVals.length === 5 && uniqueVals[4] - uniqueVals[0] === 4;

    let rank, multi;
    if (isFlush && isStraight)                        { rank = '🌟 Quinte Flush';    multi = 20;  }
    else if (counts[0] === 4)                          { rank = '4️⃣ Carré';           multi = 10;  }
    else if (counts[0] === 3 && counts[1] === 2)       { rank = '🏠 Full House';      multi = 6;   }
    else if (isFlush)                                  { rank = '♠️ Couleur';          multi = 4;   }
    else if (isStraight)                               { rank = '↗️ Suite';            multi = 3;   }
    else if (counts[0] === 3)                          { rank = '3️⃣ Brelan';           multi = 2;   }
    else if (counts[0] === 2 && counts[1] === 2)       { rank = '2️⃣2️⃣ Double Paire'; multi = 1.5; }
    else if (counts[0] === 2)                          { rank = '2️⃣ Paire';            multi = 1.2; }
    else                                               { rank = '❌ Haute Carte';      multi = 0;   }

    const gain = multi > 0 ? Math.floor(mise * multi) - mise : -mise;
    u.coins += gain;
    if (gain > 0) { u.totalGained = (u.totalGained||0) + gain; }
    else          { u.totalLost   = (u.totalLost  ||0) + Math.abs(gain); }
    u.gamesPlayed = (u.gamesPlayed||0) + 1;
    setUser(senderId, u);

    const tableau = [
        '🌟 Quinte Flush ×20 | 4️⃣ Carré ×10',
        '🏠 Full House ×6 | ♠️ Couleur ×4',
        '↗️ Suite ×3 | 3️⃣ Brelan ×2',
        '2️⃣2️⃣ Double Paire ×1.5 | 2️⃣ Paire ×1.2',
    ].join('\n│ ');

    await sock.sendMessage(chatId, {
        text:
            header('🃏 VIDEO POKER') +
            `╭────〔 ✦ MAIN 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n│\n` +
            `│ 🃏 *Cartes :* ${showHand(hand)}\n` +
            `│ 🏆 *Combinaison :* ${rank}\n│\n` +
            `│ 💸 *Mise :* ${fmt(mise)} ${COIN}\n` +
            `│ ${gain >= 0 ? `✅ *+${fmt(gain)} ${COIN}* (×${multi})` : `💔 *-${fmt(Math.abs(gain))} ${COIN}*`}\n│\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `╭────〔 📋 Tableau des gains 〕────\n│ ${tableau}\n╰──────────────────────────\n\n` +
            `> _"${gain > mise*3 ? 'Une main digne des plus grands, Monsieur !' : gain > 0 ? 'La Maison honore cette combinaison.' : 'Mauvaise pioche ce soir, Monsieur.'}"_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .bandit <montant> (machine à sous) ──────────────────────────────────────
const SLOT_SYMBOLS = ['🍒','🍋','🔔','⭐','💎','7️⃣','🍀','🎰'];
async function banditCommand(sock, chatId, msg, senderId, args) {
    const u = getUser(senderId);
    const input = args[0];
    let mise = input === 'tout' || input === 'all' ? u.coins : parseInt(input);
    if (!mise || isNaN(mise) || mise <= 0) return await sock.sendMessage(chatId, { text: `🎩 Usage: *.bandit <montant|tout>*` }, { quoted: msg });
    if (mise > u.coins) return await sock.sendMessage(chatId, { text: `🎩 Fonds insuffisants. Vous avez *${fmt(u.coins)} ${COIN}*.` }, { quoted: msg });

    const reels = Array.from({ length: 3 }, () => SLOT_SYMBOLS[Math.floor(Math.random() * SLOT_SYMBOLS.length)]);
    const [a, b, c] = reels;
    let multi = 0, msg2 = '💔 *Rien...*';

    if (a === b && b === c) {
        multi = a === '💎' ? 15 : a === '7️⃣' ? 10 : a === '⭐' ? 7 : 4;
        msg2 = `🎉 *JACKPOT ! ×${multi}*`;
    } else if (a === b || b === c || a === c) {
        multi = 1.5;
        msg2 = `✅ *Paire ! ×${multi}*`;
    }

    const gain = multi > 0 ? Math.floor(mise * multi) - mise : -mise;
    u.coins += gain;
    setUser(senderId, u);

    await sock.sendMessage(chatId, {
        text:
            header('🎰 MACHINE À SOUS') +
            `╭────〔 ✦ RÉSULTAT 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n│\n` +
            `│ ┌─────────────────┐\n` +
            `│ │  ${a}  ${b}  ${c}  │\n` +
            `│ └─────────────────┘\n│\n` +
            `│ 💸 *Mise :* ${fmt(mise)} ${COIN}\n` +
            `│ ${msg2} ${gain >= 0 ? `+${fmt(gain)}` : fmt(gain)} ${COIN}\n│\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"${multi >= 7 ? 'JACKPOT ! Alfred applaudit !' : multi > 0 ? 'Bonne combinaison, Monsieur.' : 'La machine garde ses secrets.'}"_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .investir <montant> ──────────────────────────────────────────────────────
const INVEST_EVENTS = [
    { name: 'Commerce de soie', range: [-0.3, 0.8] },
    { name: 'Spéculation sur l\'or', range: [-0.5, 1.5] },
    { name: 'Armurerie VALENHART', range: [-0.2, 0.6] },
    { name: 'Navigation marchande', range: [-0.4, 1.2] },
    { name: 'Vins du manoir', range: [-0.1, 0.4] },
    { name: 'Mines de diamants', range: [-0.6, 2.0] },
];
async function investirCommand(sock, chatId, msg, senderId, args) {
    const COOLDOWN = 12 * 60 * 60 * 1000;
    const u = getUser(senderId);
    if (!u.lastInvest) u.lastInvest = 0;
    const diff = elapsed(u.lastInvest);
    if (diff < COOLDOWN) return await sock.sendMessage(chatId, { text: `🎩 *Investissement*\n\n${cooldownMsg(COOLDOWN - diff)}\n\n> Les marchés ont besoin de temps.` }, { quoted: msg });

    const montant = parseInt(args[0]);
    if (!montant || isNaN(montant) || montant <= 0) return await sock.sendMessage(chatId, { text: `🎩 Usage: *.investir <montant>*` }, { quoted: msg });
    if (montant > u.bank) return await sock.sendMessage(chatId, { text: `🎩 Investissez depuis la *banque*. Vous avez *${fmt(u.bank)} ${COIN}* en banque.` }, { quoted: msg });

    const event = INVEST_EVENTS[Math.floor(Math.random() * INVEST_EVENTS.length)];
    const [min, max] = event.range;
    const rate = min + Math.random() * (max - min);
    const profit = Math.round(montant * rate);
    u.bank += profit;
    u.lastInvest = now();
    setUser(senderId, u);

    const pct = (rate * 100).toFixed(1);
    await sock.sendMessage(chatId, {
        text:
            header('📈 INVESTISSEMENT') +
            `╭────〔 ✦ MARCHÉ 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n│\n` +
            `│ 🏢 *Secteur :* ${event.name}\n` +
            `│ 💰 *Investi :* ${fmt(montant)} ${COIN}\n` +
            `│ 📊 *Rendement :* ${rate >= 0 ? '+' : ''}${pct}%\n` +
            `│ ${profit >= 0 ? `📈 *Profit :* +${fmt(profit)} ${COIN}` : `📉 *Perte :* ${fmt(profit)} ${COIN}`}\n│\n` +
            `│ 🏦 *Banque :* ${fmt(u.bank)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"${profit >= 0 ? 'Alfred félicite votre flair financier.' : 'Les marchés sont imprévisibles, Monsieur.'}"_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .quizeco (quiz gagner des pièces) ───────────────────────────────────────
const QUIZ_QUESTIONS = [
    { q: 'Combien de cartes dans un jeu standard ?', opts: ['A) 52','B) 48','C) 54','D) 36'], ans: 'A', gain: 150 },
    { q: 'Quelle couleur gagne à la roulette avec 0 ?', opts: ['A) Rouge','B) Noir','C) Ni l\'un ni l\'autre','D) Les deux'], ans: 'C', gain: 200 },
    { q: 'Au blackjack, quelle est la valeur de l\'As ?', opts: ['A) 1 seulement','B) 11 seulement','C) 1 ou 11','D) 10'], ans: 'C', gain: 150 },
    { q: 'Combien de numéros sur une roulette européenne ?', opts: ['A) 36','B) 37','C) 38','D) 40'], ans: 'B', gain: 250 },
    { q: 'Quelle main est la meilleure au poker ?', opts: ['A) Full House','B) Carré','C) Quinte Flush Royale','D) Couleur'], ans: 'C', gain: 200 },
    { q: 'Que vaut un "Roi" au blackjack ?', opts: ['A) 13','B) 11','C) 10','D) 12'], ans: 'C', gain: 100 },
    { q: 'Au poker, combien de cartes reçoit chaque joueur ?', opts: ['A) 3','B) 5','C) 2','D) 7'], ans: 'C', gain: 150 },
    { q: 'Que signifie "all-in" au poker ?', opts: ['A) Abandonner','B) Miser toutes ses jetons','C) Demander une carte','D) Doubler la mise'], ans: 'B', gain: 100 },
];
const activeQuiz = {};

async function quizecoCommand(sock, chatId, msg, senderId) {
    if (activeQuiz[chatId]) return await sock.sendMessage(chatId, { text: `🎩 Un quiz est déjà en cours ! Répondez avec *A, B, C ou D*.` }, { quoted: msg });
    const q = QUIZ_QUESTIONS[Math.floor(Math.random() * QUIZ_QUESTIONS.length)];
    activeQuiz[chatId] = { ...q, senderId, expires: now() + 30000 };
    setTimeout(() => { if (activeQuiz[chatId]) { delete activeQuiz[chatId]; sock.sendMessage(chatId, { text: `⏰ Temps écoulé ! La réponse était *${q.ans}*.` }); } }, 30000);

    await sock.sendMessage(chatId, {
        text:
            header('🧠 QUIZ ÉCONOMIE') +
            `╭────〔 ✦ QUESTION 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n│\n` +
            `│ ❓ *${q.q}*\n│\n` +
            `│ ${q.opts.join('\n│ ')}\n│\n` +
            `│ 💰 *Gain si correct :* ${fmt(q.gain)} ${COIN}\n` +
            `│ ⏳ *30 secondes !*\n` +
            `╰──────────────────────────`,
        mentions: [senderId]
    }, { quoted: msg });
}

async function handleQuizAnswer(sock, chatId, msg, senderId, answer) {
    const quiz = activeQuiz[chatId];
    if (!quiz) return false;
    if (quiz.expires < now()) { delete activeQuiz[chatId]; return false; }

    delete activeQuiz[chatId];
    const correct = answer.toUpperCase() === quiz.ans;
    const u = getUser(senderId);
    if (correct) { u.coins += quiz.gain; setUser(senderId, u); }

    await sock.sendMessage(chatId, {
        text:
            `🧠 *Quiz — Résultat*\n\n` +
            `│ 👤 @${senderId.split('@')[0]}\n` +
            `│ Réponse : *${answer.toUpperCase()}*\n` +
            `│ ${correct ? `✅ *CORRECT ! +${fmt(quiz.gain)} ${COIN}*` : `❌ *Faux ! Réponse : ${quiz.ans}*`}\n` +
            `${correct ? `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}` : ''}`,
        mentions: [senderId]
    }, { quoted: msg });
    return true;
}

// ─── .grattage <montant> (gratte-ciel) ───────────────────────────────────────
async function grattageCommand(sock, chatId, msg, senderId, args) {
    const u = getUser(senderId);
    const ticket = parseInt(args[0]) || 50;
    if (ticket > u.coins) return await sock.sendMessage(chatId, { text: `🎩 Ticket à *${fmt(ticket)} ${COIN}*. Solde insuffisant.` }, { quoted: msg });

    const symbols = ['⭐','⭐','💰','💰','💎','💎','🎁','🎁','💣','💣','🏆'];
    const grid = Array.from({ length: 6 }, () => symbols[Math.floor(Math.random() * symbols.length)]);
    const counts = grid.reduce((a,v) => { a[v]=(a[v]||0)+1; return a; }, {});
    const best = Object.entries(counts).sort((a,b)=>b[1]-a[1])[0];
    const prizes = { '💣': -0.5, '⭐': 0, '💰': 1, '💎': 2, '🎁': 1.5, '🏆': 5 };
    const multi = prizes[best[0]] * (best[1] >= 3 ? best[1] - 1 : 0);
    const gain = Math.round(ticket * multi);
    u.coins = u.coins - ticket + gain;
    setUser(senderId, u);

    await sock.sendMessage(chatId, {
        text:
            header('🎟️ GRATTAGE') +
            `╭────〔 ✦ TICKET 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n│\n` +
            `│ ${grid.slice(0,3).join(' ')}  ${grid.slice(3).join(' ')}\n│\n` +
            `│ 🎫 *Ticket :* -${fmt(ticket)} ${COIN}\n` +
            `│ ${gain > 0 ? `🏆 *Gain : +${fmt(gain)} ${COIN}*` : gain < 0 ? `💔 *Perte : ${fmt(gain)} ${COIN}*` : `😐 *Rien...*`}\n│\n` +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"Chaque ticket est une promesse de la Maison."_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .coffre (coffre fort journalier bonus) ───────────────────────────────────
async function coffreCommand(sock, chatId, msg, senderId) {
    const BASE_COOLDOWN = 8 * 60 * 60 * 1000;
    const premiumEntry = getPremiumEntry(senderId);
    const cooldownReduction = premiumEntry ? (premiumEntry.cooldownReductionPct || 0) : 0;
    const COOLDOWN = Math.round(BASE_COOLDOWN * (1 - cooldownReduction));

    const u = getUser(senderId);
    if (!u.lastCoffre) u.lastCoffre = 0;
    const diff = elapsed(u.lastCoffre);
    if (diff < COOLDOWN) return await sock.sendMessage(chatId, { text: `🎩 *Coffre*\n\n${cooldownMsg(COOLDOWN - diff)}\n\n> Le coffre se recharge, Monsieur.` }, { quoted: msg });

    const rolls = [50, 100, 150, 200, 300, 500, 750, 1000, 0, 0]; // 20% chance vide
    let prize = rolls[Math.floor(Math.random() * rolls.length)];
    const premiumPct = premiumEntry ? (premiumEntry.coffreBonusPct || 0) : 0;
    const premiumBonus = (premiumEntry && prize > 0) ? Math.round(prize * premiumPct) : 0;
    prize += premiumBonus;
    u.coins += prize;
    u.lastCoffre = now();
    setUser(senderId, u);

    const premiumLine = premiumBonus > 0 ? `│ 👑 *Bonus Premium (+${Math.round(premiumPct * 100)}%) inclus*\n│\n` : '';

    await sock.sendMessage(chatId, {
        text:
            header('🔒 COFFRE SECRET') +
            `╭────〔 ✦ OUVERTURE 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n│\n` +
            `│ 🔑 *Alfred ouvre le coffre...*\n│\n` +
            `│ ${prize > 0 ? `💰 *Trouvé : +${fmt(prize)} ${COIN}*` : `🕸️ *Coffre vide...*`}\n│\n` +
            premiumLine +
            `│ 👝 *Solde :* ${fmt(u.coins)} ${COIN}\n` +
            `╰──────────────────────────\n\n` +
            `> _"${prize >= 500 ? 'Un beau trésor, Monsieur !' : prize > 0 ? 'Quelques pièces pour la route.' : 'Malheureusement vide ce soir.'}"_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

// ─── .jackpot (big lottery communautaire) ────────────────────────────────────
const jackpotPool = {};
async function jackpotCommand(sock, chatId, msg, senderId, args) {
    const u = getUser(senderId);
    const mise = parseInt(args[0]) || 100;
    if (mise > u.coins) return await sock.sendMessage(chatId, { text: `🎩 Mise insuffisante. Vous avez *${fmt(u.coins)} ${COIN}*.` }, { quoted: msg });

    if (!jackpotPool[chatId]) jackpotPool[chatId] = { pool: 0, players: [] };
    const jp = jackpotPool[chatId];

    if (jp.players.find(p => p.id === senderId)) return await sock.sendMessage(chatId, { text: `🎩 Vous participez déjà au jackpot en cours !` }, { quoted: msg });

    u.coins -= mise;
    jp.pool += mise;
    jp.players.push({ id: senderId, mise });
    setUser(senderId, u);

    if (jp.players.length >= 3) {
        const winner = jp.players[Math.floor(Math.random() * jp.players.length)];
        const winnerUser = getUser(winner.id);
        winnerUser.coins += jp.pool;
        setUser(winner.id, winnerUser);
        const mentions = jp.players.map(p => p.id);
        const poolAmt = jp.pool;
        jackpotPool[chatId] = null;

        await sock.sendMessage(chatId, {
            text:
                header('💥 JACKPOT COMMUNAUTAIRE') +
                `╭────〔 ✦ RÉSULTAT 〕────\n│\n` +
                `│ 🎰 *${jp.players.length} participants*\n` +
                `│ 💰 *Cagnotte totale :* ${fmt(poolAmt)} ${COIN}\n│\n` +
                `│ 🏆 *GAGNANT :* @${winner.id.split('@')[0]}\n│\n` +
                `│ 💎 *Gain : +${fmt(poolAmt)} ${COIN}*\n` +
                `╰──────────────────────────\n\n` +
                `> _"La Fortune a parlé. Alfred s'incline."_ 🎩`,
            mentions
        }, { quoted: msg });
    } else {
        await sock.sendMessage(chatId, {
            text:
                `🎩 *Jackpot communautaire*\n\n` +
                `│ 👤 @${senderId.split('@')[0]} a rejoint !\n` +
                `│ 💰 *Mise :* ${fmt(mise)} ${COIN}\n` +
                `│ 🏦 *Cagnotte :* ${fmt(jp.pool)} ${COIN}\n` +
                `│ 👥 *Joueurs :* ${jp.players.length}/3\n\n` +
                `> Encore *${3 - jp.players.length}* joueur(s) pour déclencher le tirage !`,
            mentions: [senderId]
        }, { quoted: msg });
    }
}

// ─── .statistiques (stats perso) ─────────────────────────────────────────────
async function statistiquesCommand(sock, chatId, msg, senderId) {
    const u = getUser(senderId);
    const total = u.coins + u.bank;
    const nextDaily = u.lastDaily ? Math.max(0, 20*60*60*1000 - elapsed(u.lastDaily)) : 0;
    const nextWork = u.lastWork ? Math.max(0, 2*60*60*1000 - elapsed(u.lastWork)) : 0;

    function fmtTime(ms) {
        if (ms === 0) return '✅ Disponible';
        const h = Math.floor(ms/3600000), m = Math.floor((ms%3600000)/60000);
        return h > 0 ? `${h}h ${m}min` : `${m}min`;
    }

    await sock.sendMessage(chatId, {
        text:
            header('📊 STATISTIQUES') +
            `╭────〔 ✦ PROFIL 〕────\n` +
            `│ 👤 @${senderId.split('@')[0]}\n│\n` +
            `│ 👝 *Portefeuille :* ${fmt(u.coins)} ${COIN}\n` +
            `│ 🏦 *Banque :* ${fmt(u.bank)} ${COIN}\n` +
            `│ 💎 *Fortune :* ${fmt(total)} ${COIN}\n` +
            `│ 🔥 *Streak daily :* ${u.streak || 0} jour(s)\n│\n` +
            `│ ⏳ *Cooldowns :*\n` +
            `│   🎁 Daily : ${fmtTime(nextDaily)}\n` +
            `│   💼 Travail : ${fmtTime(nextWork)}\n` +
            `╰──────────────────────────\n\n` +
            `> _"Connaître sa fortune, c'est déjà la maîtriser."_ 🎩`,
        mentions: [senderId]
    }, { quoted: msg });
}

module.exports = {
    soldeCommand, dailyCommand, rouletteCommand, travailCommand,
    crimeCommand, volCommand, pariCommand, minesCommand,
    duelCommand, banqueCommand, transfertCommand, richCommand, lotoCommand,
    blackjackCommand, pokerCommand, banditCommand, investirCommand,
    quizecoCommand, handleQuizAnswer, grattageCommand, coffreCommand,
    jackpotCommand, statistiquesCommand, pretCommand,
    isSuspended, suspendUser, suspendMsgIfBlocked, SUSPEND_DURATIONS,
    getUser, setUser, fmt
};
