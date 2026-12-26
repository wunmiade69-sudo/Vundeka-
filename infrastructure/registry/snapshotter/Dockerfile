# Official Node 24 Alpine multi-platform index digest. Override only with another independently verified digest.
# Do not replace this with a mutable tag.
ARG NODE_BASE_IMAGE=node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
FROM ${NODE_BASE_IMAGE}

WORKDIR /opt/vundeka-snapshotter
COPY infrastructure/registry/snapshotter/cli.mjs ./cli.mjs
USER 65532:65532
ENTRYPOINT ["node", "/opt/vundeka-snapshotter/cli.mjs"]
