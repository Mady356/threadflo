ARG DEPENDENCY_IMAGE
FROM ${DEPENDENCY_IMAGE} AS dependencies
FROM node@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94
COPY --from=dependencies /suite/node_modules /opt/threadflo/node_modules
COPY --from=dependencies /suite/package-lock.json /opt/threadflo/package-lock.json
WORKDIR /work
