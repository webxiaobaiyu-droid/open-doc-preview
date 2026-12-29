FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json ./packages/core/
COPY packages/sdk/package.json ./packages/sdk/
COPY packages/viewer/package.json ./packages/viewer/
COPY packages/react/package.json ./packages/react/
COPY packages/vue/package.json ./packages/vue/
RUN npm ci --include=dev --ignore-scripts
COPY . .
RUN npm run build -- --preview

FROM nginx:alpine
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist/web/ /srv/preview/
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -q -O /dev/null http://127.0.0.1:8080/config.json || exit 1
ENTRYPOINT ["nginx", "-p", "/srv/preview/", "-c", "/etc/nginx/nginx.conf", "-e", "stderr"]
CMD ["-g", "daemon off;"]
