FROM node:26-trixie-slim AS build
ENV CI=true
RUN npm install -g corepack && corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
# Vite bakes VITE_* from .env into the bundle; nothing else in .env reaches the final image.
COPY . .
RUN pnpm build

FROM nginx:1.30-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
