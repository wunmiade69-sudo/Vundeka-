# Vundeka Frontend

Vundeka is an independent programming-language and frontend ecosystem prototype.

## Current source version

**Vundeka Frontend 0.6.2-alpha.1**

The repository stores the complete 0.6.1 baseline source snapshot and the 0.6.2 state-store update as a reproducible patch. This preserves the full project without committing generated build output as a substitute for source.

The 0.6.2 update adds:
- Immutable, versioned application-state snapshots.
- Safe nested state updates and reset/replacement operations.
- Selector subscriptions and derived stores.
- Batched state notifications.
- Compiler-generated state-store integration for UI reads, event actions, form updates and HTTP responses.
- Expanded regression tests and updated website example.

## Restore the latest source

Run these commands from the repository root (Linux, macOS or Termux):

```bash
# Restore the 0.6.1 baseline
cat releases/vundeka-frontend-0.6.1-alpha.1.tar.xz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.1-alpha.1.tar.xz

echo "8841ad9834f8287fe3fb986b9a4342cac6e2c5e6006af36fd42d53f303d598b6  /tmp/vundeka-frontend-0.6.1-alpha.1.tar.xz" \
  | sha256sum -c -

mkdir -p /tmp/vundeka-source
tar -xJf /tmp/vundeka-frontend-0.6.1-alpha.1.tar.xz -C /tmp/vundeka-source

# Apply the 0.6.2 source update
cat releases/vundeka-frontend-0.6.2-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.2-alpha.1.patch.gz

echo "bf24f9b009cb5a463c2a61dc284a86ce990c6c81a7c464af5200a30e64624482  /tmp/vundeka-frontend-0.6.2-alpha.1.patch.gz" \
  | sha256sum -c -

gzip -dc /tmp/vundeka-frontend-0.6.2-alpha.1.patch.gz \
  > /tmp/vundeka-frontend-0.6.2-alpha.1.patch

patch --directory=/tmp/vundeka-source -p1 \
  < /tmp/vundeka-frontend-0.6.2-alpha.1.patch

cd /tmp/vundeka-source/vundeka-prototype
```

## Requirements

- Node.js 20+
- Python 3.10+ (only for the FastAPI example)

## Run checks

From the extracted `vundeka-prototype` directory:

```bash
npm test
npm run vundeka:check:website
npm run vundeka:build:website
```

## Project status

This is an alpha prototype, not a stable production release. The current local verification is 62 passing automated tests, successful website compilation and a successful website build. Live Supabase verification and real-browser visual testing remain outstanding. Consult `docs/ROADMAP.md` for the remaining milestones.
