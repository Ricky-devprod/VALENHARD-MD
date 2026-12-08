# 🎄 VALENHART MD — Alfred (édition Noël)
# Image complète : contient déjà python3, make, g++, git, curl (aucun apt-get nécessaire)
FROM node:20-bookworm

ENV NODE_ENV=production \
    TZ=Africa/Douala

# ffmpeg + ffprobe en binaires statiques depuis Docker Hub (sans apt)
COPY --from=mwader/static-ffmpeg:7.1 /ffmpeg  /usr/local/bin/ffmpeg
COPY --from=mwader/static-ffmpeg:7.1 /ffprobe /usr/local/bin/ffprobe

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev --legacy-peer-deps && npm cache clean --force

COPY . .

RUN mkdir -p /app/session /app/data /app/tmp /app/temp
VOLUME ["/app/session", "/app/data"]

CMD ["npm", "run", "start:optimized"]
