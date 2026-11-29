FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID
ARG NEXT_PUBLIC_PLATFORM_DOMAIN
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE
ENV NEXT_TELEMETRY_DISABLED=1 FIELDMAPPER_CLOUD_RUN=1
RUN node deploy/cloud-run/check-public-backend.mjs && npm run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build /app/deploy/cloud-run/ingress.mjs /app/deploy/cloud-run/start.mjs ./deploy/cloud-run/
USER node
EXPOSE 8080
CMD ["node", "deploy/cloud-run/start.mjs"]
