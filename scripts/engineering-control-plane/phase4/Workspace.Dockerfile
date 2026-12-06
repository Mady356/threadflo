FROM node@sha256:20a424ecd1d2064a44e12fe287bf3dae443aab31dc5e0c0cb6c74bef9c78911c
ARG LOCK_SHA256
ARG MANIFEST_SHA256
LABEL org.threadflo.lock=$LOCK_SHA256 org.threadflo.manifest=$MANIFEST_SHA256
WORKDIR /opt/threadflo
COPY package.json package-lock.json ./
RUN printf '%s  %s\n%s  %s\n' "$LOCK_SHA256" package-lock.json "$MANIFEST_SHA256" package.json | sha256sum -c - \
 && npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org \
 && npm cache clean --force
WORKDIR /work
