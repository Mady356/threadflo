FROM node:22.22.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY lib ./lib
COPY scripts ./scripts
ENV THREADFLO_WORKER_KIND=classification
USER node
CMD ["node", "--import", "tsx", "scripts/garment-worker.ts"]
