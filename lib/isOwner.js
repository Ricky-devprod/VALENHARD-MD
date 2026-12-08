const settings = require('../settings');
const { isSudo } = require('./index');

// ── Cache court terme pour groupMetadata ──────────────────────────────────
// isOwnerOrSudo est appelé sur quasiment CHAQUE message provenant d'un
// expéditeur @lid dans un groupe, et allait auparavant re-fetcher
// groupMetadata à chaque fois — un appel réseau lourd, répété pour chaque
// message de chaque membre (pas seulement le propriétaire). Ça surchargeait
// l'API WhatsApp (d'où les erreurs "missing <group> node" / 500 côté
// serveur) et pouvait contribuer à l'instabilité de connexion. On met en
// cache le résultat quelques minutes par groupe pour éviter ce spam.
const GROUP_META_TTL_MS = 3 * 60 * 1000; // 3 minutes
const groupMetaCache = new Map(); // chatId -> { data, ts }

async function getCachedGroupMetadata(sock, chatId) {
    const cached = groupMetaCache.get(chatId);
    if (cached && (Date.now() - cached.ts) < GROUP_META_TTL_MS) {
        return cached.data;
    }
    const data = await sock.groupMetadata(chatId);
    groupMetaCache.set(chatId, { data, ts: Date.now() });
    return data;
}

async function isOwnerOrSudo(senderId, sock = null, chatId = null) {
    const ownerJid = settings.ownerNumber + "@s.whatsapp.net";
    const ownerNumberClean = settings.ownerNumber.split(':')[0].split('@')[0];
    
    // Direct JID match
    if (senderId === ownerJid) {
        return true;
    }
    
    // Extract sender's numeric parts
    const senderIdClean = senderId.split(':')[0].split('@')[0];
    const senderLidNumeric = senderId.includes('@lid') ? senderId.split('@')[0].split(':')[0] : '';
    
    // Check if sender's phone number matches owner number
    if (senderIdClean === ownerNumberClean) {
        return true;
    }
    
    // In groups, check if sender's LID matches bot's LID (owner uses same account as bot)
    if (sock && chatId && chatId.endsWith('@g.us') && senderId.includes('@lid')) {
        try {
            // Get bot's LID numeric
            const botLid = sock.user?.lid || '';
            const botLidNumeric = botLid.includes(':') ? botLid.split(':')[0] : (botLid.includes('@') ? botLid.split('@')[0] : botLid);
            
            // Check if sender's LID numeric matches bot's LID numeric
            if (senderLidNumeric && botLidNumeric && senderLidNumeric === botLidNumeric) {
                return true;
            }
            
            // Also check participant data for additional matching
            const metadata = await getCachedGroupMetadata(sock, chatId);
            const participants = metadata.participants || [];
            
            const participant = participants.find(p => {
                const pLid = p.lid || '';
                const pLidNumeric = pLid.includes(':') ? pLid.split(':')[0] : (pLid.includes('@') ? pLid.split('@')[0] : pLid);
                const pId = p.id || '';
                const pIdClean = pId.split(':')[0].split('@')[0];
                
                return (
                    p.lid === senderId || 
                    p.id === senderId ||
                    pLidNumeric === senderLidNumeric ||
                    pIdClean === senderIdClean ||
                    pIdClean === ownerNumberClean
                );
            });
            
            if (participant) {
                const participantId = participant.id || '';
                const participantLid = participant.lid || '';
                const participantIdClean = participantId.split(':')[0].split('@')[0];
                const participantLidNumeric = participantLid.includes(':') ? participantLid.split(':')[0] : (participantLid.includes('@') ? participantLid.split('@')[0] : participantLid);
                
                if (participantId === ownerJid || 
                    participantIdClean === ownerNumberClean ||
                    participantLidNumeric === botLidNumeric) {
                    return true;
                }
            }
        } catch (e) {
            // Erreur transitoire côté serveurs WhatsApp (metadata malformée,
            // 500, etc.) — on logge juste le message, pas toute la pile Boom.
            console.error('❌ [isOwner] Error checking participant data:', e.message);
        }
    }
    
    // Check if sender ID contains owner number (fallback)
    if (senderId.includes(ownerNumberClean)) {
        return true;
    }
    
    // Check sudo status
    try {
        return await isSudo(senderId);
    } catch (e) {
        console.error('❌ [isOwner] Error checking sudo:', e);
        return false;
    }
}

module.exports = isOwnerOrSudo;