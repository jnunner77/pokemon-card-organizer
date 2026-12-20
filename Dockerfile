# syntax=docker/dockerfile:1
# The card reader for Find a card -> Scan (Tesseract.js) comes from dev dependencies, so it is
# copied into public/vendor/ocr here and the final image still installs production dependencies only.
FROM node:22-bookworm-slim AS ocr
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY scripts/vendor-ocr.ts ./scripts/
RUN node scripts/vendor-ocr.ts && test -f public/vendor/ocr/worker.min.js

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4100 \
    DATA_DIR=/data \
    SECRETS_DIR=/secrets \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY server ./server
COPY scripts ./scripts
COPY public ./public
COPY --from=ocr /app/public/vendor/ocr ./public/vendor/ocr
# The data and secrets directories are owned by the unprivileged user so fresh volumes inherit it.
# Secrets (PriceCharting's API token) have a volume of their own, so backups of /data never hold them.
RUN mkdir -p /data /secrets && chown node:node /data /secrets && chmod 700 /secrets
USER node
VOLUME ["/data", "/secrets"]
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4100) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
# Node runs the TypeScript directly (type stripping): no build step and no loader.
CMD ["node", "src/main.ts"]
