const axios = require('axios');
const yts   = require('yt-search');   // déjà dans package.json — recherche YouTube directe, sans API tierce
const ytdl  = require('ytdl-core');   // déjà dans package.json — extraction audio directe, sans API tierce

const MAX_DURATION_SEC = 20 * 60; // 20 min max — évite de télécharger un live/une vidéo énorme par erreur

function logFail(label, err) {
    const reason = err?.response?.status
        ? `HTTP ${err.response.status}`
        : err?.code || err?.message || 'erreur inconnue';
    console.error(`[.play] ${label} → échec (${reason})`);
}

// ─── Recherche : yt-search en priorité (scrape YouTube directement, pas de tiers) ─
// Diagnostic du 3/09 : lolhuman (404), xteam (EPROTO), apis-keith (500),
// popcat (402 — payant désormais), okatsu (402 — payant désormais).
// Les anciens fournisseurs "wrapper" sont morts ou devenus payants — on
// garde apis-keith en secours au cas où il redevienne fiable, mais la
// recherche directe via yt-search est maintenant la voie principale.
async function searchYT(query) {
    const attempts = [
        {
            label: 'yt-search',
            run: async () => {
                const r = await yts(query);
                const v = r?.videos?.[0];
                if (!v) throw new Error('no result');
                return { url: v.url, title: v.title, thumbnail: v.thumbnail || v.image || '', seconds: v.seconds || 0 };
            }
        },
        {
            label: 'apis-keith/ytsearch',
            run: async () => {
                const r = await axios.get(
                    `https://apis-keith.vercel.app/search/ytsearch?q=${encodeURIComponent(query)}`,
                    { timeout: 8000 }
                );
                const t = r.data?.result?.[0] || r.data?.data?.[0] || r.data?.[0];
                if (!t?.url) throw new Error('no result');
                return { url: t.url, title: t.title || query, thumbnail: t.thumbnail || t.image || '', seconds: 0 };
            }
        },
    ];

    for (const { label, run } of attempts) {
        try { return await run(); } catch (e) { logFail(label, e); }
    }
    return null;
}

// ─── Téléchargement : ytdl-core en priorité (flux audio direct depuis YouTube) ──
// Retourne soit { type: 'buffer', data }, soit { type: 'url', data } selon la
// méthode qui a fonctionné, pour que playCommand sache comment l'envoyer.
async function downloadAudio(ytUrl) {
    // Méthode 1 — ytdl-core : télécharge le flux audio-only directement, en
    // mémoire, sans dépendre d'un service tiers de conversion.
    try {
        const buffer = await new Promise((resolve, reject) => {
            const chunks = [];
            let settled = false;
            const stream = ytdl(ytUrl, { filter: 'audioonly', quality: 'highestaudio' });
            const timer = setTimeout(() => {
                if (!settled) { settled = true; stream.destroy(); reject(new Error('timeout')); }
            }, 45000);
            stream.on('data', (c) => chunks.push(c));
            stream.on('end', () => {
                if (!settled) { settled = true; clearTimeout(timer); resolve(Buffer.concat(chunks)); }
            });
            stream.on('error', (e) => {
                if (!settled) { settled = true; clearTimeout(timer); reject(e); }
            });
        });
        if (!buffer || buffer.length < 1024) throw new Error('buffer vide/trop petit');
        return { type: 'buffer', data: buffer };
    } catch (e) { logFail('ytdl-core', e); }

    // Méthode 2 — apis-keith dlmp3 (secours, gratuit, peut être instable)
    try {
        const r = await axios.get(
            `https://apis-keith.vercel.app/download/dlmp3?url=${encodeURIComponent(ytUrl)}`,
            { timeout: 20000 }
        );
        const url = r.data?.result?.downloadUrl || r.data?.result?.url || r.data?.download;
        if (!url) throw new Error('no url');
        return { type: 'url', data: url };
    } catch (e) { logFail('apis-keith/dlmp3', e); }

    // Méthode 3 — David Cyril (secours, gratuit, peut être instable)
    try {
        const r = await axios.get(
            `https://apis.davidcyril.name.ng/download/ytmp3?url=${encodeURIComponent(ytUrl)}`,
            { timeout: 20000 }
        );
        const url = r.data?.result?.download_url || r.data?.result?.url;
        if (!url) throw new Error('no url');
        return { type: 'url', data: url };
    } catch (e) { logFail('davidcyril/ytmp3', e); }

    return null;
}

// ─── Main play command ────────────────────────────────────────────────────────
async function playCommand(sock, chatId, message) {
    try {
        const text = message.message?.conversation
            || message.message?.extendedTextMessage?.text
            || message.message?.imageMessage?.caption
            || '';
        const searchQuery = text.split(' ').slice(1).join(' ').trim();

        if (!searchQuery) {
            return await sock.sendMessage(chatId, {
                text: `🎩 *Alfred — Service Musical*\n\n` +
                      `Monsieur, quelle œuvre souhaitez-vous ?\n\n` +
                      `📌 *.play <titre ou artiste>*\n` +
                      `📌 *.song <titre>*\n` +
                      `📌 *.mp3 <titre>*\n\n` +
                      `> _"La musique est l'âme des grandes demeures."_ 🎵`
            }, { quoted: message });
        }

        // Step 1 — Search
        await sock.sendMessage(chatId, {
            text: `🎩 *Alfred cherche dans les archives...*\n🔍 _"${searchQuery}"_`
        }, { quoted: message });

        const track = await searchYT(searchQuery);

        if (!track) {
            return await sock.sendMessage(chatId, {
                text: `🎩 Alfred n'a pu joindre aucune archive musicale pour *"${searchQuery}"*, Monsieur.\n> _Tous les services de recherche sont indisponibles pour l'instant — réessayez dans un moment, ou consultez la console du bot pour le détail des erreurs._`
            }, { quoted: message });
        }

        if (track.seconds && track.seconds > MAX_DURATION_SEC) {
            return await sock.sendMessage(chatId, {
                text: `🎩 *"${track.title}"* dépasse ${Math.round(MAX_DURATION_SEC / 60)} minutes, Monsieur — Alfred préfère s'abstenir pour cette durée.\n🔗 ${track.url}`
            }, { quoted: message });
        }

        // Step 2 — Download
        await sock.sendMessage(chatId, {
            text: `🎩 *Alfred prépare la musique, Monsieur...*\n🎵 _"${track.title}"_\n\n> _Un instant de patience, je vous prie._ 🕯️`
        }, { quoted: message });

        const result = await downloadAudio(track.url);

        if (!result) {
            return await sock.sendMessage(chatId, {
                text: `🎩 *Alfred a trouvé la piste mais ne peut la télécharger, Monsieur.*\n\n🎵 *${track.title}*\n🔗 ${track.url}\n\n> _Copiez le lien pour l'écouter directement._ 🎩`
            }, { quoted: message });
        }

        // Step 3 — Send
        await sock.sendMessage(chatId, {
            audio: result.type === 'buffer' ? result.data : { url: result.data },
            mimetype: 'audio/mpeg',
            fileName: `${track.title.replace(/[^a-zA-Z0-9 ]/g, '')}.mp3`,
            contextInfo: {
                externalAdReply: {
                    title: track.title,
                    body: `🎩 Alfred — Maison VALENHART`,
                    thumbnailUrl: track.thumbnail || '',
                    sourceUrl: track.url,
                    mediaType: 1
                }
            }
        }, { quoted: message });

    } catch (error) {
        console.error('Error in play:', error.message);
        await sock.sendMessage(chatId, {
            text: `🎩 Alfred est au regret, Monsieur — le service musical rencontre un contretemps.\n> _Veuillez réessayer dans un moment._ 🕯️`
        }, { quoted: message }).catch(() => {});
    }
}

module.exports = playCommand;
