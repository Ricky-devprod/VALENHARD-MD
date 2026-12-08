const { addWelcome, delWelcome, isWelcomeOn, getWelcome } = require('../lib/index');
const { addGoodbye, delGoodBye, isGoodByeOn, getGoodbye } = require('../lib/index');
const isAdmin = require('../lib/isAdmin');
const fs = require('fs');
const path = require('path');

// ─── Default Alfred welcome image ────────────────────────────────────────────
const ALFRED_WELCOME_IMG = path.join(__dirname, '../assets/alfred_1.jpg');
const ALFRED_GOODBYE_IMG = path.join(__dirname, '../assets/alfred_2.jpg');

// ─── Placeholder de repli pour {description} quand le groupe n'en a pas ──────
function getDescriptionFragment(groupMetadata) {
    if (groupMetadata.desc && groupMetadata.desc.trim()) return groupMetadata.desc.trim();
    return `"Ce que vos yeux perçoivent n'est qu'un reflet — une ombre projetée sur le mur d'une vérité plus vaste, en attendant qu'une main y grave enfin des mots."`;
}

function applyPlaceholders(template, { user, groupName, memberCount, groupMetadata }) {
    return template
        .replace(/{user}/g, `@${user}`)
        .replace(/{group}/g, groupName)
        .replace(/{description}/g, getDescriptionFragment(groupMetadata))
        .replace(/{membercount}/gi, String(memberCount))
        .replace(/{count}/gi, String(memberCount));
}

// Garantit que le nombre de membres apparaît TOUJOURS, même si un message
// personnalisé plus ancien (enregistré avant cette fonctionnalité) ne
// contient pas {membercount} — sinon le compteur reste invisible sans que
// l'administrateur comprenne pourquoi.
function ensureMemberCountShown(text, rawTemplate, memberCount, label) {
    if (!rawTemplate) return text; // message par défaut : le compteur y est déjà intégré
    if (/{membercount}|{count}/i.test(rawTemplate)) return text; // déjà géré par applyPlaceholders
    return text + `\n\n👥 _${label}${memberCount}_`;
}

function getDefaultWelcomeText(user, groupName, memberCount, hasDescription) {
    const now = new Date();
    const date = now.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
    const time = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    const header =
        `🎄 *Bienvenue à la Maison VALENHART — Joyeux Noël !* ❄️\n\n` +
        `┏━━━━━━━━━━━━━━━━━━━━━┓\n` +
        `┃ 🕯️  @${user}\n` +
        `┃ 👥  Membre n°${memberCount}\n` +
        `┃ 📅  ${date}\n` +
        `┃ ⏰  ${time}\n` +
        `┗━━━━━━━━━━━━━━━━━━━━━┛\n\n`;

    // Pas de description de groupe : Alfred compose lui-même l'accueil,
    // dans un registre plus long et poétique — l'esprit de Noël (chaleur,
    // lumière, héritage) porté par la voix d'un majordome.
    if (!hasDescription) {
        return header +
            `*${groupName}* n'a pas encore gravé ses armoiries dans une description, Monsieur — qu'importe, Alfred s'en va tracer lui-même l'esprit des lieux à votre arrivée.\n\n` +
            `> _"En cette saison de lumières, une étoile veille sur chaque seuil — et ici, dans cette Maison, chaque invité est accueilli comme un membre de la famille."_\n\n` +
            `> _"Force, Honneur, Héritage, Monsieur — que la magie de Noël prolonge ces liens bien au-delà de cette nuit."_\n\n` +
            `> _"Vous voilà désormais l'âme numéro ${memberCount} à franchir ce seuil. Que votre présence y ajoute son propre éclat, aussi discret ou éclatant soit-il."_\n\n` +
            `Soyez le bienvenu sous ce toit, Monsieur. Alfred et la Maison VALENHART veilleront sur vous avec la discrétion et la loyauté qui siéent à leur rang. 🎩`;
    }

    return header +
        `*${groupName}* vous ouvre ses portes avec honneur.\n\n` +
        `> _"Bienvenue, Monsieur. La Maison VALENHART est entièrement_\n` +
        `> _à votre disposition. Alfred veille sur vous."_ 🎩`;
}

function getDefaultGoodbyeText(user, groupName, memberCount, hasDescription) {
    const time = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    const header =
        `🎄 *Au revoir — Maison VALENHART — Joyeux Noël* ❄️\n\n` +
        `┏━━━━━━━━━━━━━━━━━━━━━┓\n` +
        `┃ 🕯️  @${user}\n` +
        `┃ 👥  Il reste ${memberCount} âme(s) sous ce toit\n` +
        `┃ ⏰  ${time}\n` +
        `┗━━━━━━━━━━━━━━━━━━━━━┛\n\n`;

    // Pas de description de groupe : même registre long et poétique que
    // pour l'accueil, adapté au départ.
    if (!hasDescription) {
        return header +
            `*${groupName}* n'affiche encore aucune description, Monsieur — mais Alfred se doit, même dans l'absence, d'honorer chaque départ avec les mots qui conviennent.\n\n` +
            `> _"Toute chose qui s'élève finit par redescendre ; toute arrivée porte en elle la promesse d'un départ. Ce n'est là ni tragédie ni trahison — simplement le mouvement naturel des choses, semblable aux pétales qui se dispersent au vent sans jamais renier l'arbre qui les a portés."_\n\n` +
            `> _"Que votre chemin, où qu'il vous mène désormais, soit tracé par votre seule volonté, Monsieur — et non par l'illusion des autres."_\n\n` +
            `@${user} a quitté *${groupName}*. La Maison VALENHART vous souhaite bonne route. Vous serez, où que vous alliez, toujours reconnu de ceux qui savent voir au-delà des apparences. — Alfred 🎩`;
    }

    return header +
        `*@${user}* a quitté *${groupName}*.\n\n` +
        `> _"La Maison VALENHART vous souhaite bonne route, Monsieur._\n` +
        `> _Vous serez toujours le bienvenu."_ — Alfred 🎩`;
}

// ─── JOIN event ───────────────────────────────────────────────────────────────
async function handleJoinEvent(sock, id, participants) {
    try {
        if (!(await isWelcomeOn(id))) return;

        const groupMetadata = await sock.groupMetadata(id);
        const groupName = groupMetadata.subject;
        const customMessage = await getWelcome(id);
        const hasDescription = !!(groupMetadata.desc && groupMetadata.desc.trim());

        for (const participant of participants) {
            try {
                const jid = typeof participant === 'string' ? participant : (participant.id || '');
                const user = jid.split('@')[0];
                const memberCount = groupMetadata.participants.length;

                const text = customMessage
                    ? ensureMemberCountShown(
                        applyPlaceholders(customMessage, { user, groupName, memberCount, groupMetadata }),
                        customMessage, memberCount, 'Membre n°'
                      )
                    : getDefaultWelcomeText(user, groupName, memberCount, hasDescription);

                // Try to get profile picture
                let profilePic = null;
                try {
                    profilePic = await sock.profilePictureUrl(jid, 'image');
                } catch {}

                // Send with Alfred image as default visual
                const imgPath = ALFRED_WELCOME_IMG;
                if (fs.existsSync(imgPath)) {
                    await sock.sendMessage(id, {
                        image: fs.readFileSync(imgPath),
                        caption: text,
                        mentions: [jid]
                    });
                } else {
                    await sock.sendMessage(id, { text, mentions: [jid] });
                }

            } catch (e) {
                console.error('Welcome send error:', e.message);
            }
        }
    } catch (err) {
        console.error('handleJoinEvent error:', err.message);
    }
}

// ─── LEAVE event ──────────────────────────────────────────────────────────────
async function handleLeaveEvent(sock, id, participants) {
    try {
        if (!(await isGoodByeOn(id))) return;

        const groupMetadata = await sock.groupMetadata(id);
        const groupName = groupMetadata.subject;
        const customMessage = await getGoodbye(id);
        const hasDescription = !!(groupMetadata.desc && groupMetadata.desc.trim());

        for (const participant of participants) {
            try {
                const jid = typeof participant === 'string' ? participant : (participant.id || '');
                const user = jid.split('@')[0];
                const memberCount = groupMetadata.participants.length;

                const text = customMessage
                    ? ensureMemberCountShown(
                        applyPlaceholders(customMessage, { user, groupName, memberCount, groupMetadata }),
                        customMessage, memberCount, 'Membres restants : '
                      )
                    : getDefaultGoodbyeText(user, groupName, memberCount, hasDescription);

                const imgPath = ALFRED_GOODBYE_IMG;
                if (fs.existsSync(imgPath)) {
                    await sock.sendMessage(id, {
                        image: fs.readFileSync(imgPath),
                        caption: text,
                        mentions: [jid]
                    });
                } else {
                    await sock.sendMessage(id, { text, mentions: [jid] });
                }

            } catch (e) {
                console.error('Goodbye send error:', e.message);
            }
        }
    } catch (err) {
        console.error('handleLeaveEvent error:', err.message);
    }
}

// ─── .welcome command ─────────────────────────────────────────────────────────
async function welcomeCommand(sock, chatId, message, senderId, isSenderAdmin) {
    try {
        if (!chatId.endsWith('@g.us')) {
            await sock.sendMessage(chatId, {
                text: '🎩 Cette commande est réservée aux groupes, Monsieur.'
            }, { quoted: message });
            return;
        }
        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, {
                text: '🎩 Cette commande est réservée aux administrateurs, Monsieur.'
            }, { quoted: message });
            return;
        }

        const text = message.message?.conversation
            || message.message?.extendedTextMessage?.text || '';
        const args = text.trim().split(' ');
        const sub = (args[1] || '').toLowerCase();
        const rest = args.slice(2).join(' ').trim();

        if (sub === 'on') {
            await addWelcome(chatId, true, null);
            await sock.sendMessage(chatId, {
                text: `🎩 *Message de bienvenue activé, Monsieur.* ✅\n> _Alfred accueillera chaque nouveau membre avec honneur._ 🎩`
            }, { quoted: message });

        } else if (sub === 'off') {
            await delWelcome(chatId);
            await sock.sendMessage(chatId, {
                text: `🎩 *Message de bienvenue désactivé, Monsieur.* ❌`
            }, { quoted: message });

        } else if (sub === 'set' && rest) {
            await addWelcome(chatId, true, rest);
            await sock.sendMessage(chatId, {
                text: `🎩 *Message de bienvenue personnalisé enregistré, Monsieur.* ✅\n\n_Variables disponibles : {user} {group} {description} {membercount}_`
            }, { quoted: message });

        } else {
            await sock.sendMessage(chatId, {
                text: `🎩 *Alfred — Bienvenue*\n\n` +
                      `*.welcome on* — Activer\n` +
                      `*.welcome off* — Désactiver\n` +
                      `*.welcome set <message>* — Personnaliser\n\n` +
                      `> _Variables : {user} {group} {description} {membercount}_\n` +
                      `> _"Alfred accueille chaque membre avec dignité."_ 🎩`
            }, { quoted: message });
        }
    } catch (err) {
        console.error('welcomeCommand error:', err.message);
    }
}

// ─── .goodbye command ─────────────────────────────────────────────────────────
async function goodbyeCommand(sock, chatId, message, senderId, isSenderAdmin) {
    try {
        if (!chatId.endsWith('@g.us')) {
            await sock.sendMessage(chatId, {
                text: '🎩 Cette commande est réservée aux groupes, Monsieur.'
            }, { quoted: message });
            return;
        }
        if (!isSenderAdmin) {
            await sock.sendMessage(chatId, {
                text: '🎩 Cette commande est réservée aux administrateurs, Monsieur.'
            }, { quoted: message });
            return;
        }

        const text = message.message?.conversation
            || message.message?.extendedTextMessage?.text || '';
        const args = text.trim().split(' ');
        const sub = (args[1] || '').toLowerCase();
        const rest = args.slice(2).join(' ').trim();

        if (sub === 'on') {
            await addGoodbye(chatId, true, null);
            await sock.sendMessage(chatId, {
                text: `🎩 *Message d'au revoir activé, Monsieur.* ✅\n> _Alfred accompagnera chaque départ avec dignité._ 🎩`
            }, { quoted: message });

        } else if (sub === 'off') {
            await delGoodBye(chatId);
            await sock.sendMessage(chatId, {
                text: `🎩 *Message d'au revoir désactivé, Monsieur.* ❌`
            }, { quoted: message });

        } else if (sub === 'set' && rest) {
            await addGoodbye(chatId, true, rest);
            await sock.sendMessage(chatId, {
                text: `🎩 *Message d'au revoir personnalisé enregistré, Monsieur.* ✅\n\n_Variables disponibles : {user} {group} {description} {membercount}_`
            }, { quoted: message });

        } else {
            await sock.sendMessage(chatId, {
                text: `🎩 *Alfred — Au Revoir*\n\n` +
                      `*.goodbye on* — Activer\n` +
                      `*.goodbye off* — Désactiver\n` +
                      `*.goodbye set <message>* — Personnaliser\n\n` +
                      `> _Variables : {user} {group} {description} {membercount}_\n` +
                      `> _"Alfred accompagne chaque départ avec dignité."_ 🎩`
            }, { quoted: message });
        }
    } catch (err) {
        console.error('goodbyeCommand error:', err.message);
    }
}

module.exports = { welcomeCommand, goodbyeCommand, handleJoinEvent, handleLeaveEvent };
