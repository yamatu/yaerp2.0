# Pinned to a patched release (Oct 2026 Node.js security release); bump on new security releases.
FROM node:24.22.1-bookworm-slim
ARG DEBIAN_MIRROR=mirrors.ustc.edu.cn
ARG NPM_REGISTRY=https://registry.npmmirror.com

RUN (sed -i "s|deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources || true) && apt-get -o Acquire::Retries=3 update && apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
    chromium \
    ca-certificates \
    fonts-noto-cjk \
    fonts-noto-color-emoji \
    dumb-init \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=true
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --registry=${NPM_REGISTRY} --fetch-retries=5 || npm install --omit=dev --registry=${NPM_REGISTRY} --fetch-retries=5
COPY server.js ./

ENV NODE_ENV=production \
    PORT=3010 \
    WHATSAPP_DATA_DIR=/data \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

RUN mkdir -p /data && chown -R node:node /app /data
USER node

EXPOSE 3010
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server.js"]
