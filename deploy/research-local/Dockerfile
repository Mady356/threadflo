# Isolated local research collector and egress proxy. Built only by scripts/research/local-release.mts from a
# reviewed commit: the context holds two reproducible esbuild bundles and nothing else. No npm install, no source tree.
FROM node@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94
WORKDIR /app
COPY research-collector.mjs research-egress-proxy.mjs release.json /app/
ENV NODE_ENV=production
USER node
