FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY TERMS.md PRIVACY.md ./
RUN mkdir -p /app/data && chown -R node:node /app

USER node
VOLUME ["/app/data"]
CMD ["npm", "start"]
