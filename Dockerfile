# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig*.json vite.config.ts ./
COPY src ./src
COPY web ./web
RUN npm run typecheck && npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS clients
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
RUN npm install --prefix /opt/cli --include=optional --no-audit --no-fund \
    @openai/codex@0.180.0 @anthropic-ai/claude-code@2.1.358
# Pinned Google Antigravity CLI 1.6.4 release manifests.
ARG TARGETARCH
RUN set -eu; \
    case "$TARGETARCH" in \
      amd64) archive=linux-x64/cli_linux_x64.tar.gz; \
        digest=ec5844c3130cd78b9ccdb10ec9bf6f6ec960933b4cc3efe7c23c6a80b4635591d2a4b3cc9d8e25c5afe0b60adddca3452cbea67112bade42f09240ad5e1d3272 ;; \
      arm64) archive=linux-arm/cli_linux_arm64.tar.gz; \
        digest=4ccca64dd7eb8aafcc0513350f4d7f3b46c71c2a71751eca329a0c492b4c59fe627d9e741786dcba0fb02c70143747392eb1380573ce0629690868afee409265 ;; \
      *) echo "Unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL --retry 3 "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.4-4620199824064512/$archive" -o /tmp/agy.tgz; \
    echo "$digest  /tmp/agy.tgz" | sha512sum -c -; \
    tar -xzf /tmp/agy.tgz -C /tmp antigravity; \
    install -m 0755 /tmp/antigravity /usr/local/bin/agy

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates git chromium fonts-noto-cjk tini python3 python3-venv \
    && rm -rf /var/lib/apt/lists/* && mkdir /output && chown node:node /output
ENV PATH="/opt/cli/node_modules/.bin:${PATH}" \
    MODEL_CHECK_OUTPUT_DIR=/output \
    MODEL_CHECK_CHROME_PATH=/usr/bin/chromium \
    NODE_ENV=production
WORKDIR /app
COPY --from=clients /opt/cli /opt/cli
COPY --from=clients /usr/local/bin/agy /usr/local/bin/agy
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE NOTICE.md ./
COPY data ./data
COPY scripts/smoke-harnesses.mjs scripts/setup-mini.sh scripts/mini-benchmark.py ./scripts/
RUN npm run setup:mini
USER node
# Real clients must complete a round against a loopback gateway without any login or network.
RUN --network=none codex --version && claude --version && agy --version \
    && node dist/cli/index.js --help && node scripts/smoke-harnesses.mjs
ENTRYPOINT ["/usr/bin/tini", "--", "node", "/app/dist/cli/index.js"]
CMD ["--help"]
