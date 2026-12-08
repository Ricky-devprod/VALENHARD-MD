// ─── Broadcast Command ────────────────────────────────────────────────────────
// Usage (from inside a group only):
//   .broadcast <message>          → sends text to all other groups
//   .broadcast (with image/video) → sends media + caption to all other groups
// The invite link of the group where the command is used is always appended.
// If the broadcast contains a link (custom or the auto-appended invite link),
// it's sent as an attractive "ad card" (externalAdReply) instead of plain
// text — WhatsApp renders it as a big clickable preview, far more likely to
// catch the eye than a raw URL buried in a paragraph.
// Only owner/sudo can use this command.

const fs   = require('fs');
const path = require('path');

const BANNER_PATH = path.join(__dirname, '../assets/valenhart_banner.png');
const URL_REGEX = /(https?:\/\/[^\s]+)/i;

async function handleBroadcast(sock, chatId, message, userMessage) {
    try {
        // Only usable inside a group
        if (!chatId.endsWith('@g.us')) {
            await sock.sendMessage(chatId, {
                text: '🎩 Cette commande ne peut être utilisée que dans un groupe, Monsieur.'
            }, { quoted: message });
            return;
        }

        // Get all groups the bot is in
        const allChats = await sock.groupFetchAllParticipating();
        const groupIds = Object.keys(allChats).filter(id => id !== chatId);

        if (groupIds.length === 0) {
            await sock.sendMessage(chatId, {
                text: '🎩 Je ne suis membre d\'aucun autre groupe pour le moment, Monsieur.'
            }, { quoted: message });
            return;
        }

        const broadcastText = userMessage.slice('.broadcast'.length).trim();
        const quotedMsg = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        const hasMedia = message.message?.imageMessage || message.message?.videoMessage
            || (quotedMsg?.imageMessage) || (quotedMsg?.videoMessage);

        // Must have something to send
        if (!broadcastText && !hasMedia) {
            await sock.sendMessage(chatId, {
                text: `🎩 *Alfred — Diffusion Générale*\n\n` +
                      `Utilisez *.broadcast <message>* pour diffuser un message dans tous les groupes.\n` +
                      `Le lien d'invitation de ce groupe sera automatiquement inclus.\n\n` +
                      `> _"Un seul mot du Maître, et toute la Maison VALENHART est informée."_ 🎩`
            }, { quoted: message });
            return;
        }

        // Fetch the invite link of the SOURCE group (where command was used)
        let sourceInviteLine = '';
        try {
            const sourceInviteCode = await sock.groupInviteCode(chatId);
            const sourceMeta = allChats[chatId];
            const sourceName = sourceMeta?.subject || 'Groupe Principal';
            sourceInviteLine = `\n\n🔗 *Rejoindre — ${sourceName}*\nhttps://chat.whatsapp.com/${sourceInviteCode}`;
        } catch {
            // If we can't get the invite link, proceed without it
            sourceInviteLine = '';
        }

        // Confirmation before sending
        await sock.sendMessage(chatId, {
            text: `🎩 Diffusion en cours vers *${groupIds.length} groupe(s)* avec le lien de ce groupe...\n> _"Très bien, Monsieur. Je transmets votre message à l'instant."_ 🎩`
        }, { quoted: message });

        let successCount = 0;
        let failCount = 0;

        for (const groupId of groupIds) {
            try {
                // If sender attached an image
                if (message.message?.imageMessage) {
                    const mediaBuffer = await sock.downloadMediaMessage(message);
                    await sock.sendMessage(groupId, {
                        image: mediaBuffer,
                        caption: (broadcastText || '') + sourceInviteLine
                    });

                // If sender attached a video
                } else if (message.message?.videoMessage) {
                    const mediaBuffer = await sock.downloadMediaMessage(message);
                    await sock.sendMessage(groupId, {
                        video: mediaBuffer,
                        caption: (broadcastText || '') + sourceInviteLine
                    });

                // Plain text broadcast — carte "publicitaire" si un lien est présent
                } else {
                    const fullText = `📢 *Annonce de la Maison VALENHART*\n\n${broadcastText}${sourceInviteLine}\n\n> — _Alfred 🎩_`;
                    const linkMatch = fullText.match(URL_REGEX);

                    if (linkMatch) {
                        let thumbnail = null;
                        try { thumbnail = fs.readFileSync(BANNER_PATH); } catch {}

                        await sock.sendMessage(groupId, {
                            text: fullText,
                            contextInfo: {
                                externalAdReply: {
                                    title: '🏰 Maison VALENHART vous invite',
                                    body: broadcastText ? broadcastText.slice(0, 60) : 'Une annonce à ne pas manquer, Monsieur.',
                                    thumbnail: thumbnail || undefined,
                                    sourceUrl: linkMatch[1],
                                    mediaType: 1,
                                    renderLargerThumbnail: true,
                                    showAdAttribution: false
                                }
                            }
                        });
                    } else {
                        await sock.sendMessage(groupId, { text: fullText });
                    }
                }

                successCount++;

                // Small delay between sends to avoid spam detection
                await new Promise(r => setTimeout(r, 1000));

            } catch {
                failCount++;
            }
        }

        // Final report to the sender
        await sock.sendMessage(chatId, {
            text: `🎩 *Diffusion terminée, Monsieur.*\n\n` +
                  `✅ Envoyé : *${successCount}* groupe(s)\n` +
                  `❌ Échec  : *${failCount}* groupe(s)\n\n` +
                  `> _"Votre message a été transmis à travers toute la Maison VALENHART."_ 🎩`
        }, { quoted: message });

    } catch (err) {
        console.error('Broadcast error:', err.message);
        await sock.sendMessage(chatId, {
            text: `🎩 Une erreur est survenue lors de la diffusion, Monsieur : ${err.message}`
        }, { quoted: message });
    }
}

module.exports = { handleBroadcast };
