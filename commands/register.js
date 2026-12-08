'use strict';
/**
 * 🎩 REGISTER — CARTE D'IDENTITÉ FANDOM (portée COMMUNAUTÉ WhatsApp)
 *
 * Un membre = UN identifiant, valable dans TOUS les groupes d'une même
 * Communauté WhatsApp. S'il se réinscrit depuis un autre groupe de la même
 * Communauté, on lui rend son identifiant existant au lieu d'en créer un
 * nouveau. Si le groupe n'appartient à aucune Communauté, le groupe
 * lui-même sert de repli (portée = ce groupe seul).
 */
const fs      = require('fs');
const path    = require('path');
const sharp   = require('sharp');
const fetch   = require('node-fetch');

const DB_PATH = path.join(__dirname, '../data/registrations.json');

// ─── Stockage ──────────────────────────────────────────────────────────────
function loadDB() {
    try { return JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); }
    catch { return {}; }
}
function saveDB(db) {
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}
function regKey(scopeId, userJid) {
    return `${scopeId}::${userJid}`;
}

// ─── Cache court terme pour la résolution de portée ────────────────────────
// isRegistered() est désormais appelé sur QUASIMENT CHAQUE message envoyé
// par CHAQUE membre non-owner dans un groupe (pas seulement les non
// inscrits) — sans cache, ça revient à refaire un sock.groupMetadata() (et
// parfois deux, si Communauté) à chaque message, exactement le pattern qui
// causait le spam d'erreurs "missing <group> node" corrigé dans
// lib/isOwner.js. On met donc en cache la résolution de portée par groupe.
const SCOPE_TTL_MS = 3 * 60 * 1000; // 3 minutes
const scopeCache = new Map(); // groupId -> { data, ts }

// ─── Résolution de la portée : Communauté > repli sur le groupe ────────────
// NOTE: le nom exact du champ "communauté parente" a varié selon les
// versions de Baileys — on teste plusieurs clés connues pour rester
// compatible. Si aucune n'est présente, le groupe est traité comme
// autonome (repli), conformément à la consigne.
async function getScopeInfo(sock, groupId) {
    const cached = scopeCache.get(groupId);
    if (cached && (Date.now() - cached.ts) < SCOPE_TTL_MS) {
        return cached.data;
    }

    const result = await resolveScopeInfo(sock, groupId);
    scopeCache.set(groupId, { data: result, ts: Date.now() });
    return result;
}

async function resolveScopeInfo(sock, groupId) {
    let meta = null;
    try { meta = await sock.groupMetadata(groupId); }
    catch (e) { console.error('[.register] groupMetadata error:', e.message); }

    // Cas 1 : ce groupe EST déjà le groupe-racine de la Communauté
    if (meta?.isCommunity) {
        return { scopeId: groupId, scopeName: meta.subject || 'Communauté', isCommunity: true };
    }

    // Cas 2 : ce groupe est un sous-groupe rattaché à une Communauté
    const communityJid = meta?.linkedParent || meta?.parentGroup || meta?.parent || null;
    if (communityJid) {
        try {
            const commMeta = await sock.groupMetadata(communityJid);
            return { scopeId: communityJid, scopeName: commMeta?.subject || meta.subject, isCommunity: true };
        } catch (e) {
            console.error('[.register] community metadata error:', e.message);
            // On connaît le JID de la Communauté mais pas son nom — on utilise
            // quand même ce JID comme portée pour garder l'ID partagé correct.
            return { scopeId: communityJid, scopeName: meta?.subject || 'Communauté', isCommunity: true };
        }
    }

    // Cas 3 : repli — groupe autonome, pas de Communauté détectée
    return { scopeId: groupId, scopeName: meta?.subject || 'Ce groupe', isCommunity: false };
}

// ─── Génération d'un identifiant à 10 chiffres, unique dans toute la base ──
function generateUniqueId(db) {
    const existing = new Set(Object.values(db).map(r => r.idNumber));
    let id;
    do {
        id = String(Math.floor(1_000_000_000 + Math.random() * 9_000_000_000));
    } while (existing.has(id));
    return id;
}

// ─── Palette de thèmes — une Communauté = une couleur, toujours la même ────
// Le thème est choisi par hash déterministe du scopeId : la même Communauté
// obtient toujours le même thème, deux Communautés différentes ont de très
// fortes chances d'obtenir des thèmes différents, sans avoir à stocker quoi
// que ce soit de plus.
const CARD_THEMES = [
    { name: 'Améthyste', bg1: '#1a0f2e', bg2: '#2a1245', bg3: '#120821', stripe1: '#7b2ff7', stripe2: '#3d1466', accent: '#c9a6ff', title: '#e9d8ff', line: '#7b2ff7', footerLine: '#3d1466', footerSub: '#9b7ec9' },
    { name: 'Émeraude',  bg1: '#0f2e1a', bg2: '#124528', bg3: '#081f12', stripe1: '#2ff77b', stripe2: '#146633', accent: '#a6ffcb', title: '#d8ffe9', line: '#2ff77b', footerLine: '#146633', footerSub: '#7ec99b' },
    { name: 'Rubis',     bg1: '#2e0f14', bg2: '#451219', bg3: '#1f080b', stripe1: '#f72f4d', stripe2: '#661420', accent: '#ffa6b3', title: '#ffd8de', line: '#f72f4d', footerLine: '#661420', footerSub: '#c97e88' },
    { name: 'Saphir',    bg1: '#0f1a2e', bg2: '#122845', bg3: '#08121f', stripe1: '#2f7bf7', stripe2: '#143d66', accent: '#a6c9ff', title: '#d8e9ff', line: '#2f7bf7', footerLine: '#143d66', footerSub: '#7e9bc9' },
    { name: 'Or',        bg1: '#2e260f', bg2: '#453a12', bg3: '#1f1a08', stripe1: '#f7c62f', stripe2: '#665314', accent: '#ffe9a6', title: '#fff5d8', line: '#f7c62f', footerLine: '#665314', footerSub: '#c9b57e' },
    { name: 'Rose',      bg1: '#2e0f26', bg2: '#451238', bg3: '#1f081b', stripe1: '#f72fc6', stripe2: '#661455', accent: '#ffa6ec', title: '#ffd8f5', line: '#f72fc6', footerLine: '#661455', footerSub: '#c97eb5' },
    { name: 'Turquoise', bg1: '#0f2e2a', bg2: '#124541', bg3: '#081f1c', stripe1: '#2ff7e6', stripe2: '#146660', accent: '#a6fff5', title: '#d8fffa', line: '#2ff7e6', footerLine: '#146660', footerSub: '#7ec9c0' },
    { name: 'Argent',    bg1: '#1c1c1e', bg2: '#2e2e31', bg3: '#131314', stripe1: '#b8b8c2', stripe2: '#57575e', accent: '#e0e0e6', title: '#f2f2f5', line: '#b8b8c2', footerLine: '#57575e', footerSub: '#a0a0a8' },
];

function getThemeForScope(scopeId) {
    let hash = 0;
    const str = String(scopeId || '');
    for (let i = 0; i < str.length; i++) {
        hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
    }
    return CARD_THEMES[hash % CARD_THEMES.length];
}

// ─── Carte d'identité — génération de l'image (sharp + SVG) ────────────────
async function buildIdCardImage({ scopeId, scopeName, name, idNumber, dob, zodiac, age, words, photoBuffer }) {
    const W = 1000, H = 560;
    const PHOTO_X = 60, PHOTO_Y = 90, PHOTO_W = 260, PHOTO_H = 320, PHOTO_R = 24;
    const theme = getThemeForScope(scopeId || scopeName);

    const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    // librsvg (utilisé par sharp) ne gère pas bien <foreignObject> — on
    // découpe donc la citation nous-mêmes en lignes <tspan>.
    function wrapText(text, maxChars) {
        const words = String(text || '').split(/\s+/);
        const lines = [];
        let line = '';
        for (const w of words) {
            const test = line ? `${line} ${w}` : w;
            if (test.length > maxChars && line) { lines.push(line); line = w; }
            else { line = test; }
        }
        if (line) lines.push(line);
        return lines.slice(0, 4); // 4 lignes max, pour ne pas déborder de la carte
    }
    const wordsLines = wrapText(words, 26);
    const wordsTspans = wordsLines
        .map((l, i) => `<tspan x="700" dy="${i === 0 ? 0 : '1.3em'}">${i === 0 ? '"' : ''}${esc(l)}${i === wordsLines.length - 1 ? '"' : ''}</tspan>`)
        .join('');

    const svg = `
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
        <defs>
            <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="${theme.bg1}"/>
                <stop offset="55%" stop-color="${theme.bg2}"/>
                <stop offset="100%" stop-color="${theme.bg3}"/>
            </linearGradient>
            <linearGradient id="stripe" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="${theme.stripe1}"/>
                <stop offset="100%" stop-color="${theme.stripe2}"/>
            </linearGradient>
        </defs>

        <rect x="0" y="0" width="${W}" height="${H}" rx="22" fill="url(#bg)"/>

        <!-- bande diagonale décorative -->
        <polygon points="0,0 340,0 160,${H} 0,${H}" fill="url(#stripe)" opacity="0.35"/>
        <polygon points="0,0 220,0 60,${H} 0,${H}" fill="url(#stripe)" opacity="0.55"/>

        <!-- cadre photo -->
        <rect x="${PHOTO_X - 6}" y="${PHOTO_Y - 6}" width="${PHOTO_W + 12}" height="${PHOTO_H + 12}"
              rx="${PHOTO_R + 6}" fill="none" stroke="${theme.accent}" stroke-width="4"/>

        <!-- titre -->
        <text x="360" y="70" font-family="Georgia, 'Times New Roman', serif" font-size="40" font-weight="bold" fill="${theme.title}">
            ${esc(scopeName).toUpperCase()} ID
        </text>
        <line x1="360" y1="88" x2="900" y2="88" stroke="${theme.line}" stroke-width="3"/>

        <!-- colonne gauche -->
        <text x="360" y="140" font-family="Arial" font-size="20" font-weight="bold" fill="${theme.accent}">NOM</text>
        <text x="360" y="170" font-family="Arial" font-size="24" fill="#ffffff">${esc(name).toUpperCase()}</text>

        <text x="360" y="220" font-family="Arial" font-size="20" font-weight="bold" fill="${theme.accent}">DATE DE NAISSANCE</text>
        <text x="360" y="250" font-family="Arial" font-size="24" fill="#ffffff">${esc(dob).toUpperCase()}</text>

        <text x="360" y="300" font-family="Arial" font-size="20" font-weight="bold" fill="${theme.accent}">SIGNE ASTRO</text>
        <text x="360" y="330" font-family="Arial" font-size="24" fill="#ffffff">${esc(zodiac).toUpperCase()}</text>

        <text x="360" y="380" font-family="Arial" font-size="20" font-weight="bold" fill="${theme.accent}">ÂGE</text>
        <text x="360" y="410" font-family="Arial" font-size="24" fill="#ffffff">${esc(age)}</text>

        <!-- colonne droite -->
        <text x="700" y="140" font-family="Arial" font-size="20" font-weight="bold" fill="${theme.accent}">NUMÉRO ID</text>
        <text x="700" y="170" font-family="Arial" font-size="24" fill="#ffffff">#${esc(idNumber)}</text>

        <text x="700" y="220" font-family="Arial" font-size="20" font-weight="bold" fill="${theme.accent}">MOTS</text>
        <text x="700" y="248" font-family="Arial" font-size="17" font-style="italic" fill="#ffffff">${wordsTspans}</text>

        <text x="700" y="345" font-family="Arial" font-size="20" font-weight="bold" fill="${theme.accent}">SIGNATURE</text>
        <text x="700" y="400" font-family="'Brush Script MT', cursive" font-size="42" fill="#ffffff" font-style="italic">${esc(name.split(' ')[0])}</text>

        <!-- bas de carte -->
        <line x1="40" y1="480" x2="${W - 130}" y2="480" stroke="${theme.footerLine}" stroke-width="2"/>
        <text x="40" y="525" font-family="Georgia, serif" font-size="30" font-weight="bold" fill="${theme.title}">CARTE D'IDENTITÉ FANDOM</text>
        <text x="40" y="550" font-family="Arial" font-size="14" fill="${theme.footerSub}">Maison VALENHART · Alfred, majordome de service</text>
    </svg>`;

    let base = sharp(Buffer.from(svg));

    // Incruster la photo (coins arrondis) si disponible
    if (photoBuffer) {
        try {
            const roundedMask = Buffer.from(
                `<svg width="${PHOTO_W}" height="${PHOTO_H}"><rect x="0" y="0" width="${PHOTO_W}" height="${PHOTO_H}" rx="${PHOTO_R}" fill="#fff"/></svg>`
            );
            const roundedPhoto = await sharp(photoBuffer)
                .resize(PHOTO_W, PHOTO_H, { fit: 'cover' })
                .composite([{ input: roundedMask, blend: 'dest-in' }])
                .png()
                .toBuffer();

            base = sharp(await base.png().toBuffer()).composite([
                { input: roundedPhoto, top: PHOTO_Y, left: PHOTO_X }
            ]);
        } catch (e) {
            console.error('[.register] photo composite error:', e.message);
        }
    }

    return base.png().toBuffer();
}

async function fetchProfilePhoto(sock, jid) {
    try {
        const url = await sock.profilePictureUrl(jid, 'image');
        if (!url) return null;
        const res = await fetch(url);
        if (!res.ok) return null;
        return Buffer.from(await res.arrayBuffer());
    } catch { return null; }
}

// ─── Commande principale ────────────────────────────────────────────────────
async function registerCommand(sock, chatId, message, senderId, args) {
    try {
        if (!chatId.endsWith('@g.us')) {
            return await sock.sendMessage(chatId, {
                text: `🎩 L'inscription se fait depuis un groupe, Monsieur — pas en message privé.`
            }, { quoted: message });
        }

        const scope = await getScopeInfo(sock, chatId);
        const db = loadDB();
        const key = regKey(scope.scopeId, senderId);
        const existing = db[key];

        // Déjà inscrit dans cette Communauté (ou ce groupe, en repli) → on
        // renvoie sa carte existante, on n'en recrée jamais une nouvelle.
        if (existing) {
            const photo = await fetchProfilePhoto(sock, senderId);
            const img = await buildIdCardImage({ ...existing, scopeName: scope.scopeName, photoBuffer: photo });
            return await sock.sendMessage(chatId, {
                image: img,
                caption:
                    `🎩 Vous êtes déjà inscrit${scope.isCommunity ? ' dans cette Communauté' : ' ici'}, Monsieur.\n` +
                    `Voici votre carte, telle qu'enregistrée le premier jour.`
            }, { quoted: message });
        }

        // Pas encore inscrit → il faut les informations complètes
        const raw = args.join(' ').trim();
        const parts = raw.split('|').map(s => s.trim()).filter(Boolean);
        if (parts.length < 5) {
            return await sock.sendMessage(chatId, {
                text:
                    `🎩 *Inscription — Carte d'Identité Fandom*\n\n` +
                    `Usage :\n` +
                    `*.register Nom | Date de naissance | Signe astro | Âge | Une phrase qui vous représente*\n\n` +
                    `Exemple :\n` +
                    `_.register Alex Martin | 22 Décembre | Capricorne | 24 | Avec ce trésor, j'invoque..._\n\n` +
                    (scope.isCommunity
                        ? `> _Votre carte sera valable dans tous les groupes de la Communauté "${scope.scopeName}"._`
                        : `> _Ce groupe n'appartient à aucune Communauté détectée — votre carte sera propre à "${scope.scopeName}"._`)
            }, { quoted: message });
        }

        const [name, dob, zodiac, age, ...wordsParts] = parts;
        const words = wordsParts.join(' | ') || '...';

        const idNumber = generateUniqueId(db);
        const record = {
            scopeId: scope.scopeId,
            scopeName: scope.scopeName,
            userJid: senderId,
            idNumber, name, dob, zodiac, age, words,
            registeredAt: Date.now()
        };
        db[key] = record;
        saveDB(db);

        const photo = await fetchProfilePhoto(sock, senderId);
        const img = await buildIdCardImage({ ...record, scopeName: scope.scopeName, photoBuffer: photo });

        await sock.sendMessage(chatId, {
            image: img,
            caption:
                `🎩 *Bienvenue dans le registre, Monsieur.*\n\n` +
                `Votre identifiant *#${idNumber}* est désormais gravé` +
                (scope.isCommunity ? ` à l'échelle de la Communauté *"${scope.scopeName}"*.` : ` pour *"${scope.scopeName}"*.`) +
                `\nIl vous suivra dans chacun de ses groupes.`
        }, { quoted: message });

    } catch (error) {
        console.error('Error in register:', error.message);
        await sock.sendMessage(chatId, {
            text: `🎩 Alfred rencontre un contretemps administratif, Monsieur. Réessayez dans un instant.`
        }, { quoted: message }).catch(() => {});
    }
}

// ─── Vérification d'inscription (utilisée pour verrouiller .alfred, etc.) ──
// Renvoie { registered, scope } — en DM (pas de Communauté possible), on
// considère qu'il n'y a rien à vérifier : registered = true.
async function isRegistered(sock, chatId, senderId) {
    if (!chatId.endsWith('@g.us')) return { registered: true, scope: null };
    try {
        const scope = await getScopeInfo(sock, chatId);
        const db = loadDB();
        const key = regKey(scope.scopeId, senderId);
        return { registered: !!db[key], scope };
    } catch (e) {
        console.error('[.register] isRegistered check error:', e.message);
        // En cas de panne, on ne bloque jamais Alfred pour une raison technique
        return { registered: true, scope: null };
    }
}

module.exports = { registerCommand, getScopeInfo, isRegistered };
