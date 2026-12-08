require('./settings')
const { Boom } = require('@hapi/boom')
const fs = require('fs')
const chalk = require('chalk')
const path = require('path')
const axios = require('axios')
const { handleMessages, handleGroupParticipantUpdate, handleStatus } = require('./main')
const PhoneNumber = require('awesome-phonenumber')
const { imageToWebp, videoToWebp, writeExifImg, writeExifVid } = require('./lib/exif')
const { smsg, isUrl, generateMessageTag, getBuffer, getSizeMedia, fetch, sleep, reSize } = require('./lib/myfunc')
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    generateForwardMessageContent,
    prepareWAMessageMedia,
    generateWAMessageFromContent,
    generateMessageID,
    downloadContentFromMessage,
    jidDecode,
    proto,
    jidNormalizedUser,
    makeCacheableSignalKeyStore,
    delay
} = require('@whiskeysockets/baileys')
const NodeCache = require('node-cache')
const pino = require('pino')
const readline = require('readline')
const { parsePhoneNumber } = require('libphonenumber-js')
const { rmSync, existsSync } = require('fs')
const { join } = require('path')
const settings = require('./settings')

// ─── Lightweight store ────────────────────────────────────────────────────────
const store = require('./lib/lightweight_store')
store.readFromFile()
setInterval(() => store.writeToFile(), settings.storeWriteInterval || 10000)

// ─── Garbage collection every 60s ────────────────────────────────────────────
setInterval(() => {
    if (global.gc) global.gc()
}, 60_000)

// ─── Restart if RAM > 400MB ───────────────────────────────────────────────────
setInterval(() => {
    const used = process.memoryUsage().rss / 1024 / 1024
    if (used > 400) {
        console.log(chalk.red('⚠️ RAM critique (>400MB) — redémarrage...'))
        process.exit(1)
    }
}, 30_000)

// ─── Owner data ───────────────────────────────────────────────────────────────
let owner = []
try {
    owner = JSON.parse(fs.readFileSync('./data/owner.json'))
    if (!Array.isArray(owner)) owner = [owner]
} catch (e) {
    console.error('⚠️ Impossible de lire owner.json:', e.message)
}

global.botname = settings.botName || 'VALENHART MD'
global.themeemoji = '🎄'

const phoneNumber = settings.ownerNumber || '911234567890'
const pairingCode = !!phoneNumber || process.argv.includes('--pairing-code')
const useMobile = process.argv.includes('--mobile')

const rl = process.stdin.isTTY
    ? readline.createInterface({ input: process.stdin, output: process.stdout })
    : null

const question = (text) => {
    if (rl) return new Promise((resolve) => rl.question(text, resolve))
    return Promise.resolve(settings.ownerNumber || phoneNumber)
}

async function startBot() {
    try {
        const { version } = await fetchLatestBaileysVersion()
        const { state, saveCreds } = await useMultiFileAuthState('./session')
        const msgRetryCounterCache = new NodeCache()

        const sock = makeWASocket({
            version,
            logger: pino({ level: 'silent' }),
            printQRInTerminal: !pairingCode,
            browser: ['Ubuntu', 'Chrome', '20.0.04'],
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(
                    state.keys,
                    pino({ level: 'fatal' }).child({ level: 'fatal' })
                ),
            },
            markOnlineOnConnect: true,
            generateHighQualityLinkPreview: true,
            syncFullHistory: false,
            getMessage: async (key) => {
                const jid = jidNormalizedUser(key.remoteJid)
                const msg = await store.loadMessage(jid, key.id)
                return msg?.message || undefined
            },
            msgRetryCounterCache,
            defaultQueryTimeoutMs: 60000,
            connectTimeoutMs: 60000,
            keepAliveIntervalMs: 10000,
        })

        sock.ev.on('creds.update', saveCreds)
        store.bind(sock.ev)

        // ─── Decode JID helper ────────────────────────────────────────
        sock.decodeJid = (jid) => {
            if (!jid) return jid
            if (/:\d+@/gi.test(jid)) {
                const decode = jidDecode(jid) || {}
                return decode.user && decode.server
                    ? decode.user + '@' + decode.server
                    : jid
            }
            return jid
        }

        // ─── Get display name ─────────────────────────────────────────
        sock.getName = (jid, withoutContact = false) => {
            const id = sock.decodeJid(jid)
            const woc = sock.withoutContact || withoutContact
            let v
            if (id.endsWith('@g.us')) {
                return new Promise(async (resolve) => {
                    v = store.contacts[id] || {}
                    if (!(v.name || v.subject)) {
                        try { v = await sock.groupMetadata(id) } catch { v = {} }
                    }
                    resolve(v.name || v.subject || PhoneNumber('+' + id.replace('@s.whatsapp.net', '')).getNumber('international'))
                })
            } else {
                v = id === '0@s.whatsapp.net'
                    ? { id, name: 'WhatsApp' }
                    : id === sock.decodeJid(sock.user?.id)
                        ? sock.user
                        : (store.contacts[id] || {})
            }
            return (woc ? '' : v.name) || v.subject || v.verifiedName
                || PhoneNumber('+' + jid.replace('@s.whatsapp.net', '')).getNumber('international')
        }

        sock.public = true
        sock.serializeM = (m) => smsg(sock, m, store)

        // ─── Contacts update ──────────────────────────────────────────
        sock.ev.on('contacts.update', (update) => {
            for (const contact of update) {
                const id = sock.decodeJid(contact.id)
                if (store?.contacts) store.contacts[id] = { id, name: contact.notify }
            }
        })

        // ─── Pairing code ─────────────────────────────────────────────
        if (pairingCode && !sock.authState.creds.registered) {
            if (useMobile) throw new Error('Cannot use pairing code with mobile API')

            let phone
            if (global.phoneNumber) {
                phone = global.phoneNumber
            } else {
                phone = await question(chalk.bgBlack(chalk.greenBright(
                    `🎩 VALENHART MD — Entrez votre numéro WhatsApp\n` +
                    `Format : 237600000000 (sans + ni espaces) : `
                )))
            }

            phone = phone.replace(/[^0-9]/g, '')
            if (!phone || phone.length < 7) {
                console.log(chalk.red('❌ Numéro invalide. Exemple : 237600000000'))
                process.exit(1)
            }

            setTimeout(async () => {
                try {
                    let code = await sock.requestPairingCode(phone)
                    code = code?.match(/.{1,4}/g)?.join('-') || code
                    console.log(chalk.bgGreen(chalk.black(`\n🔑 Code de jumelage : `)), chalk.white(chalk.bold(code)))
                    console.log(chalk.yellow(
                        `\n1. Ouvrez WhatsApp\n2. Paramètres → Appareils associés\n3. Associer un appareil\n4. Entrez le code ci-dessus\n`
                    ))
                } catch (err) {
                    console.error(chalk.red('❌ Erreur code de jumelage :'), err.message)
                }
            }, 3000)
        }

        // ─── Messages ─────────────────────────────────────────────────
        sock.ev.on('messages.upsert', async (chatUpdate) => {
            try {
                const mek = chatUpdate.messages[0]
                if (!mek?.message) return

                // Unwrap ephemeral
                mek.message = Object.keys(mek.message)[0] === 'ephemeralMessage'
                    ? mek.message.ephemeralMessage.message
                    : mek.message

                // Status broadcast
                if (mek.key?.remoteJid === 'status@broadcast') {
                    await handleStatus(sock, chatUpdate)
                    return
                }

                // Private mode — block DMs only
                if (!sock.public && !mek.key.fromMe && chatUpdate.type === 'notify') {
                    if (!mek.key?.remoteJid?.endsWith('@g.us')) return
                }

                // Skip BAE5 system messages
                if (mek.key.id.startsWith('BAE5') && mek.key.id.length === 16) return

                // Clear retry cache
                if (sock?.msgRetryCounterCache) {
                    try { sock.msgRetryCounterCache.flushAll() } catch {}
                }

                try {
                    await handleMessages(sock, chatUpdate, true)
                } catch (err) {
                    // Log only — never spam user with error messages
                    console.error('❌ handleMessages error:', err.message)
                }
            } catch (err) {
                console.error('❌ messages.upsert error:', err.message)
            }
        })

        // ─── Group participants ───────────────────────────────────────
        sock.ev.on('group-participants.update', async (update) => {
            try {
                await handleGroupParticipantUpdate(sock, update)
            } catch (err) {
                console.error('❌ group-participants.update error:', err.message)
            }
        })

        // ─── Status ───────────────────────────────────────────────────
        sock.ev.on('status.update', async (status) => {
            try { await handleStatus(sock, status) } catch {}
        })

        sock.ev.on('messages.reaction', async (reaction) => {
            try { await handleStatus(sock, reaction) } catch {}
        })

        // ─── Anticall ─────────────────────────────────────────────────
        const antiCallNotified = new Set()
        sock.ev.on('call', async (calls) => {
            try {
                const { readState } = require('./commands/anticall')
                if (!readState().enabled) return
                for (const call of calls) {
                    const callerJid = call.from || call.peerJid || call.chatId
                    if (!callerJid) continue
                    try {
                        if (typeof sock.rejectCall === 'function' && call.id) {
                            await sock.rejectCall(call.id, callerJid).catch(() => {})
                        }
                        if (!antiCallNotified.has(callerJid)) {
                            antiCallNotified.add(callerJid)
                            setTimeout(() => antiCallNotified.delete(callerJid), 60000)
                            await sock.sendMessage(callerJid, {
                                text: '🎩 Les appels ne sont pas acceptés, Monsieur. Alfred a décliné votre appel.'
                            })
                        }
                    } catch {}
                    setTimeout(async () => {
                        try { await sock.updateBlockStatus(callerJid, 'block') } catch {}
                    }, 800)
                }
            } catch {}
        })

        // ─── Connection ───────────────────────────────────────────────
        sock.ev.on('connection.update', async (s) => {
            const { connection, lastDisconnect, qr } = s

            if (qr) console.log(chalk.yellow('📱 QR Code généré — scannez avec WhatsApp.'))
            if (connection === 'connecting') { console.log(chalk.yellow('🔄 Connexion à WhatsApp...')); global.isBotConnected = false; }

            if (connection === 'open') {
                global.isBotConnected = true;
                try {
                    const botNumber = sock.user.id.split(':')[0] + '@s.whatsapp.net'
                    await sock.sendMessage(botNumber, {
                        text:
`┏━━━━━━━━━━━━━━━━━━━━━━━┓
┃  🎄  *MAISON VALENHART*  ❄️
┗━━━━━━━━━━━━━━━━━━━━━━━┛

╭────〔 ✅ CONNEXION ÉTABLIE 〕────
│ 🟢 *Alfred est en service — Joyeux Noël !* 🎅
│ ⏰ *Heure :* ${new Date().toLocaleString('fr-FR')}
│ 👑 *Maître :* ${settings.botOwner}
│ 📋 *Version :* v${settings.version}
╰──────────────────────────

┏━━━━━━━━━━━━━━━━━━━━━━━┓
┃ _"La Maison VALENHART vous_
┃  _souhaite un Joyeux Noël."_
┃          — *Alfred* 🎩
┗━━━━━━━━━━━━━━━━━━━━━━━┛`
                    })
                } catch (err) {
                    console.error('Startup message error:', err.message)
                }

                await delay(1999)
                console.log(chalk.bold.blue(`\n\n          [ ${global.botname} ]\n`))
                console.log(chalk.cyan('< ================================================== >'))
                console.log(chalk.magenta(`${global.themeemoji} MAISON  : VALENHART MD`))
                console.log(chalk.magenta(`${global.themeemoji} MAÎTRE  : ${settings.botOwner}`))
                console.log(chalk.magenta(`${global.themeemoji} NUMÉRO  : ${owner[0] || phoneNumber}`))
                console.log(chalk.magenta(`${global.themeemoji} VERSION : v${settings.version}`))
                console.log(chalk.green(`${global.themeemoji} Alfred est opérationnel. ✅`))
                console.log(chalk.cyan('< ================================================== >'))

                // PP du compte principal : changement automatique désactivé (utilisez .setpp si besoin)
            }

            if (connection === 'close') {
                global.isBotConnected = false;
                const statusCode = lastDisconnect?.error?.output?.statusCode
                const shouldReconnect = statusCode !== DisconnectReason.loggedOut

                console.log(chalk.red(`❌ Connexion fermée — code : ${statusCode}`))

                if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
                    try {
                        rmSync('./session', { recursive: true, force: true })
                        console.log(chalk.yellow('🗑️ Session supprimée — veuillez vous ré-authentifier.'))
                    } catch (err) {
                        console.error('Erreur suppression session:', err.message)
                    }
                    process.exit(0)
                }

                if (shouldReconnect) {
                    console.log(chalk.yellow('♻️ Reconnexion dans 5s...'))
                    await delay(5000)
                    startBot()
                }
            }
        })

        return sock

    } catch (error) {
        console.error('❌ Erreur critique startBot:', error.message)
        await delay(5000)
        startBot()
    }
}

// ─── Launch ───────────────────────────────────────────────────────────────────
startBot().catch((err) => {
    console.error('❌ Erreur fatale:', err)
    process.exit(1)
})

process.on('uncaughtException', (err) => console.error('❌ Exception non capturée:', err.message))
process.on('unhandledRejection', (err) => console.error('❌ Rejet non géré:', err?.message || err))

// ─── Hot reload ───────────────────────────────────────────────────────────────
const file = require.resolve(__filename)
fs.watchFile(file, () => {
    fs.unwatchFile(file)
    console.log(chalk.redBright(`🔄 Rechargement de ${__filename}`))
    delete require.cache[file]
    require(file)
})
