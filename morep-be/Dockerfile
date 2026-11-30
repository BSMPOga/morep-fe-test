FROM node:26-trixie-slim AS build
ENV CI=true
RUN npm install -g corepack && corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm install --prod --frozen-lockfile

FROM node:26-trixie-slim
# Chromium for PDF printing (puppeteer-core ships no browser).
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation \
	&& rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PDF_CHROME_PATH=/usr/bin/chromium
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
COPY --from=build /app/certs certs
USER node
EXPOSE 3000
CMD ["node", "dist/main"]
