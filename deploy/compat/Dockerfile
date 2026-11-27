FROM node:22-bookworm-slim
WORKDIR /app
COPY --chown=node:node gateway.mjs ./
ENV NODE_ENV=production PORT=8080
USER node
CMD ["node", "gateway.mjs"]
