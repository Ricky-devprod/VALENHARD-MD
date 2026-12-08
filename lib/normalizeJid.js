// ─── Normalisation JID partagée ────────────────────────────────────────────────
// Retire le suffixe d'appareil (":N") d'un JID tout en conservant son domaine
// d'origine. WhatsApp utilise deux formats selon le compte/la version :
//   - classique : 237691234567:12@s.whatsapp.net → 237691234567@s.whatsapp.net
//   - LID       : 30997433344:4@lid              → 30997433344@lid
// Une normalisation qui forcerait toujours "@s.whatsapp.net" casserait les
// comptes @lid (ils ne matcheraient plus jamais leurs propres entrées stockées).
function normalizeJid(jid) {
    if (typeof jid !== 'string') return jid;
    if (!jid.includes(':')) return jid;
    const atIndex = jid.indexOf('@');
    if (atIndex === -1) return jid;
    return jid.slice(0, atIndex).split(':')[0] + jid.slice(atIndex);
}

// Un JID d'utilisateur valide se termine par @s.whatsapp.net ou @lid.
// (Jamais @g.us — c'est un identifiant de groupe, pas d'utilisateur.)
function isValidMemberJid(jid) {
    return typeof jid === 'string' && (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid'));
}

module.exports = { normalizeJid, isValidMemberJid };
