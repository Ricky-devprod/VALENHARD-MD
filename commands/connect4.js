const Connect4 = require('../lib/connect4');
const { getUser, setUser, fmt } = require('./economy');

const COIN = '🪙';

// ─── Games store — keyed by chatId ───────────────────────────────────────────
// Structure: games[chatId] = { playerX, playerO, game, chatId, mise }
const games = {};

// ─── Board renderer ───────────────────────────────────────────────────────────
function renderBoard(game) {
    const header = '1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣';
    return header + '\n' + game.render().join('\n');
}

// ─── Parse an optional bet amount from args[0] ───────────────────────────────
// { mise: 0, provided: false }  → no amount typed (free game)
// { mise: null, provided: true } → an amount was typed but it's invalid
// { mise: N, provided: true }    → a valid positive bet
function parseMise(args) {
    const raw = args && args[0];
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        return { mise: 0, provided: false };
    }
    const n = parseInt(raw);
    if (isNaN(n) || n <= 0) return { mise: null, provided: true };
    return { mise: n, provided: true };
}

// ─── Start or join a game — mirrors commands/tictactoe.js exactly for the mise logic ──
async function connect4Command(sock, chatId, senderId, message, args = []) {
    try {
        const { mise: parsedMise, provided } = parseMise(args);
        if (provided && parsedMise === null) {
            await sock.sendMessage(chatId, {
                text: `🎩 Montant de pari invalide, Monsieur. Exemple : *.p4 200*`
            }, { quoted: message });
            return;
        }
        const mise = parsedMise || 0;

        const existing = games[chatId];

        // Already a full game in this chat and sender isn't part of it
        if (existing && existing.playerX && existing.playerO) {
            await sock.sendMessage(chatId, {
                text: `🎩 Une partie de Puissance 4 est déjà en cours dans cette salle, Monsieur. Patientez la fin de la partie.`
            }, { quoted: message });
            return;
        }

        // Waiting for an opponent — sender joins as playerO
        if (existing && existing.playerX && !existing.playerO) {
            if (existing.playerX === senderId) {
                await sock.sendMessage(chatId, {
                    text: `🎩 Vous attendez déjà un adversaire, Monsieur. Un autre membre doit taper *.p4* pour rejoindre.`
                }, { quoted: message });
                return;
            }

            const roomMise = existing.mise || 0;

            if (roomMise > 0) {
                if (mise === 0) {
                    await sock.sendMessage(chatId, {
                        text: `🎩 Cette partie a un pari de *${fmt(roomMise)} ${COIN}*, Monsieur. Tapez *.p4 ${roomMise}* pour l'accepter.`
                    }, { quoted: message });
                    return;
                }
                if (mise !== roomMise) {
                    await sock.sendMessage(chatId, {
                        text: `🎩 Le pari de cette partie est de *${fmt(roomMise)} ${COIN}*, pas ${fmt(mise)}. Tapez *.p4 ${roomMise}* pour l'accepter, Monsieur.`
                    }, { quoted: message });
                    return;
                }

                const joinerUser = getUser(senderId);
                if (joinerUser.coins < roomMise) {
                    await sock.sendMessage(chatId, {
                        text: `🎩 Vous n'avez que *${fmt(joinerUser.coins)} ${COIN}* en poche, Monsieur. Impossible d'accepter ce pari de ${fmt(roomMise)} ${COIN}.`
                    }, { quoted: message });
                    return;
                }

                const openerUser = getUser(existing.playerX);
                openerUser.coins -= roomMise;
                joinerUser.coins -= roomMise;
                setUser(existing.playerX, openerUser);
                setUser(senderId, joinerUser);
            }

            existing.playerO = senderId;
            existing.game.playerO = senderId;

            const board = renderBoard(existing.game);
            const miseLine = roomMise > 0 ? `\n💸 *Pari :* ${fmt(roomMise)} ${COIN} chacun\n` : '';
            await sock.sendMessage(chatId, {
                text: `🎩 *La partie est lancée — Maison VALENHART !*\n\n` +
                      `🔴 @${existing.playerX.split('@')[0]}\n` +
                      `🟡 @${senderId.split('@')[0]}\n` +
                      miseLine +
                      `\n${board}\n\n` +
                      `> C'est à 🔴 @${existing.playerX.split('@')[0]} de jouer.\n` +
                      `> Tapez *.p4 <1-7>* pour choisir une colonne. 🎩`,
                mentions: [existing.playerX, senderId]
            }, { quoted: message });
            return;
        }

        // No game in this chat — create one
        if (mise > 0) {
            const openerUser = getUser(senderId);
            if (openerUser.coins < mise) {
                await sock.sendMessage(chatId, {
                    text: `🎩 Vous n'avez que *${fmt(openerUser.coins)} ${COIN}* en poche, Monsieur. Impossible de miser ${fmt(mise)} ${COIN}.`
                }, { quoted: message });
                return;
            }
        }

        games[chatId] = {
            chatId,
            playerX: senderId,
            playerO: null,
            game: new Connect4(senderId, null),
            mise
        };

        const miseText = mise > 0 ? ` pour un pari de *${fmt(mise)} ${COIN}*` : '';
        const joinHint = mise > 0 ? `.p4 ${mise}` : '.p4';
        await sock.sendMessage(chatId, {
            text: `🎩 *Alfred installe la grille de Puissance 4 — Maison VALENHART*\n\n` +
                  `♟️ @${senderId.split('@')[0]} (🔴) cherche un adversaire${miseText}.\n\n` +
                  `> Qu'un autre membre tape *${joinHint}* pour relever le défi ! 🎩`,
            mentions: [senderId]
        }, { quoted: message });

    } catch (err) {
        console.error('Connect4 command error:', err.message);
    }
}

// ─── Handle a move (column 1-7) or surrender ─────────────────────────────────
async function handleConnect4Move(sock, chatId, senderId, input) {
    try {
        const room = games[chatId];
        if (!room) return;
        if (!room.playerO) return;

        const game = room.game;
        const isPlayer = [room.playerX, room.playerO].includes(senderId);
        if (!isPlayer) return;

        const mise = room.mise || 0;

        // ── Surrender ──
        if (input === 'surrender' || input === 'abandon') {
            const opponent = room.playerX === senderId ? room.playerO : room.playerX;
            delete games[chatId];

            let miseLine = '';
            if (mise > 0) {
                const winnerUser = getUser(opponent);
                winnerUser.coins += mise * 2;
                setUser(opponent, winnerUser);
                miseLine = `\n💸 *Pari :* ${fmt(mise)} ${COIN}\n💰 *Gain :* +${fmt(mise)} ${COIN} pour @${opponent.split('@')[0]}\n`;
            }

            await sock.sendMessage(chatId, {
                text: `🎩 @${senderId.split('@')[0]} abandonne la partie.\n` +
                      `🏆 @${opponent.split('@')[0]} remporte la victoire par forfait !\n` +
                      miseLine +
                      `\n> _"Alfred referme la grille."_ 🎩`,
                mentions: [senderId, opponent]
            });
            return;
        }

        if (game.currentTurn !== senderId) {
            await sock.sendMessage(chatId, {
                text: `🎩 Ce n'est pas votre tour, Monsieur. Attendez votre adversaire. 🕯️`
            });
            return;
        }

        const col = parseInt(input) - 1;
        if (isNaN(col) || col < 0 || col > 6) {
            await sock.sendMessage(chatId, {
                text: `🎩 Colonne invalide, Monsieur. Choisissez un chiffre entre *1* et *7*.`
            });
            return;
        }

        const result = game.drop(senderId, col);

        if (result === 0) {
            await sock.sendMessage(chatId, {
                text: `🎩 Cette colonne est pleine, Monsieur. Choisissez-en une autre.`
            });
            return;
        }
        if (result === -1) {
            await sock.sendMessage(chatId, {
                text: `🎩 Coup invalide, Monsieur.`
            });
            return;
        }

        const board = renderBoard(game);
        const winner = game.winner;
        const isDraw = !winner && game.isFull;

        if (winner) {
            delete games[chatId];

            let miseLine = '';
            if (mise > 0) {
                const winnerUser = getUser(winner);
                winnerUser.coins += mise * 2;
                setUser(winner, winnerUser);
                miseLine = `\n💸 *Pari :* ${fmt(mise)} ${COIN}\n💰 *Gain :* +${fmt(mise)} ${COIN} pour @${winner.split('@')[0]}\n`;
            }

            await sock.sendMessage(chatId, {
                text: `🎩 *Partie terminée — Maison VALENHART*\n\n${board}\n\n` +
                      `🏆 @${winner.split('@')[0]} remporte la victoire !\n` +
                      miseLine +
                      `\n> _"La Maison VALENHART félicite le vainqueur."_ — Alfred 🎩`,
                mentions: [room.playerX, room.playerO]
            });

        } else if (isDraw) {
            delete games[chatId];

            let miseLine = '';
            if (mise > 0) {
                const pxUser = getUser(room.playerX);
                const poUser = getUser(room.playerO);
                pxUser.coins += mise;
                poUser.coins += mise;
                setUser(room.playerX, pxUser);
                setUser(room.playerO, poUser);
                miseLine = `\n💸 *Pari remboursé :* chacun récupère ${fmt(mise)} ${COIN}\n`;
            }

            await sock.sendMessage(chatId, {
                text: `🎩 *Grille pleine — Match nul — Maison VALENHART*\n\n${board}\n\n` +
                      miseLine +
                      `\n> _"Un résultat équilibré, digne de deux joueurs d'égale valeur."_ — Alfred 🎩`,
                mentions: [room.playerX, room.playerO]
            });

        } else {
            const next = game.currentTurn;
            const nextSymbol = next === room.playerX ? '🔴' : '🟡';
            await sock.sendMessage(chatId, {
                text: `${board}\n\n` +
                      `> ${nextSymbol} @${next.split('@')[0]}, c'est votre tour. Tapez *.p4 <1-7>*. 🎩`,
                mentions: [next]
            });
        }

    } catch (err) {
        console.error('Connect4 move error:', err.message);
    }
}

module.exports = { connect4Command, handleConnect4Move, games };
