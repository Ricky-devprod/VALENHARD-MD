# 🎄 VALENHART MD — Alfred (édition Noël)
FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    TZ=Africa/Douala

# ffmpeg (stickers, audio, vidéo), python3/make/g++ (modules natifs), git, curl
RUN apt-get update && apt-get install -y --no-install-recommends \
        ffmpeg python3 make g++ git curl ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dépendances d'abord (meilleur cache Docker)
COPY package*.json ./
RUN npm install --omit=dev --legacy-peer-deps && npm cache clean --force

COPY . .

# Dossiers persistants : session WhatsApp, données du bot, fichiers temporaires
RUN mkdir -p /app/session /app/data /app/tmp /app/temp
VOLUME ["/app/session", "/app/data"]

CMD ["npm", "run", "start:optimized"]
