# 🎄 VALENHART MD — Alfred (édition Noël)
FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    TZ=Africa/Douala \
    DEBIAN_FRONTEND=noninteractive

# apt robuste : IPv4 forcé + nouvelles tentatives (évite l'erreur "exit code: 100")
RUN printf 'Acquire::ForceIPv4 "true";\nAcquire::Retries "5";\nAcquire::http::Timeout "30";\n' > /etc/apt/apt.conf.d/99network \
    && apt-get update \
    && apt-get install -y --no-install-recommends --fix-missing \
        ffmpeg python3 make g++ git curl ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev --legacy-peer-deps && npm cache clean --force

COPY . .

RUN mkdir -p /app/session /app/data /app/tmp /app/temp
VOLUME ["/app/session", "/app/data"]

CMD ["npm", "run", "start:optimized"]
