FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        chromium \
        dumb-init \
        fonts-liberation \
        git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY app/package.json /app/package.json
RUN npm install --omit=dev
COPY app/index.js /app/index.js
COPY run.sh /run.sh
RUN chmod +x /run.sh

CMD ["/usr/bin/dumb-init", "--", "/run.sh"]
