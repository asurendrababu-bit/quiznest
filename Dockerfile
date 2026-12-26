FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM dependencies AS build
COPY . .
RUN npm run typecheck && npm run build

FROM node:22-bookworm-slim AS runtime
ARG RELEASE_VERSION=local-development
ARG SOURCE_COMMIT=local-development
LABEL org.opencontainers.image.version=$RELEASE_VERSION org.opencontainers.image.revision=$SOURCE_COMMIT
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/.build ./metadata
COPY --from=build /app/data ./data
USER node
EXPOSE 3000
CMD ["node", "dist/server/index.js"]
