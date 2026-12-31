FROM node:22-alpine AS dependencies
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json ./packages/core/
COPY packages/sdk/package.json ./packages/sdk/
COPY packages/viewer/package.json ./packages/viewer/
COPY packages/react/package.json ./packages/react/
COPY packages/vue/package.json ./packages/vue/
RUN corepack enable && corepack prepare pnpm@12.3.4 --activate
RUN pnpm install --frozen-lockfile --ignore-scripts

FROM dependencies AS admin-build
COPY scripts/build-admin.mjs scripts/
COPY packages/ packages/
COPY apps/admin/ apps/admin/
COPY apps/preview/config.json apps/preview/config.json
RUN node scripts/build-admin.mjs

FROM node:22-alpine AS admin
WORKDIR /srv
COPY --from=admin-build /app/apps/admin/dist/ apps/admin/dist/
COPY package.json ./
COPY scripts/diagnostic-receiver.mjs scripts/
COPY services/admin/ services/admin/
USER node
CMD ["node", "services/admin/server.mjs"]

FROM dependencies AS build
COPY . .
RUN pnpm run build --preview

FROM nginx:alpine
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist/web/ /srv/preview/
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -q -O /dev/null http://127.0.0.1:8080/config.json || exit 1
ENTRYPOINT ["nginx", "-p", "/srv/preview/", "-c", "/etc/nginx/nginx.conf", "-e", "stderr"]
CMD ["-g", "daemon off;"]
