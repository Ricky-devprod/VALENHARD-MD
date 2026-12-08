// ─── Group Status (gstatus) Command ──────────────────────────────────────────
// All modes publish to status@broadcast (WhatsApp story).
//
// Usage:
//   .gstatus <text>                         → post a text status
//   .gstatus [caption]  + image attachment  → post an image status
//   .gstatus [caption]  + video attachment  → post a video status
//   .gstatus reply <text>  (reply to a status) → post a text status quoting that story
//   .gstatus reply [caption] + image        → post an image status quoting that story
//   .gstatus reply [caption] + video        → post a video status quoting that story

const isOwnerOrSudo = require('../lib/isOwner');

async function gstatusCommand(sock, chatId, message, args) {
    try {
        const senderId = message.key.participant || message.key.remoteJid;
        const isOwner = message.key.fromMe || await isOwnerOrSudo(senderId, sock, chatId);

        if (!isOwner) {
            await sock.sendMessage(chatId, {
                text: '🎩 Seul le Maître de la Maison VALENHART peut publier des statuts, Monsieur.'
            }, { quoted: message });
            return;
        }

        const rawArgs = typeof args === 'string' ? args.trim() : (args || []).join(' ').trim();
        const isReplyMode = rawArgs.toLowerCase().startsWith('reply');
        const captionText = isReplyMode ? rawArgs.slice(5).trim() : rawArgs;

        // ── Detect attached media on the command message ──────────────────────
        const hasImage = message.message?.imageMessage;
        const hasVideo = message.message?.videoMessage;

        // ── Detect quoted/replied-to status context (for reply mode) ──────────
        const quotedCtx =
            message.message?.extendedTextMessage?.contextInfo ||
            message.message?.imageMessage?.contextInfo ||
            message.message?.videoMessage?.contextInfo ||
            null;

        const quotedMsg        = quotedCtx?.quotedMessage   || null;
        const quotedStanzaId   = quotedCtx?.stanzaId        || null;
        const quotedParticipant = quotedCtx?.participant     || null;

        // Build contextInfo that embeds the quoted story in the status post
        const buildStatusReplyContext = () => {
            if (!quotedMsg || !quotedStanzaId) return {};
            return {
                contextInfo: {
                    stanzaId:      quotedStanzaId,
                    participant:   quotedParticipant || '',
                    quotedMessage: quotedMsg,
                    remoteJid:     'status@broadcast'
                }
            };
        };

        // ── Show help if nothing provided ─────────────────────────────────────
        if (!captionText && !hasImage && !hasVideo) {
            await sock.sendMessage(chatId, {
                text:
                    `🎩 *Alfred — Publication de Statut*\n\n` +
                    `📝 *.gstatus <texte>* — Statut texte\n` +
                    `📸 *.gstatus [légende]* + image — Statut image\n` +
                    `🎬 *.gstatus [légende]* + vidéo — Statut vidéo\n\n` +
                    `↩️ *Pour répondre à un statut existant :*\n` +
                    `💬 Citez un statut → *.gstatus reply <texte>*\n` +
                    `📸 Citez un statut → *.gstatus reply* + image\n` +
                    `🎬 Citez un statut → *.gstatus reply* + vidéo\n\n` +
                    `> _"La Maison VALENHART diffuse vos histoires avec élégance, Monsieur."_ 🎩`
            }, { quoted: message });
            return;
        }

        // ── Reply mode: require a quoted status ───────────────────────────────
        if (isReplyMode && (!quotedMsg || !quotedStanzaId)) {
            await sock.sendMessage(chatId, {
                text:
                    `🎩 Monsieur, pour publier en réponse à un statut :\n\n` +
                    `1️⃣ Ouvrez WhatsApp → Statuts\n` +
                    `2️⃣ Appuyez longuement sur le statut → Répondre\n` +
                    `3️⃣ Tapez *.gstatus reply <texte>* (ou joignez une image/vidéo)\n\n` +
                    `> _"Alfred attendra votre statut à citer, Monsieur."_ 🎩`
            }, { quoted: message });
            return;
        }

        // Extra contextInfo spread for reply posts
        const replyContext = isReplyMode ? buildStatusReplyContext() : {};
        const replyTag = isReplyMode ? ' ↩️' : '';

        // ── POST: image status ────────────────────────────────────────────────
        if (hasImage) {
            const buffer = await sock.downloadMediaMessage(message);
            await sock.sendMessage('status@broadcast', {
                image: buffer,
                caption: captionText || '',
                backgroundColor: '#1a1a2e',
                font: 3,
                ...replyContext
            });
            await sock.sendMessage(chatId, {
                text:
                    `🎩 *Alfred — Statut Publié*${replyTag}\n\n` +
                    `📸 Image publiée en statut avec succès.\n` +
                    (captionText ? `💬 Légende : _"${captionText}"_\n` : '') +
                    (isReplyMode ? `↩️ En réponse à un statut\n` : '') +
                    `\n> _"Votre histoire est visible de tous, Monsieur."_ 🎩`
            }, { quoted: message });

        // ── POST: video status ────────────────────────────────────────────────
        } else if (hasVideo) {
            const buffer = await sock.downloadMediaMessage(message);
            await sock.sendMessage('status@broadcast', {
                video: buffer,
                caption: captionText || '',
                backgroundColor: '#1a1a2e',
                ...replyContext
            });
            await sock.sendMessage(chatId, {
                text:
                    `🎩 *Alfred — Statut Publié*${replyTag}\n\n` +
                    `🎬 Vidéo publiée en statut avec succès.\n` +
                    (captionText ? `💬 Légende : _"${captionText}"_\n` : '') +
                    (isReplyMode ? `↩️ En réponse à un statut\n` : '') +
                    `\n> _"Votre histoire est visible de tous, Monsieur."_ 🎩`
            }, { quoted: message });

        // ── POST: text status ─────────────────────────────────────────────────
        } else {
            const formattedStatus =
                `🎩 *Maison VALENHART*\n\n` +
                `${captionText}\n\n` +
                `— _Alfred_ 🎩`;

            await sock.sendMessage('status@broadcast', {
                text: formattedStatus,
                backgroundColor: '#1a1a2e',
                font: 3,
                ...replyContext
            });
            await sock.sendMessage(chatId, {
                text:
                    `🎩 *Alfred — Statut Publié*${replyTag}\n\n` +
                    `📝 Statut texte publié :\n` +
                    `_"${captionText}"_\n` +
                    (isReplyMode ? `↩️ En réponse à un statut\n` : '') +
                    `\n> _"Votre histoire est visible de tous, Monsieur."_ 🎩`
            }, { quoted: message });
        }

    } catch (error) {
        console.error('gstatus error:', error.message);
        await sock.sendMessage(chatId, {
            text: `🎩 Un contretemps m'a empêché de publier ce statut, Monsieur : ${error.message}`
        }, { quoted: message });
    }
}

module.exports = { gstatusCommand };
