FROM node:22.22.0-bookworm-slim AS node
FROM python:3.13.0-slim-bookworm
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm
WORKDIR /opt/threadflo
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates libgomp1 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY workers/ai/requirements.txt workers/ai/requirements.txt
ENV SAM2_BUILD_CUDA=0
RUN python3 -m venv /opt/vision && /opt/vision/bin/pip install --no-cache-dir torch==2.14.0 torchvision==0.29.0 setuptools wheel && /opt/vision/bin/pip install --no-cache-dir --no-build-isolation -r workers/ai/requirements.txt
COPY lib lib
COPY scripts scripts
COPY tsconfig.json ./
ENV THREADFLO_VISION_PYTHON=/opt/vision/bin/python HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 OMP_NUM_THREADS=2
RUN useradd --create-home worker && chown -R worker:worker /opt/threadflo
USER worker
# Mount models and an explicitly approved environment file; no secrets baked in.
STOPSIGNAL SIGTERM
CMD ["node", "--env-file=/run/secrets/threadflo-worker.env", "--import", "tsx", "scripts/garment-worker.ts"]
