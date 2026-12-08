/**
 * ╔══════════════════════════════════════════════════════════════════╗
 * ║  🎂  BIRTHDAY PARTY SYSTEM — MAISON VALENHART                   ║
 * ╠══════════════════════════════════════════════════════════════════╣
 * ║                                                                  ║
 * ║  ★ COMMANDES PRINCIPALES                                        ║
 * ║  .hbd @user         → Cérémonie complète d'anniversaire         ║
 * ║  .hbdrestore        → Restaure nom + desc d'origine             ║
 * ║                                                                  ║
 * ║  ★ MINI-COMMANDES PARTY                                         ║
 * ║  .hbdwish @user     → Message de vœux stylisé                   ║
 * ║  .hbdscan @user     → Scan RPG stats seulement                  ║
 * ║  .hbdcount @user    → Compte à rebours + confettis              ║
 * ║  .hbdgame @user     → Mini-jeu "Souffler les bougies"           ║
 * ║                                                                  ║
 * ║  ⚙️  Bot doit être admin | Owner/Sudo pour .hbd                  ║
 * ╚══════════════════════════════════════════════════════════════════╝
 */
'use strict';

const fs            = require('fs');
const path          = require('path');
const isOwnerOrSudo = require('../lib/isOwner');
const isAdmin       = require('../lib/isAdmin');

// ─── Persistance — sauvegarde état original du groupe ─────────────────────────
const HBD_STATE_PATH = path.join(__dirname, '../data/hbd_state.json');
function loadHbdState() {
    try { return JSON.parse(fs.readFileSync(HBD_STATE_PATH, 'utf8')); } catch { return {}; }
}
function saveHbdState(data) {
    fs.writeFileSync(HBD_STATE_PATH, JSON.stringify(data, null, 2));
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function norm(jid) {
    if (!jid || typeof jid !== 'string') return jid;
    return jid.includes(':') ? jid.split(':')[0] + '@s.whatsapp.net' : jid;
}
function tag(jid)  { return '@' + norm(jid).split('@')[0]; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function rng(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

// ─── Récupère le pseudo WhatsApp ──────────────────────────────────────────────
async function getPseudo(sock, jid) {
    const id = norm(jid);
    try {
        const name = await Promise.resolve(sock.getName(id));
        if (name && !name.startsWith('+') && !/^\d{6,}$/.test(name)) return name;
    } catch {}
    return tag(id);
}

// ─── Barre de progression ─────────────────────────────────────────────────────
function bar(val) {
    const filled = Math.round(val / 10);
    return '█'.repeat(filled) + '░'.repeat(10 - filled) + ' ' + val + '/100';
}

// ─── Stats RPG ────────────────────────────────────────────────────────────────
function generateStats() {
    return {
        joie:    rng(88, 99),
        charme:  rng(85, 99),
        sagesse: rng(75, 98),
        chance:  rng(90, 99),
        legende: rng(95, 100),
    };
}

// ─── Titres ───────────────────────────────────────────────────────────────────
const BIRTHDAY_TITLES = [
    '👑 Légende Vivante',      '🌟 Élu(e) des Étoiles',
    '💎 Joyau de la Maison',  '⚡ Porteur·se du Destin',
    '🔥 Flamme Éternelle',    '🌙 Gardien·ne des Rêves',
    '💫 Héros / Héroïne du Jour', '🏆 Champion·ne de la Vie',
    '🌈 Âme Rayonnante',      '🦋 Esprit Libre',
];
function pickTitle() { return BIRTHDAY_TITLES[rng(0, BIRTHDAY_TITLES.length - 1)]; }

// ─── Confettis ────────────────────────────────────────────────────────────────
const CONFETTI = ['🎊','🎉','🥳','🎈','🎁','🍰','🎂','✨','🌟','💫','⭐','🎀'];
function confettiLine(n) {
    n = n || 12;
    let s = '';
    for (let i = 0; i < n; i++) s += CONFETTI[rng(0, CONFETTI.length - 1)];
    return s;
}

// ─── Frames scan RPG ─────────────────────────────────────────────────────────
function buildScanFrame(step, pseudo) {
    const bars  = ['░░░░░░░░░░░░░░░░░░░░','▓▓▓▓░░░░░░░░░░░░░░░░','▓▓▓▓▓▓▓▓░░░░░░░░░░░░','▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░','▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░','▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓'];
    const pcts  = ['0%','20%','40%','60%','80%','100%'];
    const msgs  = [
        '⏳ _Initialisation du scanner VALENHART..._',
        '🔎 _Recherche du profil dans la base..._',
        '📡 _Synchronisation des données mystiques..._',
        '⚡ _Calcul de l\'aura d\'anniversaire..._',
        '🧬 _Analyse de la puissance célébratoire..._',
        '✅ _Profil complet détecté ! Données verrouillées._',
    ];
    return '╔══════════════════════════╗\n║  🔍  *SCAN EN COURS...*  ║\n╚══════════════════════════╝\n\n🎯 Cible : *' + pseudo + '*\n\n' + bars[step] + '  ' + pcts[step] + '\n' + msgs[step];
}

// ═══════════════════════════════════════════════════════════════════════════════
// ★  .hbd @user  — CÉRÉMONIE COMPLÈTE
// ═══════════════════════════════════════════════════════════════════════════════
async function hbdCommand(sock, chatId, message, senderId, mentionedJid, rawCmd) {
    try {
        const sid     = norm(senderId);
        const isOwner = message.key.fromMe || await isOwnerOrSudo(sid, sock, chatId);

        if (!isOwner) {
            return sock.sendMessage(chatId, { text: '🎩 *Alfred — HBD System*\n\n❌ Seul *l\'Owner ou un Sudo* peut déclencher la cérémonie d\'anniversaire.\n> _"Les grandes célébrations se méritent, Monsieur."_ 🎩' }, { quoted: message });
        }
        if (!chatId.endsWith('@g.us')) {
            return sock.sendMessage(chatId, { text: '🎩 La cérémonie *.hbd* n\'est disponible qu\'en groupe, Monsieur.' }, { quoted: message });
        }

        const birthdayPersonRaw = mentionedJid && mentionedJid[0];
        if (!birthdayPersonRaw) {
            return sock.sendMessage(chatId, { text:
'🎂 *Alfred — Cérémonie d\'Anniversaire*\n\n' +
'❌ Usage : *.hbd @personne <prénom>*\n\n' +
'Exemples :\n' +
'  • *.hbd @Kevin Kevin*\n' +
'  • *.hbd @Sophie Sophie*\n\n' +
'_Le prénom sert à personnaliser le nom du groupe._\n\n' +
'> _"Précisez qui nous célébrons, Monsieur."_ 🎩'
            }, { quoted: message });
        }

        const birthdayPerson = norm(birthdayPersonRaw);
        const botIsAdmin     = await isAdmin(sock, chatId, sock.user && sock.user.id || '');
        if (!botIsAdmin) {
            return sock.sendMessage(chatId, { text: '🎩 Alfred doit être *administrateur* pour la cérémonie complète, Monsieur.' }, { quoted: message });
        }

        // ── Extraire le <nom> personnalisé passé après le @tag ───────────────
        // Format: .hbd @user NomCustom
        // On retire ".hbd " puis on supprime la mention @xxxxxxx pour garder le reste
        let customName = '';
        if (rawCmd) {
            const afterCmd = rawCmd.replace(/^\.hbd\s+/i, ''); // retire ".hbd "
            // Retire toutes les mentions @123456 du texte
            customName = afterCmd.replace(/@\d+/g, '').trim();
        }

        // ── Récupérer pseudo WhatsApp (fallback si pas de customName) ─────────
        const pseudo    = await getPseudo(sock, birthdayPerson);
        // displayName = customName fourni OU pseudo WhatsApp
        const displayName = customName || pseudo;
        const title  = pickTitle();
        const stats  = generateStats();

        // ── Sauvegarder état original ────────────────────────────────────────
        const meta         = await sock.groupMetadata(chatId);
        const originalName = meta.subject || 'VALENHART';
        const originalDesc = meta.desc    || '';
        const state        = loadHbdState();
        state[chatId]      = { originalName, originalDesc, savedAt: Date.now() };
        saveHbdState(state);

        // ─── ÉTAPE 1 — Fermeture ─────────────────────────────────────────────
        await sock.sendMessage(chatId, {
            text: confettiLine(14) + '\n\n🔐 *VALENHART — PROTOCOLE HBD INITIÉ*\n\n🚫 _Verrouillage du groupe en cours..._\n⚙️ _Seuls les admins peuvent écrire pendant la cérémonie._\n🎯 _Cible : *' + displayName + '* ' + tag(birthdayPerson) + '_\n\n> _"Silence dans la salle. La fête commence."_ 🎩',
            mentions: [birthdayPerson]
        });
        await sleep(1000);
        try { await sock.groupSettingUpdate(chatId, 'announcement'); } catch {}

        // ─── ÉTAPE 2 — Scan RPG animé ────────────────────────────────────────
        let scanMsg = await sock.sendMessage(chatId, { text: buildScanFrame(0, displayName), mentions: [birthdayPerson] });
        for (let i = 1; i <= 5; i++) {
            await sleep(900);
            try {
                await sock.sendMessage(chatId, { text: buildScanFrame(i, displayName), edit: scanMsg.key });
            } catch {
                scanMsg = await sock.sendMessage(chatId, { text: buildScanFrame(i, displayName), mentions: [birthdayPerson] });
            }
        }
        await sleep(1200);

        // ─── ÉTAPE 3 — Fiche RPG ────────────────────────────────────────────
        await sock.sendMessage(chatId, {
            text: '╔═══════════════════════════════════╗\n║   🎂  *FICHE ANNIVERSAIRE*        ║\n║       *MAISON VALENHART*          ║\n╚═══════════════════════════════════╝\n\n🎀 *Nom de fête :*  *' + displayName + '*\n👤 *Pseudo WA :*   *' + pseudo + '*\n📞 *Contact :*     ' + tag(birthdayPerson) + '\n🏅 *Titre :*       ' + title + '\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n           📊 *STATS DU JOUR*\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n🎉 *Joie*      ' + bar(stats.joie) + '\n✨ *Charme*    ' + bar(stats.charme) + '\n🧠 *Sagesse*   ' + bar(stats.sagesse) + '\n🍀 *Chance*    ' + bar(stats.chance) + '\n⚡ *Légende*   ' + bar(stats.legende) + '\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🌟 *Statut :* HÉROS / HÉROÏNE DU JOUR\n🔥 *Puissance :* ██████████ MAX\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n> _"Les archives confirment :_\n> _aujourd\'hui appartient à *' + displayName + '*."_\n> — *Alfred* 🎩',
            mentions: [birthdayPerson]
        });
        await sleep(2000);

        // ─── ÉTAPE 4 — Renommer le groupe avec le PSEUDO ─────────────────────
        // ── Nom de groupe stylisé — plusieurs formats festifs au hasard ───────
        const nameStyles = [
            '🎂✨ Bon Anniversaire ' + displayName + ' ✨🎂',
            '🎉🎈 Happy Birthday ' + displayName + ' 🎈🎉',
            '👑💫 ' + displayName + ' — Le Jour de Ta Gloire 💫👑',
            '🌹🎂 C\'est Ton Jour, ' + displayName + ' 🎂🌹',
            '🥳🎊 ' + displayName + ' — La Star du Jour 🎊🥳',
            '💖🎂 Pour Toi ' + displayName + ', Avec Tout Notre Amour 🎂💖',
            '🌟🎉 ' + displayName + ' — Légende & Fierté 🎉🌟',
        ];
        const newGroupName = nameStyles[rng(0, nameStyles.length - 1)];

        // ── Description longue, poétique, love & birthday ────────────────────
        const newGroupDesc =
'🌸🎂🌸 — JOYEUX ANNIVERSAIRE ' + displayName.toUpperCase() + ' — 🌸🎂🌸\n\n' +
'✨ En ce jour béni, le ciel s\'illumine\n' +
'   rien que pour toi, ' + displayName + '.\n' +
'   Chaque étoile porte ton prénom.\n\n' +
'💖 L\'amour de ce groupe t\'enveloppe\n' +
'   comme une douce mélodie,\n' +
'   comme un souffle de printemps,\n' +
'   comme la lumière du matin.\n\n' +
'🎊 Que cette nouvelle année t\'apporte :\n' +
'   🌹 L\'amour sous toutes ses formes\n' +
'   💫 La réussite dans chaque projet\n' +
'   🍀 La chance à chaque carrefour\n' +
'   🌈 La joie qui ne s\'efface jamais\n' +
'   🏆 La gloire que tu mérites tant\n\n' +
'🕯️ Chaque bougie soufflée est une\n' +
'   victoire, une page tournée,\n' +
'   un nouveau chapitre qui commence.\n\n' +
'👑 Tu n\'es pas juste un membre —\n' +
'   tu es le cœur de cette Maison.\n' +
'   Une légende. Un pilier. Une lumière.\n\n' +
'🎀 ' + title + '\n\n' +
'━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
'🎩 — Alfred, Majordome VALENHART\n' +
'   « La Maison ne s\'incline que\n' +
'     devant les âmes exceptionnelles »\n' +
'━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
'🌸🎂🎉🎈💫🌹✨🥳🎊💖🎀👑🌸';

        try { await sock.groupUpdateSubject(chatId, newGroupName); } catch {}
        await sleep(700);
        try { await sock.groupUpdateDescription(chatId, newGroupDesc); } catch {}
        await sleep(700);

        await sock.sendMessage(chatId, {
            text: '⚙️ *Groupe transformé pour la fête !*\n\n📛 *Nouveau nom :* ' + newGroupName + '\n📝 *Description mise à jour* ✅\n\n> _"Le groupe porte désormais votre gloire, *' + displayName + '*."_ 🎩',
            mentions: [birthdayPerson]
        });
        await sleep(1500);

        // ─── ÉTAPE 5 — Mini-jeu des bougies ──────────────────────────────────
        const bougies  = rng(18, 30);
        const souffles = rng(1, 3);
        const res      = souffles === 1 ? '🏆 D\'un seul souffle légendaire !' : souffles === 2 ? '✨ En deux souffles magiques !' : '🎉 En trois souffles chanceux !';

        await sock.sendMessage(chatId, {
            text: '🕯️ *MINI-JEU — LES BOUGIES D\'ANNIVERSAIRE*\n\n🎂 Le gâteau de *' + displayName + '* arrive...\n' + '🕯️'.repeat(Math.min(bougies, 20)) + '\n\n📊 *Nombre de bougies :* ' + bougies + '\n💨 *Souffles nécessaires :* ' + souffles + '\n🏅 *Résultat :* ' + res + '\n\n> _"La tradition est respectée, Monsieur."_ 🎩',
            mentions: [birthdayPerson]
        });
        await sleep(2000);

        // ─── ÉTAPE 6 — Grand message anniversaire ────────────────────────────
        await sock.sendMessage(chatId, {
            text: confettiLine(14) + '\n' + confettiLine(14) + '\n\n╔══════════════════════════════════════╗\n║                                      ║\n║   🎂  *JOYEUX ANNIVERSAIRE !*  🎂    ║\n║                                      ║\n╚══════════════════════════════════════╝\n\n🌟 *La Maison VALENHART se lève pour toi,*\n👑 *' + displayName + '* — ' + tag(birthdayPerson) + ' !\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🏅 *Titre du jour :* ' + title + '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n💌 En ce jour exceptionnel, tu es\nentouré(e) de l\'amour de tout le groupe.\nQue le ciel t\'accorde tout ce que ton\ncœur désire cette nouvelle année. 🙏\n\n⚡ *Tu n\'es pas juste un membre —*\n*tu es une LÉGENDE de cette Maison.*\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🎊 *Tes stats de puissance aujourd\'hui :*\n\n🎉 Joie ....... ' + bar(stats.joie) + '\n✨ Charme ..... ' + bar(stats.charme) + '\n🧠 Sagesse .... ' + bar(stats.sagesse) + '\n🍀 Chance ..... ' + bar(stats.chance) + '\n⚡ Légende .... ' + bar(stats.legende) + '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n> _"Votre présence illumine notre Maison._\n> _Aujourd\'hui, c\'est votre règne."_\n> — *Alfred, Majordome VALENHART* 🎩\n\n' + confettiLine(14) + '\n' + confettiLine(14),
            mentions: [birthdayPerson]
        });
        await sleep(2500);

        // ─── ÉTAPE 7 — Réouverture ────────────────────────────────────────────
        try { await sock.groupSettingUpdate(chatId, 'not_announcement'); } catch {}
        await sleep(600);

        await sock.sendMessage(chatId, {
            text: '🔓 *Groupe réouvert !*\n\n' + confettiLine(12) + '\n\nVenez tous souhaiter un *Joyeux Anniversaire* à *' + displayName + '* ! 🎉🎂\n' + tag(birthdayPerson) + '\n\n💡 *.hbdwish @mention* → envoyer un vœu stylisé\n💡 *.hbdrestore* → restaurer le groupe (admin/owner)',
            mentions: [birthdayPerson]
        });

    } catch (error) {
        console.error('[HBD] error:', error.message);
        await sock.sendMessage(chatId, { text: '🎩 Un contretemps a interrompu la cérémonie : ' + error.message }, { quoted: message });
        try { await sock.groupSettingUpdate(chatId, 'not_announcement'); } catch {}
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// ★  .hbdrestore  — Restaure le groupe à son état original
// ═══════════════════════════════════════════════════════════════════════════════
async function hbdRestoreCommand(sock, chatId, message, senderId) {
    try {
        const sid     = norm(senderId);
        const isOwner = message.key.fromMe || await isOwnerOrSudo(sid, sock, chatId);
        let senderIsAdmin = false;
        try {
            const adminInfo = await isAdmin(sock, chatId, sid);
            senderIsAdmin   = adminInfo && adminInfo.isSenderAdmin;
        } catch {}

        if (!isOwner && !senderIsAdmin) {
            return sock.sendMessage(chatId, { text: '🎩 *Alfred — HBD Restore*\n\n❌ Seul un *admin ou l\'Owner* peut restaurer le groupe.' }, { quoted: message });
        }

        const state = loadHbdState();
        const saved = state[chatId];
        if (!saved) {
            return sock.sendMessage(chatId, { text: '🎩 *Aucune sauvegarde trouvée* pour ce groupe.\n_Alfred n\'a pas de précédent état à restaurer, Monsieur._' }, { quoted: message });
        }

        const botIsAdmin = await isAdmin(sock, chatId, sock.user && sock.user.id || '');
        if (!botIsAdmin) {
            return sock.sendMessage(chatId, { text: '🎩 Alfred doit être *administrateur* pour restaurer le groupe.' }, { quoted: message });
        }

        await sock.sendMessage(chatId, { text: '🔄 *VALENHART — RESTAURATION EN COURS...*\n\n⚙️ _Restauration du nom et de la description d\'origine..._' });
        await sleep(800);

        try { await sock.groupUpdateSubject(chatId, saved.originalName); } catch {}
        await sleep(500);
        if (saved.originalDesc) {
            try { await sock.groupUpdateDescription(chatId, saved.originalDesc); } catch {}
        }
        await sleep(500);

        delete state[chatId];
        saveHbdState(state);

        const ago = saved.savedAt ? '_(sauvegardé il y a ' + Math.round((Date.now() - saved.savedAt) / 60000) + ' min)_' : '';

        await sock.sendMessage(chatId, { text: '✅ *Groupe restauré avec succès !*\n\n📛 *Nom :* ' + saved.originalName + '\n📝 *Description :* Restaurée ✅\n' + ago + '\n\n> _"L\'ordre est rétabli dans la Maison VALENHART."_ 🎩' }, { quoted: message });

    } catch (error) {
        console.error('[HBD Restore] error:', error.message);
        await sock.sendMessage(chatId, { text: '🎩 Erreur lors de la restauration : ' + error.message }, { quoted: message });
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// ★  .hbdwish @user  — Message de vœux stylisé (tout le monde peut utiliser)
// ═══════════════════════════════════════════════════════════════════════════════
async function hbdWishCommand(sock, chatId, message, senderId, mentionedJid) {
    try {
        const birthdayPersonRaw = mentionedJid && mentionedJid[0];
        if (!birthdayPersonRaw) {
            return sock.sendMessage(chatId, { text: '🎂 Usage : *.hbdwish @personne*\n_Taguez la personne à qui vous souhaitez envoyer un vœu !_' }, { quoted: message });
        }

        const birthdayPerson = norm(birthdayPersonRaw);
        const pseudo         = await getPseudo(sock, birthdayPerson);
        const senderPseudo   = message.pushName || tag(norm(senderId));

        const wishes = [
            'Que tes rêves deviennent réalité, que tes projets prospèrent, et que cette année soit la plus belle de toutes !',
            'Le ciel t\'a choisi(e) pour briller aujourd\'hui. Profite de chaque instant, tu le mérites amplement !',
            'Ton énergie est contagieuse, ton sourire illumine tout. Que cette nouvelle année t\'apporte 10x plus de bonheur !',
            'Chaque bougie soufflée est une victoire de plus. Tu es une force de la nature, *' + pseudo + '* !',
            'La Maison VALENHART te salue. Que la chance soit ton alliée éternelle et que le succès t\'accompagne partout !',
        ];
        const wish = wishes[rng(0, wishes.length - 1)];

        await sock.sendMessage(chatId, {
            text: confettiLine(10) + '\n\n🎀 *VŒU D\'ANNIVERSAIRE*\n\n💌 De la part de *' + senderPseudo + '* :\n\n🎂 *Joyeux Anniversaire ' + pseudo + ' !*\n' + tag(birthdayPerson) + '\n\n' + wish + '\n\n' + confettiLine(10) + '\n\n> _"Chaque vœu compte, chaque sourire aussi."_ 🎩',
            mentions: [birthdayPerson]
        }, { quoted: message });

    } catch (error) { console.error('[HBD Wish] error:', error.message); }
}

// ═══════════════════════════════════════════════════════════════════════════════
// ★  .hbdscan @user  — Scan RPG rapide (sans modifier le groupe)
// ═══════════════════════════════════════════════════════════════════════════════
async function hbdScanCommand(sock, chatId, message, senderId, mentionedJid) {
    try {
        const birthdayPersonRaw = mentionedJid && mentionedJid[0];
        if (!birthdayPersonRaw) {
            return sock.sendMessage(chatId, { text: '🔍 Usage : *.hbdscan @personne*\n_Scannez les stats d\'anniversaire de quelqu\'un !_' }, { quoted: message });
        }

        const birthdayPerson = norm(birthdayPersonRaw);
        const pseudo         = await getPseudo(sock, birthdayPerson);
        const title          = pickTitle();
        const stats          = generateStats();

        const lightFrames = [
            '🔍 _Scan de *' + pseudo + '* en cours..._\n░░░░░░░░░░  0%',
            '🔍 _Analyse des données..._\n▓▓▓▓▓░░░░░  50%',
            '✅ _Analyse complète !_\n▓▓▓▓▓▓▓▓▓▓  100%',
        ];

        let msg = await sock.sendMessage(chatId, { text: lightFrames[0], mentions: [birthdayPerson] });
        for (let i = 1; i < lightFrames.length; i++) {
            await sleep(800);
            try { await sock.sendMessage(chatId, { text: lightFrames[i], edit: msg.key }); }
            catch { msg = await sock.sendMessage(chatId, { text: lightFrames[i] }); }
        }
        await sleep(700);

        await sock.sendMessage(chatId, {
            text: '╔══════════════════════════════════╗\n║  🎂  *SCAN HBD — ' + pseudo.toUpperCase().slice(0, 14) + '*\n╚══════════════════════════════════╝\n\n👤 *Pseudo :* *' + pseudo + '*\n🏅 *Titre :*  ' + title + '\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n🎉 Joie ....... ' + bar(stats.joie) + '\n✨ Charme ..... ' + bar(stats.charme) + '\n🧠 Sagesse .... ' + bar(stats.sagesse) + '\n🍀 Chance ..... ' + bar(stats.chance) + '\n⚡ Légende .... ' + bar(stats.legende) + '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n> _"Analyse terminée par les archives VALENHART."_ 🎩',
            mentions: [birthdayPerson]
        }, { quoted: message });

    } catch (error) { console.error('[HBD Scan] error:', error.message); }
}

// ═══════════════════════════════════════════════════════════════════════════════
// ★  .hbdcount @user  — Compte à rebours + rafale de confettis
// ═══════════════════════════════════════════════════════════════════════════════
async function hbdCountCommand(sock, chatId, message, senderId, mentionedJid) {
    try {
        const birthdayPersonRaw = mentionedJid && mentionedJid[0];
        if (!birthdayPersonRaw) {
            return sock.sendMessage(chatId, { text: '🎈 Usage : *.hbdcount @personne*' }, { quoted: message });
        }

        const birthdayPerson = norm(birthdayPersonRaw);
        const pseudo         = await getPseudo(sock, birthdayPerson);

        const frames = [
            '⏳ *3...*\n\n🎂 _Préparez-vous à célébrer *' + pseudo + '* !_',
            '⏳ *2...*\n\n🎈 _Les confettis sont prêts..._',
            '⏳ *1...*\n\n🎊 _Le grand moment arrive..._',
        ];

        let cMsg = await sock.sendMessage(chatId, { text: frames[0], mentions: [birthdayPerson] });
        for (let i = 1; i < frames.length; i++) {
            await sleep(1200);
            try { await sock.sendMessage(chatId, { text: frames[i], edit: cMsg.key }); }
            catch { cMsg = await sock.sendMessage(chatId, { text: frames[i] }); }
        }
        await sleep(1200);

        for (let i = 0; i < 3; i++) {
            await sock.sendMessage(chatId, { text: confettiLine(16) + '\n' + confettiLine(16) + '\n' + confettiLine(16) });
            await sleep(500);
        }

        await sock.sendMessage(chatId, {
            text: '🎊🎉🎂 *JOYEUX ANNIVERSAIRE ' + pseudo.toUpperCase() + ' !* 🎂🎉🎊\n\n' + tag(birthdayPerson) + ' 👑\n\n' + confettiLine(14) + '\n\n> _"Que la célébration commence !"_ 🎩',
            mentions: [birthdayPerson]
        });

    } catch (error) { console.error('[HBD Count] error:', error.message); }
}

// ═══════════════════════════════════════════════════════════════════════════════
// ★  .hbdgame @user  — Mini-jeu "Souffler les bougies"
// ═══════════════════════════════════════════════════════════════════════════════
async function hbdGameCommand(sock, chatId, message, senderId, mentionedJid) {
    try {
        const birthdayPersonRaw = mentionedJid && mentionedJid[0];
        if (!birthdayPersonRaw) {
            return sock.sendMessage(chatId, { text: '🕯️ Usage : *.hbdgame @personne*' }, { quoted: message });
        }

        const birthdayPerson = norm(birthdayPersonRaw);
        const pseudo         = await getPseudo(sock, birthdayPerson);
        const bougies        = rng(10, 25);
        const souffles       = rng(1, 4);
        const xp             = bougies * rng(8, 15);

        const scoreMsg = souffles === 1 ? '🏆 *LÉGENDAIRE !* D\'un seul souffle ! ⚡' :
                         souffles === 2 ? '🥇 *EXCELLENT !* En deux souffles ! 💪' :
                         souffles === 3 ? '🥈 *BIEN JOUÉ !* En trois souffles ! 👍' :
                                         '🥉 *PAS MAL !* En quatre souffles !';
        const stars = souffles === 1 ? '⭐⭐⭐⭐⭐' : souffles === 2 ? '⭐⭐⭐⭐' : souffles === 3 ? '⭐⭐⭐' : '⭐⭐';
        const bRow   = '🕯️'.repeat(Math.min(bougies, 20));

        let gMsg = await sock.sendMessage(chatId, {
            text: '🎂 *MINI-JEU — SOUFFLER LES BOUGIES*\n\n🎯 Fêté(e) : *' + pseudo + '*\n🕯️ *' + bougies + ' bougies* sur le gâteau !\n\n' + bRow + '\n\n💨 *' + pseudo + ' inspire profondément...*',
            mentions: [birthdayPerson]
        });

        await sleep(1500);
        try { await sock.sendMessage(chatId, { text: '🎂 *MINI-JEU — SOUFFLER LES BOUGIES*\n\n🎯 Fêté(e) : *' + pseudo + '*\n\n' + '🕯️'.repeat(Math.floor(Math.min(bougies,20)/2)) + '\n\n💨 *Souffle 1... les premières bougies s\'éteignent !*', edit: gMsg.key }); } catch {}
        await sleep(1500);
        try { await sock.sendMessage(chatId, { text: '🎂 *MINI-JEU — SOUFFLER LES BOUGIES*\n\n🎯 Fêté(e) : *' + pseudo + '*\n\n🎂 *Toutes les bougies sont éteintes !* 💨\n\n✨ *Résultat final !*', edit: gMsg.key }); } catch {}
        await sleep(1000);

        await sock.sendMessage(chatId, {
            text: '╔══════════════════════════════════╗\n║  🎮  *RÉSULTAT DU JEU*           ║\n╚══════════════════════════════════╝\n\n🎂 *' + pseudo + '* a soufflé ' + bougies + ' bougies !\n\n💨 *Souffles :* ' + souffles + '\n' + scoreMsg + '\n\n⭐ *Score :* ' + stars + '\n💫 *XP Anniversaire :* +' + xp + ' points\n\n' + confettiLine(12) + '\n\n> _"Performance enregistrée dans les archives."_\n> — *Alfred* 🎩',
            mentions: [birthdayPerson]
        });

    } catch (error) { console.error('[HBD Game] error:', error.message); }
}

module.exports = {
    hbdCommand,
    hbdRestoreCommand,
    hbdWishCommand,
    hbdScanCommand,
    hbdCountCommand,
    hbdGameCommand,
};
