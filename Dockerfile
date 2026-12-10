# frontend/Dockerfile — dev/test frontend.                     marker: patch_fe_static_dev
#
# The test site is a STATIC build served by an unprivileged web server, exactly as the
# production site is a static build (Dockerfile.prod). This image runs no Node process and
# no development server, as no user, and holds no source tree.
#
# Why: `vite` (the dev server) executes project code on request, is not built to face the
# internet, and here ran as root with the source tree mounted writable. Reachable through
# test.verisphere.co, it was taken over and used to run a miner (incident 2026-12-10).
# A dev server is for a developer's own machine (`npm run dev`, loopback only).
#
# Stage 1 protocol-builder : build @verisphere/protocol dist.
# Stage 2 frontend-builder : `vite build` with VITE_* baked in at BUILD time; fails loud on
#                            an empty WalletConnect project id or chain env.
# Stage 3 web              : nginx, non-root, serves /usr/share/nginx/html on :5173 with
#                            the SPA fallback. /api and /c are routed by the host's nginx.

# -- Stage 1: protocol -------------------------------------------------------
FROM node:20-slim AS protocol-builder
WORKDIR /protocol
COPY core/out ../core/out
COPY protocol/package*.json ./
RUN npm install
COPY protocol/src ./src
COPY protocol/script ./script
COPY protocol/tsconfig.json ./
RUN npm run build
# the frontend supplies wagmi/react (Vite dedupe enforces one copy either way)
RUN rm -rf node_modules/wagmi node_modules/@wagmi node_modules/react node_modules/react-dom

# -- Stage 2: static SPA build -----------------------------------------------
FROM node:20-slim AS frontend-builder
WORKDIR /frontend
COPY --from=protocol-builder /protocol /protocol
ENV PROTOCOL_PATH=/protocol
COPY frontend/package*.json ./
RUN npm install --legacy-peer-deps
COPY frontend/ .

# VITE_* are baked into the static bundle (build args, not runtime env).
ARG VITE_API_BASE=/api
ARG VITE_CHAIN_ENV
ARG VITE_WALLETCONNECT_PROJECT_ID

RUN set -e; \
    if [ -z "$VITE_WALLETCONNECT_PROJECT_ID" ] || [ "$VITE_WALLETCONNECT_PROJECT_ID" = "fallback-local-id" ]; then \
      echo "FATAL(frontend build): VITE_WALLETCONNECT_PROJECT_ID is empty or the 'fallback-local-id' sentinel." >&2; \
      echo "  Pass it from the resolved env at build time, e.g.:" >&2; \
      echo "    docker compose --env-file /dev/shm/vsp-resolved.env build frontend" >&2; \
      exit 1; \
    fi; \
    if [ -z "$VITE_CHAIN_ENV" ]; then \
      echo "FATAL(frontend build): VITE_CHAIN_ENV is empty." >&2; exit 1; \
    fi

ENV VITE_API_BASE=$VITE_API_BASE \
    VITE_CHAIN_ENV=$VITE_CHAIN_ENV \
    VITE_WALLETCONNECT_PROJECT_ID=$VITE_WALLETCONNECT_PROJECT_ID
RUN npm run build && test -s dist/index.html

# -- Stage 3: unprivileged static web server ----------------------------------
# nginx-unprivileged runs as uid 101 and keeps its pid and temp files under /tmp, so the
# container can run with a read-only root filesystem and no capabilities (see compose).
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY frontend/nginx.static.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend-builder /frontend/dist /usr/share/nginx/html
RUN nginx -t
EXPOSE 5173
