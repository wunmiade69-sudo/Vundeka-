# Build with NODE_BASE_IMAGE set to a registry reference pinned by @sha256 digest.
ARG NODE_BASE_IMAGE
FROM ${NODE_BASE_IMAGE}

ENV NODE_ENV=production
WORKDIR /opt/vundeka
COPY packages/agent/container-worker.js /opt/vundeka/container-worker.js
COPY packages/agent/container/tools/ /opt/vundeka/tools/
RUN chmod 0555 /opt/vundeka/container-worker.js && \
    chmod 0555 /opt/vundeka/tools && \
    find /opt/vundeka/tools -type d -exec chmod 0555 {} + && \
    find /opt/vundeka/tools -type f -exec chmod 0444 {} +
USER 65532:65532
WORKDIR /tmp
