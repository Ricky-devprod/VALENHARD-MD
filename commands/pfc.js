const { getUser, setUser, fmt } = require('./economy');

const COIN = '🪙';

// ─── Rooms store — keyed by chatId ───────────────────────────────────────────
// Structure: games[chatId] = { chatId, playerX, choice, mise }
// (playerX = l'ouvreur qui attend ; son choix reste secret tant que personne n'a rejoint)
const games = {};

const CHOICE_LABEL = { pierre: '🪨 Pierre', papier: '📄 Papier', ciseaux: '✂️ Ciseaux' };
const CHOICE_ALIASES = {
    pierre: 'pierre', roche: 'pierre', caillou: 'pierre',
    papier: 'papier', feuille: 'papier',
    ciseaux: 'ciseaux', ciseau: 'ciseaux'
};
function normalizeChoice(word) {
    if (!word) return null;
    return CHOICE_ALIASES[String(word).toLowerCase()] || null;
}

// pierre bat ciseaux, papier bat pierre, ciseaux bat papier
const BEATS = { pierre: 'ciseaux', papier: 'pierre', ciseaux: 'papier' };
function resolvePFC(a, b) {
    if (a === b) return 'draw';
    return BEATS[a] === b ? 'a' : 'b';
}

// ─── Parse ".pfc <choix>" (partie gratuite) ou ".pfc <mise> <choix>" ─────────
// Retour: { error: null, mise, choice } ou { error: 'usage' | 'invalid_mise' }
function parseArgs(args) {
    if (!args || args.length === 0) return { error: 'usage' };

    if (args.length === 1) {
        const choice = normalizeChoice(args[0]);
        if (!choice) return { error: 'usage' };
        return { error: null, mise: 0, choice };
    }

    const n = parseInt(args[0]);
    const choice = normalizeChoice(args[1]);
    if (isNaN(n) || n <= 0) return { error: 'invalid_mise' };
    if (!choice) return { error: 'usage' };
    return { error: null, mise: n, choice };
}

const USAGE = `🎩 Usage : *.pfc <pierre|papier|ciseaux>* (gratuit) ou *.pfc <mise> <choix>*\nEx : .pfc papier — ou — .pfc 200 papier`;

async function pfcCommand(sock, chatId, senderId, message, args = []) {
    try {
        const parsed = parseArgs(args);
        if (parsed.error === 'invalid_mise') {
            await sock.sendMessage(chatId, {
                text: `🎩 Montant de pari invalide, Monsieur. Exemple : *.pfc 200 papier*`
            }, { quoted: message });
            return;
        }
        if (parsed.error === 'usage') {
            await sock.sendMessage(chatId, { text: USAGE }, { quoted: message });
            return;
        }
        const { mise, choice } = parsed;
        const existing = games[chatId];

        // Un défi attend déjà une réponse dans ce salon
        if (existing) {
            if (existing.playerX === senderId) {
                await sock.sendMessage(chatId, {
                    text: `🎩 Votre défi attend déjà un adversaire, Monsieur. Un autre membre doit taper *.pfc${existing.mise > 0 ? ' ' + existing.mise : ''} <choix>* pour répondre.`
                }, { quoted: message });
                return;
            }

            const roomMise = existing.mise || 0;
            if (roomMise > 0) {
                if (mise !== roomMise) {
                    await sock.sendMessage(chatId, {
                        text: `🎩 Ce défi a un pari de *${fmt(roomMise)} ${COIN}*, Monsieur. Tapez *.pfc ${roomMise} <choix>* pour l'accepter.`
                    }, { quoted: message });
                    return;
                }

                const responderUser = getUser(senderId);
                if (responderUser.coins < roomMise) {
                    await sock.sendMessage(chatId, {
                        text: `🎩 Vous n'avez que *${fmt(responderUser.coins)} ${COIN}* en poche, Monsieur. Impossible d'accepter ce pari de ${fmt(roomMise)} ${COIN}.`
                    }, { quoted: message });
                    return;
                }

                const openerUser = getUser(existing.playerX);
                openerUser.coins -= roomMise;
                responderUser.coins -= roomMise;
                setUser(existing.playerX, openerUser);
                setUser(senderId, responderUser);
            }
            // Si le défi était gratuit (roomMise === 0) et que le second joueur a quand même
            // tapé un montant, ce montant est ignoré : seul l'ouvreur fixe l'enjeu.

            const outcome = resolvePFC(existing.choice, choice);
            const opener = existing.playerX;
            const responder = senderId;
            delete games[chatId];

            let resultLine, miseLine = '';
            if (outcome === 'draw') {
                resultLine = `🤝 *Égalité !* Les deux ont choisi ${CHOICE_LABEL[choice]}.`;
                if (roomMise > 0) {
                    const u1 = getUser(opener); u1.coins += roomMise; setUser(opener, u1);
                    const u2 = getUser(responder); u2.coins += roomMise; setUser(responder, u2);
                    miseLine = `\n💸 *Pari remboursé :* chacun récupère ${fmt(roomMise)} ${COIN}\n`;
                }
            } else {
                const winner = outcome === 'a' ? opener : responder;
                resultLine = `🏆 @${winner.split('@')[0]} remporte la manche !`;
                if (roomMise > 0) {
                    const wu = getUser(winner);
                    wu.coins += roomMise * 2;
                    setUser(winner, wu);
                    miseLine = `\n💸 *Pari :* ${fmt(roomMise)} ${COIN}\n💰 *Gain :* +${fmt(roomMise)} ${COIN} pour @${winner.split('@')[0]}\n`;
                }
            }

            await sock.sendMessage(chatId, {
                text: `🎩 *Pierre-Papier-Ciseaux — Maison VALENHART*\n\n` +
                      `👤 @${opener.split('@')[0]} : ${CHOICE_LABEL[existing.choice]}\n` +
                      `👤 @${responder.split('@')[0]} : ${CHOICE_LABEL[choice]}\n\n` +
                      resultLine +
                      miseLine +
                      `\n> _"Un jeu de simples gestes, mais jamais de hasard."_ — Alfred 🎩`,
                mentions: [opener, responder]
            }, { quoted: message });
            return;
        }

        // Aucun défi en cours — en ouvrir un (le choix reste secret)
        if (mise > 0) {
            const openerUser = getUser(senderId);
            if (openerUser.coins < mise) {
                await sock.sendMessage(chatId, {
                    text: `🎩 Vous n'avez que *${fmt(openerUser.coins)} ${COIN}* en poche, Monsieur. Impossible de miser ${fmt(mise)} ${COIN}.`
                }, { quoted: message });
                return;
            }
        }

        games[chatId] = { chatId, playerX: senderId, choice, mise };

        const miseText = mise > 0 ? ` pour un pari de *${fmt(mise)} ${COIN}*` : '';
        const joinHint = mise > 0 ? `.pfc ${mise} <choix>` : '.pfc <choix>';
        await sock.sendMessage(chatId, {
            text: `🎩 *Alfred lance un défi Pierre-Papier-Ciseaux — Maison VALENHART*\n\n` +
                  `♟️ @${senderId.split('@')[0]} a fait son choix en secret${miseText}.\n\n` +
                  `> Qu'un autre membre tape *${joinHint}* pour répondre ! 🎩`,
            mentions: [senderId]
        }, { quoted: message });

    } catch (err) {
        console.error('PFC command error:', err.message);
    }
}

module.exports = { pfcCommand, games };
