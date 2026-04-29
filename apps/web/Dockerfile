# Build the SPA outside (`pnpm --filter @app/web build`) then build this image
# from `apps/web/` so the COPY picks up the local `dist/`.
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY dist/ /usr/share/nginx/html/
EXPOSE 8080
