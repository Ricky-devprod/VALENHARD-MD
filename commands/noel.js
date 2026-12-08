// 🎄 THÈME NOËL — Maison VALENHART : "Force, Honneur, Héritage"
const fs   = require('fs');
const path = require('path');

const POSTER = path.join(__dirname, '../assets/noel_intro.jpg');
const THEME  = path.join(__dirname, '../assets/noel_theme.mp3');

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function daysUntilChristmas() {
    const now = new Date();
    let xmas = new Date(now.getFullYear(), 11, 25);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (today > xmas) xmas = new Date(now.getFullYear() + 1, 11, 25);
    return Math.round((xmas - today) / 86400000);
}

const VOEUX = [
    "Que cette nuit de Noël illumine votre foyer de chaleur, de paix et de joie, Monsieur.",
    "Force, Honneur, Héritage — que la Maison VALENHART vous comble de bonheur en cette sainte nuit.",
    "Que chaque étoile du sapin porte un de vos rêves jusqu'au ciel cette année.",
    "Que l'année qui vient vous offre autant de lumière que ce sapin en cette nuit étoilée.",
    "Que les liens qui nous unissent demeurent éternels, comme la neige qui veille sur le château.",
    "Joyeux Noël ! Que votre table soit généreuse et votre cœur plus encore.",
    "Alfred vous souhaite un Noël féerique, entouré de ceux que vous aimez.",
    "Que la magie de Noël vous accompagne bien au-delà de cette nuit, Monsieur.",
];

const CADEAUX = [
    "🎁 Un manteau noir brodé aux armoiries de la Maison VALENHART",
    "🎁 Une couronne d'argent ornée d'améthystes",
    "🎁 Un nœud de velours violet pour les grandes occasions",
    "🎁 Un livre ancien relié de cuir : l'Héritage des VALENHART",
    "🎁 Une boule à neige contenant le château de la Dynastie",
    "🎁 Un bon pour une soirée entière de musique et de bougies",
    "🎁 Une rose écarlate éternelle sous cloche de verre",
    "🎁 Une écharpe tricotée main aux couleurs violet et noir",
    "🎁 Un coffret de chocolats chauds de la Maison",
    "🎁 Un ticket d'or : un vœu exaucé par Alfred (sous conditions)",
];

const SAPIN =
`          ⭐
         🎄
        ✨🎄✨
       🎄🎁🎄🎄
      🎄🎄✨🎄🎄🎄
     🎄🎄🎄🎄🎁🎄🎄
    ✨🎄🎄🎄🎄🎄🎄✨
          🟫🟫
   🎁🎁  🟫🟫  🎁🎁`;

function parseArgs(userMessage) {
    const parts = userMessage.trim().split(/\s+/);
    return { cmd: parts[0].toLowerCase(), args: parts.slice(1).join(' ') };
}

async function sendPoster(sock, chatId, caption, message) {
    try {
        if (fs.existsSync(POSTER)) {
            await sock.sendMessage(chatId, {
                image: fs.readFileSync(POSTER), caption, mimetype: 'image/jpeg'
            }, { quoted: message });
            return;
        }
    } catch (e) { console.error('Noël poster error:', e.message); }
    await sock.sendMessage(chatId, { text: caption }, { quoted: message });
}

async function noelCommand(sock, chatId, message, userMessage, senderId) {
    const { cmd, args } = parseArgs(userMessage);
    const days = daysUntilChristmas();

    switch (cmd) {
        // ── .noel — carte principale du thème ──
        case '.noel': {
            const caption =
                '┏━━━━━━━━━━━━━━━━━━━━━━━┓\n┃  🎄 *DYNASTIE VALENHART*\n┗━━━━━━━━━━━━━━━━━━━━━━━┛\n\n' +
                '╭────〔 ❄️ THÈME NOËL 〕────\n' +
                (days === 0 ? '│ 🎅 *C\'est Noël aujourd\'hui !*\n' : `│ ⏳ Noël dans *${days} jour(s)*\n`) +
                '│ ➤ .voeux [nom]\n│ ➤ .cadeau\n│ ➤ .sapin\n│ ➤ .compte\n│ ➤ .santa\n│ ➤ .secretsanta\n│ ➤ .noelmusic\n' +
                '╰──────────────────────────\n\n' +
                '> _"Force, Honneur, Héritage — Joyeux Noël, Monsieur."_\n> — *Alfred* 🎩';
            await sendPoster(sock, chatId, caption, message);
            break;
        }

        // ── .voeux [nom] — un vœu de Noël ──
        case '.voeux': {
            const cible = args || 'vous';
            await sock.sendMessage(chatId, {
                text: `🎄 *Vœux de Noël pour ${cible}*\n\n> _"${pick(VOEUX)}"_\n\n🎩 — *Alfred, au nom de la Dynastie VALENHART* ❄️`
            }, { quoted: message });
            break;
        }

        // ── .cadeau — cadeau surprise ──
        case '.cadeau': {
            await sock.sendMessage(chatId, {
                text: `🎅 *Le Père Noël dépose sous votre sapin...*\n\n${pick(CADEAUX)}\n\n🎩 _Alfred espère que ce présent vous honore, Monsieur._`
            }, { quoted: message });
            break;
        }

        // ── .sapin — sapin en émojis ──
        case '.sapin': {
            await sock.sendMessage(chatId, {
                text: `${SAPIN}\n\n❄️ *Joyeux Noël de la Maison VALENHART !* ❄️`
            }, { quoted: message });
            break;
        }

        // ── .compte — compte à rebours ──
        case '.compte': {
            const txt = days === 0
                ? '🎅🎄 *C\'EST NOËL !* Joyeux Noël à toute la Maison VALENHART ! 🎁'
                : `⏳ *Compte à rebours de Noël*\n\n🎄 Il reste *${days} jour(s)* avant le 25 décembre.\n\n🎩 _Alfred prépare déjà le château, Monsieur._`;
            await sock.sendMessage(chatId, { text: txt }, { quoted: message });
            break;
        }

        // ── .santa [question] — sage ou vilain ? ──
        case '.santa': {
            const sage = Math.random() < 0.7;
            const nom = args || 'Vous';
            await sock.sendMessage(chatId, {
                text: `🎅 *Le Père Noël consulte sa liste...*\n\n📜 *${nom}* — ` +
                      (sage ? '✅ *SAGE* cette année ! Un beau cadeau vous attend 🎁' : '❌ *VILAIN* cette année... du charbon pour vous ! 🪨') +
                      '\n\n🎩 _Il n\'est jamais trop tard pour se racheter, Monsieur._'
            }, { quoted: message });
            break;
        }

        // ── .noelmusic — le thème musical ──
        case '.noelmusic': {
            if (fs.existsSync(THEME)) {
                await sock.sendMessage(chatId, {
                    audio: fs.readFileSync(THEME), mimetype: 'audio/mpeg', ptt: false
                }, { quoted: message });
            } else {
                await sock.sendMessage(chatId, { text: '🎩 Le thème de Noël est introuvable, Monsieur.' }, { quoted: message });
            }
            break;
        }

        // ── .secretsanta — tirage au sort en groupe (envoi privé) ──
        case '.secretsanta': {
            if (!chatId.endsWith('@g.us')) {
                await sock.sendMessage(chatId, { text: '🎩 Le Père Noël Secret se joue en groupe, Monsieur.' }, { quoted: message });
                break;
            }
            const meta = await sock.groupMetadata(chatId);
            const botId = (sock.user?.id || '').split(':')[0] + '@s.whatsapp.net';
            const members = meta.participants.map(p => p.id).filter(id => id !== botId);
            if (members.length < 3) {
                await sock.sendMessage(chatId, { text: '🎩 Il faut au moins 3 participants, Monsieur.' }, { quoted: message });
                break;
            }
            // Mélange (Fisher-Yates) puis chaîne circulaire : personne ne se tire lui-même
            const order = [...members];
            for (let i = order.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [order[i], order[j]] = [order[j], order[i]];
            }
            let sent = 0;
            for (let i = 0; i < order.length; i++) {
                const giver = order[i];
                const receiver = order[(i + 1) % order.length];
                try {
                    await sock.sendMessage(giver, {
                        text: `🎅 *PÈRE NOËL SECRET — ${meta.subject}*\n\nVous offrez un cadeau à : @${receiver.split('@')[0]} 🎁\n\n🤫 _Gardez le secret, Monsieur !_`,
                        mentions: [receiver]
                    });
                    sent++;
                } catch (e) { console.error('Secret Santa DM error:', e.message); }
                await new Promise(r => setTimeout(r, 1200));
            }
            await sock.sendMessage(chatId, {
                text: `🎄 *Tirage terminé !* ${sent}/${order.length} participants ont reçu leur mission en privé. 🤫🎁`
            }, { quoted: message });
            break;
        }
    }
}

module.exports = noelCommand;
