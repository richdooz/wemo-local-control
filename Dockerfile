FROM node:18-alpine

LABEL maintainer="your-email@example.com"
LABEL description="WeMo Local Control Server"

WORKDIR /app

# Create non-root user first so we can use --chown in COPY
RUN addgroup -g 1001 -S wemo && adduser -u 1001 -S wemo -G wemo

# Install dependencies first for layer caching
COPY --chown=wemo:wemo package*.json ./
RUN npm ci --only=production && npm cache clean --force

# Copy application code
COPY --chown=wemo:wemo server.js wemo-manager.js persistence.js ./
COPY --chown=wemo:wemo public/ ./public/

# Create data directory
RUN mkdir -p /app/data && chown wemo:wemo /app/data

# Default environment
ENV NODE_ENV=production
ENV PORT=3000
ENV POLL_INTERVAL=30
ENV DISCOVERY_INTERVAL=60

EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/health || exit 1

USER wemo

CMD ["node", "server.js"]
