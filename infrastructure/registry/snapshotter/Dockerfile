# Build with --build-arg NODE_BASE_IMAGE=<trusted Node image>@sha256:<digest>.
# The base image is intentionally caller-pinned; never build this worker from a mutable tag.
ARG NODE_BASE_IMAGE
FROM ${NODE_BASE_IMAGE}

WORKDIR /opt/vundeka-snapshotter
COPY infrastructure/registry/snapshotter/cli.mjs ./cli.mjs
USER 65532:65532
ENTRYPOINT ["node", "/opt/vundeka-snapshotter/cli.mjs"]
