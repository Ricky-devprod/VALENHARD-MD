/**
 * 🎩 HELP / MENU — MAISON VALENHART
 * Alfred se présente, affiche les stats du joueur + banque familiale,
 * puis envoie le menu complet.
 */
'use strict';

const fs   = require('fs');
const path = require('path');
const fetch = require('node-fetch');

const { getUser, fmt }                          = require('./economy');
const { getUserXP, getLevel, getTitle, CLASSES } = require('./rank');
const settings = require('../settings');

const COIN        = '🪙';
const BANNER_PATH = path.join(__dirname, '../assets/valenhart_banner.png');
const RPG_PATH    = path.join(__dirname, '../data/rpgData.json');
const BANQUE_PATH = path.join(__dirname, '../data/banque_familiale.json');

// ── Prélude d'Alfred : l'invocation avant l'ouverture des registres ──
const ALFRED_INTRO_IMG = path.join(__dirname, '../assets/noel_intro.jpg');
const ALFRED_THEME     = path.join(__dirname, '../assets/noel_theme.mp3');
const ALFRED_INVOCATION =
    '🎄 *Joyeux Noël de la part de la Dynastie VALENHART* ❄️\n\n' +
    '> _"Force, Honneur, Héritage — que cette nuit de Noël illumine la Maison, Monsieur."_\n' +
    '> — *Alfred* 🎩';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Empêche un envoi/edit réseau bloqué de figer toute la commande — si ça ne
// répond pas dans le délai, on abandonne cette étape et on continue plutôt
// que de rester coincé sur "initialisation".
function withTimeout(promise, ms, fallback = null) {
    return Promise.race([
        promise.catch(() => fallback),
        new Promise((resolve) => setTimeout(() => resolve(fallback), ms))
    ]);
}

// ── Barre de chargement — "THEME : NOËL" ──
function loadBarFrame(pct) {
    const total  = 15;
    const filled = Math.round((pct / 100) * total);
    const bar    = '▓'.repeat(filled) + '░'.repeat(total - filled);
    return (
        '🎄 *MAISON VALENHART — INITIALISATION* ❄️\n\n' +
        '⚙️ _Chargement du thème de Noël..._\n' +
        `[${bar}] ${pct}%\n\n` +
        '🎵 *THEME : NOËL*'
    );
}

async function playLoadingBar(sock, chatId, message) {
    const STEP_TIMEOUT = 4000; // 4s max par étape — jamais plus de ~8s au total
    try {
        const steps  = [0, 50, 100]; // 3 paliers : rapide mais visible
        const loadMsg = await withTimeout(
            sock.sendMessage(chatId, { text: loadBarFrame(steps[0]) }, { quoted: message }),
            STEP_TIMEOUT
        );
        if (!loadMsg) return; // l'envoi initial a traîné — on n'insiste pas, la commande continue

        for (let i = 1; i < steps.length; i++) {
            await sleep(350);
            const edited = await withTimeout(
                sock.sendMessage(chatId, { text: loadBarFrame(steps[i]), edit: loadMsg.key }),
                STEP_TIMEOUT
            );
            if (!edited) break; // édition bloquée/échouée — on abandonne la barre, pas la commande
        }
    } catch (e) { console.error('Alfred loading bar error:', e.message); }
}

function loadRpg()    { try { return JSON.parse(fs.readFileSync(RPG_PATH));    } catch { return {}; } }
function loadBanque() { try { return JSON.parse(fs.readFileSync(BANQUE_PATH)); } catch { return { total: 0 }; } }

function norm(jid) {
    if (!jid || typeof jid !== 'string') return jid;
    return jid.includes(':') ? jid.split(':')[0] + '@s.whatsapp.net' : jid;
}

function fmtBig(n) {
    if (n >= 1_000_000_000_000) return fmt(Math.floor(n/1_000_000_000_000)) + ' Trd 🔱';
    if (n >= 1_000_000_000)     return fmt(Math.floor(n/1_000_000_000))     + ' Mrd 💎';
    if (n >= 1_000_000)         return fmt(Math.floor(n/1_000_000))         + ' M 💰';
    return fmt(n);
}

function xpBar(xp, level) {
    const LEVELS = [0,100,250,500,900,1400,2000,2800,3800,5000,6500,8500,
                    11000,14000,18000,23000,29000,36000,45000,55000,
                    70000,90000,120000,160000,210000];
    if (level >= 25) return '██████████ 🔱 *MAX*';
    const prev = LEVELS[level-1] || 0;
    const next = LEVELS[level]   || LEVELS[LEVELS.length-1];
    const pct  = Math.min(10, Math.round(((xp-prev)/(next-prev))*10));
    return '█'.repeat(Math.max(0,pct)) + '░'.repeat(10-Math.max(0,pct));
}

// ─── Salutations selon l'heure ─────────────────────────────────────────────
function salutation() {
    const h = new Date().getHours();
    if (h < 6)  return 'Bonsoir, Maître';
    if (h < 12) return 'Bonjour, Maître';
    if (h < 18) return 'Bon après-midi, Maître';
    return 'Bonsoir, Maître';
}

// ═══════════════════════════════════════════════════════════════════════════════
// MESSAGE 1 — Alfred se présente + stats joueur (avec la photo)
// ═══════════════════════════════════════════════════════════════════════════════
function buildAlfredCard(senderId, chatId) {
    const sid    = norm(senderId);
    const phone  = sid.split('@')[0];

    // Stats économiques
    const eco    = getUser(sid);
    const wallet = eco.coins || 0;
    const bank   = eco.bank  || 0;
    const total  = wallet + bank;

    // Stats RPG
    const xp     = getUserXP(chatId, sid);
    const level  = getLevel(xp);
    const rpg    = loadRpg();

    // IMPORTANT: rank.js stocke la classe avec la clé "chatId::jid"
    // On cherche d'abord avec la clé complète, sinon on parcourt toutes les clés
    const fullKey = chatId + '::' + sid;
    let userData  = rpg[fullKey] || null;

    // Si pas trouvé avec chatId, chercher dans tous les groupes (l'utilisateur peut avoir choisi sa classe dans un autre groupe)
    if (!userData || !userData.classe) {
        for (const [key, val] of Object.entries(rpg)) {
            if (key.endsWith('::' + sid) && val && val.classe) {
                userData = val;
                break;
            }
        }
    }
    if (!userData) userData = {};

    const className = userData.classe || null;
    const clsInfo   = className ? CLASSES[className] : null;
    const title     = className ? getTitle(className, level) : 'Aventurier';
    const clsEmoji  = clsInfo ? clsInfo.emoji : '⚔️';
    const clsName   = clsInfo ? clsInfo.name  : 'Sans Classe';

    // Banque familiale
    const banque = loadBanque();
    const bTotal = banque.total || 0;

    const M = settings.botOwner || 'SULTAN LUCIEN VALENHART';

    return (
        '❄️ 🎄 ❄️ 🎄 ❄️ 🎄 ❄️\n🎩 *— Alfred, Majordome de la Maison VALENHART —*\n🎅 _Édition Noël — Dynastie VALENHART_\n\n'

      + salutation() + ' ! 🎄 *Joyeux Noël !*\n\n'

      + '_Je suis *Alfred*, votre serviteur dévoué._\n'
      + '_Gardien de la Maison *VALENHART*, à votre service_\n'
      + '_depuis la nuit des temps... ou presque._ 🎭\n\n'

      + '┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄\n\n'

      + '⚜️ *MAISON VALENHART*\n'
      + '> _Force — Honneur — Héritage_\n'
      + '> Sous la direction de *' + M + '*\n\n'

      + '┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄\n\n'

      + '🗡️ *VOTRE FICHE, ' + phone + '*\n\n'

      + clsEmoji + ' *Classe :*  ' + clsName + '\n'
      + '🏅 *Titre :*   ' + title + '\n'
      + '⚡ *Niveau :*  ' + level + '  ┃  *XP :* ' + fmt(xp) + '\n'
      + '     [' + xpBar(xp, level) + ']\n\n'

      + '💰 *FORTUNE PERSONNELLE*\n'
      + '  👝 Portefeuille : *' + fmt(wallet) + ' ' + COIN + '*\n'
      + '  🏦 Banque perso : *' + fmt(bank)   + ' ' + COIN + '*\n'
      + '  💎 Total        : *' + fmt(total)   + ' ' + COIN + '*\n\n'

      + '🏰 *TRÉSORERIE — MAISON VALENHART*\n'
      + '  💼 Fonds familiaux : *' + fmtBig(bTotal) + ' ' + COIN + '*\n'
      + '  ♾️  Limite          : *ILLIMITÉE*\n'
      + '  🛡️  Statut          : Ouverte à tous les membres\n\n'

      + '┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄\n\n'

      + '_Voici le menu des services que je mets_\n'
      + '_à votre disposition, Monsieur._ 👇'
    );
}

// ═══════════════════════════════════════════════════════════════════════════════
// MESSAGE 2 — Menu complet
// ═══════════════════════════════════════════════════════════════════════════════
function buildMenu() {
    const V = settings.version || '3.0.0';
    return (
        '┏━━━━━━━━━━━━━━━━━━━━━━━┓\n'
      + '┃  🎄  *MENU NOËL — ALFRED v' + V + '*  ❄️\n'
      + '┃  _Maison VALENHART_\n'
      + '┗━━━━━━━━━━━━━━━━━━━━━━━┛\n\n'

      + '╭────〔 🌐 GÉNÉRAL 〕────\n'
      + '│ ➤ .help\n'
      + '│ ➤ .ping\n'
      + '│ ➤ .alive\n'
      + '│ ➤ .owner\n'
      + '│ ➤ .settings\n'
      + '│ ➤ .tts\n'
      + '│ ➤ .translate\n'
      + '│ ➤ .weather\n'
      + '│ ➤ .news\n'
      + '│ ➤ .lyrics\n'
      + '│ ➤ .joke\n'
      + '│ ➤ .quote\n'
      + '│ ➤ .fact\n'
      + '│ ➤ .8ball\n'
      + '│ ➤ .ss\n'
      + '│ ➤ .url\n'
      + '│ ➤ .vv\n'
      + '│ ➤ .groupinfo\n'
      + '│ ➤ .register        → carte d\'identité fandom (ID communauté)\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 👑 ADMIN GROUPE 〕────\n'
      + '│ ➤ .ban\n'
      + '│ ➤ .unban\n'
      + '│ ➤ .kick\n'
      + '│ ➤ .kickall\n'
      + '│ ➤ .promote\n'
      + '│ ➤ .demote\n'
      + '│ ➤ .mute\n'
      + '│ ➤ .unmute\n'
      + '│ ➤ .warn\n'
      + '│ ➤ .warnings\n'
      + '│ ➤ .delete\n'
      + '│ ➤ .clear\n'
      + '│ ➤ .tag\n'
      + '│ ➤ .tagall\n'
      + '│ ➤ .tagnotadmin\n'
      + '│ ➤ .hidetag\n'
      + '│ ➤ .resetlink\n'
      + '│ ➤ .antilink\n'
      + '│ ➤ .antitag\n'
      + '│ ➤ .antibadword\n'
      + '│ ➤ .welcome\n'
      + '│ ➤ .goodbye\n'
      + '│ ➤ .setgname\n'
      + '│ ➤ .setgdesc\n'
      + '│ ➤ .setgpp\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🔧 OWNER 〕────\n'
      + '│ ➤ .mode\n'
      + '│ ➤ .clearsession\n'
      + '│ ➤ .cleartmp\n'
      + '│ ➤ .update\n'
      + '│ ➤ .setpp\n'
      + '│ ➤ .sudo\n'
      + '│ ➤ .antidelete\n'
      + '│ ➤ .anticall\n'
      + '│ ➤ .autoread\n'
      + '│ ➤ .autotyping\n'
      + '│ ➤ .autostatus\n'
      + '│ ➤ .gstatus\n'
      + '│ ➤ .pmblocker\n'
      + '│ ➤ .mention\n'
      + '│ ➤ .setmention\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🖼️ MÉDIAS & STICKERS 〕────\n'
      + '│ ➤ .sticker\n'
      + '│ ➤ .simage\n'
      + '│ ➤ .crop\n'
      + '│ ➤ .blur\n'
      + '│ ➤ .attp\n'
      + '│ ➤ .removebg\n'
      + '│ ➤ .remini\n'
      + '│ ➤ .emojimix\n'
      + '│ ➤ .tgsticker\n'
      + '│ ➤ .take\n'
      + '│ ➤ .meme\n'
      + '│ ➤ .gif\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🤖 ORACLE I.A. 〕────\n'
      + '│ ➤ .gpt\n'
      + '│ ➤ .gemini\n'
      + '│ ➤ .imagine\n'
      + '│ ➤ .sora\n'
      + '│ ➤ .chatbot\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🎮 JEUX 〕────\n'
      + '│ ➤ .tictactoe\n'
      + '│ ➤ .p4\n'
      + '│ ➤ .pfc\n'
      + '│ ➤ .hangman\n'
      + '│ ➤ .trivia\n'
      + '│ ➤ .truth\n'
      + '│ ➤ .dare\n'
      + '│ ➤ .8ball\n'
      + '│ ➤ .ship\n'
      + '│ ➤ .simp\n'
      + '│ ➤ .wasted\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🎄 THÈME NOËL 〕────\n'
      + '│ ➤ .noel\n'
      + '│ ➤ .voeux [nom]\n'
      + '│ ➤ .cadeau\n'
      + '│ ➤ .sapin\n'
      + '│ ➤ .compte\n'
      + '│ ➤ .santa\n'
      + '│ ➤ .secretsanta\n'
      + '│ ➤ .noelmusic\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🐺 LOUP-GAROU 〕────\n'
      + '│ 🎮 *Groupe :*\n'
      + '│ ➤ !loup\n'
      + '│ ➤ !join\n'
      + '│ ➤ !start\n'
      + '│ ➤ !stop\n'
      + '│ ➤ !players\n'
      + '│ ➤ !guide\n'
      + '│\n'
      + '│ 📩 *DM bot :*\n'
      + '│ ➤ vote [numéro tél]\n'
      + '│ ➤ voir [numéro tél]\n'
      + '│ ➤ sauver\n'
      + '│ ➤ tuer [numéro tél]\n'
      + '│ ➤ passer\n'
      + '│ ➤ chasser [numéro tél]\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 💍 FAMILLE 〕────\n'
      + '│ 💒 *Mariage :*\n'
      + '│ ➤ .mariage @personne\n'
      + '│ ➤ .accepter\n'
      + '│ ➤ .refuser\n'
      + '│ ➤ .divorce\n'
      + '│\n'
      + '│ 👶 *Enfants :*\n'
      + '│ ➤ .adopter @personne\n'
      + '│ ➤ .enfant @personne\n'
      + '│\n'
      + '│ 👦👧 *Fratrie :*\n'
      + '│ ➤ .frere @personne\n'
      + '│ ➤ .soeur @personne\n'
      + '│ ➤ .quitter @personne\n'
      + '│\n'
      + '│ 🌳 *Arbre :*\n'
      + '│ ➤ .famille\n'
      + '│ ➤ .famille @personne\n'
      + '│ ➤ .arbre\n'
      + '│ ➤ .statsfamille\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🏰 BANQUE FAMILIALE 〕────\n'
      + '│ ➤ .bftresor\n'
      + '│ ➤ .bfdepot <montant|tout>\n'
      + '│ ➤ .bfdon @personne <montant>\n'
      + '│ ➤ .bfpayer <motif> <montant>\n'
      + '│ ➤ .bfhistorique\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 💻 HACK SYSTÈME 〕────\n'
      + '│ ➤ .permit @pers    → (owner) accorder licence\n'
      + '│ ➤ .permit del @pers → (owner) révoquer\n'
      + '│ ➤ .permit list     → voir les hackers actifs\n'
      + '│ ➤ .hack @cible     → pirater la banque (55% succès)\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🛍️ MARCHÉ DE LUXE 〕────\n'
      + '│ ➤ .marche             → voir les catégories\n'
      + '│ ➤ .marche voitures    → voitures de luxe\n'
      + '│ ➤ .marche montres     → montres prestige\n'
      + '│ ➤ .marche maisons     → propriétés\n'
      + '│ ➤ .marche bijoux      → joaillerie\n'
      + '│ ➤ .marche jets        → jets & yachts\n'
      + '│ ➤ .marche tech        → high-tech\n'
      + '│ ➤ .marche mode        → haute couture\n'
      + '│ ➤ .marche prestige    → articles exclusifs\n'
      + '│ ➤ .acheter <id>       → acheter un article\n'
      + '│ ➤ .inventaire         → votre collection\n'
      + '│ ➤ .revendre <id>      → revendre (50%)\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 📖 GUIDE COMPLET 〕────\n'
      + '│ ➤ .guide           → menu du guide\n'
      + '│ ➤ .guide gains     → stratégies de gains\n'
      + '│ ➤ .guide casino    → probabilités des jeux\n'
      + '│ ➤ .guide hack      → système de hacking\n'
      + '│ ➤ .guide marche    → marché de luxe\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🪙 ÉCONOMIE 〕────\n'
      + '│ 💼 *Gains stables :*\n'
      + '│ ➤ .solde            → voir ses pièces & banque\n'
      + '│ ➤ .daily            → prime journalière (300–500🪙 + streak)\n'
      + '│ ➤ .travail          → carrière (poste, niveaux, promotions)\n'
      + '│    ↳ .travail choisir / statut / promotion / demission\n'
      + '│ ➤ .coffre           → coffre bonus (50–1000🪙, cooldown 8h)\n'
      + '│ ➤ .investir         → investir depuis banque (cooldown 12h)\n'
      + '│ ➤ .banque           → dépôt / retrait (.banque depot|retrait <montant>)\n'
      + '│ ➤ .pret <montant>   → prêt bancaire (max 5 000 000🪙, 48h pour rembourser)\n'
      + '│    ↳ .pret rembourser <montant> / .pret info\n'
      + '│    ⚠️ Retard = -30% du montant du prêt en intérêts\n'
      + '│ ➤ .transfert @pers  → envoyer des pièces\n'
      + '│ ➤ .premium          → statut VIP (badge, bonus .daily/.travail...)\n'
      + '│ ➤ .stats            → voir son profil économique\n'
      + '│ ➤ .rich             → classement des plus riches\n'
      + '│\n'
      + '│ 🎰 *Casino (risque) :*\n'
      + '│ ➤ .roulette <mise>  → 47% de chance de doubler\n'
      + '│ ➤ .blackjack <mise> → jeu de cartes contre le bot\n'
      + '│ ➤ .poker <mise>     → poker vs le bot\n'
      + '│ ➤ .bandit <mise>    → machine à sous\n'
      + '│ ➤ .pari <mis> pile|face → 50/50\n'
      + '│ ➤ .mines <mise>     → mine (×1.5 à ×3 ou perdu)\n'
      + '│ ➤ .grattage <mise>  → ticket à gratter\n'
      + '│ ➤ .duel @pers <mis> → duel 50/50 contre un joueur\n'
      + '│\n'
      + '│ 🎟️ *Loterie :*\n'
      + '│ ➤ .loto <mise>      → loterie (×5 à ×100 ou perdu)\n'
      + '│ ➤ .jackpot <mise>   → jackpot communautaire\n'
      + '│ ➤ .quizeco          → quiz (100–200🪙 si bonne réponse)\n'
      + '│\n'
      + '│ 🦹 *Actions risquées :*\n'
      + '│ ➤ .crime            → crime aléatoire (55% succès, cooldown 4h)\n'
      + '│    ❌ Échec : compte + portefeuille suspendus 8h\n'
      + '│ ➤ .vol @personne    → voler portefeuille (45% succès, cooldown 6h)\n'
      + '│    ❌ Échec : compte + portefeuille suspendus 16h\n'
      + '│\n'
      + '│ 💻 *Hack (avec .permit) :*\n'
      + '│ ➤ .hack @cible      → pirater la banque (55% succès, cooldown 8h)\n'
      + '│    ✅ Succès : vol 10–35% banque cible\n'
      + '│    ❌ Échec  : amende 15% portefeuille + suspension 24h\n'
      + '│    🔄 Contre : cible vole 20% de vous + suspension 24h\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 ⚔️ RPG & RANG 〕────\n'
      + '│ ➤ .rank\n'
      + '│ ➤ .classe\n'
      + '│ ➤ .classement\n'
      + '│ ➤ .topmembers\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🎬 RÉACTIONS ANIME 〕────\n'
      + '│ ➤ .hug\n'
      + '│ ➤ .kiss\n'
      + '│ ➤ .pat\n'
      + '│ ➤ .cuddle\n'
      + '│ ➤ .slap\n'
      + '│ ➤ .punch\n'
      + '│ ➤ .bite\n'
      + '│ ➤ .lick\n'
      + '│ ➤ .poke\n'
      + '│ ➤ .wave\n'
      + '│ ➤ .cry\n'
      + '│ ➤ .dance\n'
      + '│ ➤ .blush\n'
      + '│ ➤ .smile\n'
      + '│ ➤ .wink\n'
      + '│ ➤ .yeet\n'
      + '│ ➤ .bully\n'
      + '│ ➤ .run\n'
      + '│ ➤ .highfive\n'
      + '│ ➤ .nod\n'
      + '│ ➤ .sleep\n'
      + '│ ➤ .thumbsup\n'
      + '│ ➤ .lurk\n'
      + '│ ➤ .kill\n'
      + '│ ➤ .shoot\n'
      + '│ ➤ .stab\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 🔤 TEXTMAKER 〕────\n'
      + '│ ➤ .fire\n'
      + '│ ➤ .neon\n'
      + '│ ➤ .matrix\n'
      + '│ ➤ .ice\n'
      + '│ ➤ .snow\n'
      + '│ ➤ .glitch\n'
      + '│ ➤ .devil\n'
      + '│ ➤ .hacker\n'
      + '│ ➤ .arena\n'
      + '│ ➤ .thunder\n'
      + '╰──────────────────────────\n\n'

      + '╭────〔 📥 MÉDIATHÈQUE 〕────\n'
      + '│ ➤ .play\n'
      + '│ ➤ .song\n'
      + '│ ➤ .video\n'
      + '│ ➤ .spotify\n'
      + '│ ➤ .tiktok\n'
      + '│ ➤ .instagram\n'
      + '│ ➤ .facebook\n'
      + '╰──────────────────────────\n\n'

      + '┏━━━━━━━━━━━━━━━━━━━━━━━┓\n'
      + '┃ _"Je demeure votre_\n'
      + '┃  _serviteur dévoué,_\n'
      + '┃  _en toutes circonstances."_\n'
      + '┃             — *Alfred* 🎩\n'
      + '┗━━━━━━━━━━━━━━━━━━━━━━━┛'
    );
}

// ═══════════════════════════════════════════════════════════════════════════════
// COMMANDE PRINCIPALE
// ═══════════════════════════════════════════════════════════════════════════════
async function helpCommand(sock, chatId, message, senderId) {
    const MEDIA_TIMEOUT = 15000; // media (image/audio) : jamais plus de 15s bloquées

    // ── Étape -1 : barre de chargement "THEME : NOËL" ──
    await playLoadingBar(sock, chatId, message);

    // ── Étape 0 : Alfred invoque — image + réplique, avant la musique ──
    // On saute directement cette étape si la connexion WhatsApp n'est pas
    // stable (reconnexion en cours) : un upload média est voué à échouer
    // dans ce cas ("Media upload failed on all hosts"), autant ne pas
    // attendre inutilement le timeout et passer tout de suite au menu.
    if (global.isBotConnected === false) {
        console.error('Alfred intro : connexion instable, étape image/thème ignorée.');
    } else {
    try {
        if (fs.existsSync(ALFRED_INTRO_IMG)) {
            await withTimeout(sock.sendMessage(chatId, {
                image:    fs.readFileSync(ALFRED_INTRO_IMG),
                caption:  ALFRED_INVOCATION,
                mimetype: 'image/jpeg',
            }, { quoted: message }), MEDIA_TIMEOUT);
        }
    } catch (e) { console.error('Alfred intro image error:', e.message); }

    // ── Étape 1 : le thème de la Maison (bgmi) ──
    try {
        if (fs.existsSync(ALFRED_THEME)) {
            await withTimeout(sock.sendMessage(chatId, {
                audio:    fs.readFileSync(ALFRED_THEME),
                mimetype: 'audio/mpeg',
                ptt:      false,
            }, { quoted: message }), MEDIA_TIMEOUT);
        }
    } catch (e) { console.error('Alfred theme audio error:', e.message); }
    }

    const sid = norm(senderId || message?.key?.participant || message?.key?.remoteJid || '');

    // ── Récupérer la PP du bot (sock.user.id = JID du bot) ──
    let imageBuffer = null;
    try {
        const botJid = sock.user?.id || sock.user?.jid || '';
        const ppUrl  = await withTimeout(sock.profilePictureUrl(norm(botJid), 'image'), 5000);
        if (ppUrl) {
            const res = await withTimeout(fetch(ppUrl), 5000);
            if (res && res.ok) imageBuffer = Buffer.from(await res.arrayBuffer());
        }
    } catch {}

    // Fallback : bannière statique si la PP est inaccessible
    if (!imageBuffer) {
        try { imageBuffer = fs.readFileSync(BANNER_PATH); } catch {}
    }

    // ── Message 1 : PP du bot + Alfred qui se présente + stats ──
    const cardText = buildAlfredCard(sid, chatId);
    if (imageBuffer) {
        await withTimeout(sock.sendMessage(chatId, {
            image:    imageBuffer,
            caption:  cardText,
            mimetype: 'image/jpeg',
        }, { quoted: message }), MEDIA_TIMEOUT);
    } else {
        await withTimeout(sock.sendMessage(chatId, { text: cardText }, { quoted: message }), MEDIA_TIMEOUT);
    }

    // ── Message 2 : Menu complet ──
    await withTimeout(sock.sendMessage(chatId, { text: buildMenu() }, { quoted: message }), MEDIA_TIMEOUT);
}

module.exports = helpCommand;
