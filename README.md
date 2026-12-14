# Vundeka Frontend

Vundeka is an independent programming-language and frontend ecosystem prototype.

## Current source version

**Vundeka Frontend 0.6.3-alpha.1**

The repository stores the 0.6.1 baseline source snapshot followed by reproducible source patches for 0.6.2 and 0.6.3.

### 0.6.3 changes
- Keyed list syntax: `each item in items key item.id { ... }`.
- Compile-time checks for key selectors and single component roots.
- Key validation for unique non-empty strings and finite numbers.
- Incremental DOM reconciliation that preserves keyed DOM nodes across inserts, removals and reorder operations.
- In-place property, style and event-listener updates.
- Focus retention for keyed inputs.
- Regression tests for keyed updates, reordering and removals.

## Restore the latest source

Run from the repository root on Linux, macOS or Termux:

```bash
# Restore 0.6.1 baseline
cat releases/vundeka-frontend-0.6.1-alpha.1.tar.xz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.1-alpha.1.tar.xz
echo "8841ad9834f8287fe3fb986b9a4342cac6e2c5e6006af36fd42d53f303d598b6  /tmp/vundeka-frontend-0.6.1-alpha.1.tar.xz" \
  | sha256sum -c -
mkdir -p /tmp/vundeka-source
tar -xJf /tmp/vundeka-frontend-0.6.1-alpha.1.tar.xz -C /tmp/vundeka-source

# Apply 0.6.2 state-store update
cat releases/vundeka-frontend-0.6.2-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.2-alpha.1.patch.gz
echo "bf24f9b009cb5a463c2a61dc284a86ce990c6c81a7c464af5200a30e64624482  /tmp/vundeka-frontend-0.6.2-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.2-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.2-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.2-alpha.1.patch

# Apply 0.6.3 keyed collection update
cat releases/vundeka-frontend-0.6.3-alpha.1.patch.gz.b64.part-* \
  | base64 -d > /tmp/vundeka-frontend-0.6.3-alpha.1.patch.gz
echo "20bdb69527c519ce26d78a80ac2ca1b475d57d99cf186e639b96e46d8df975ae  /tmp/vundeka-frontend-0.6.3-alpha.1.patch.gz" \
  | sha256sum -c -
gzip -dc /tmp/vundeka-frontend-0.6.3-alpha.1.patch.gz > /tmp/vundeka-frontend-0.6.3-alpha.1.patch
patch --directory=/tmp/vundeka-source -p1 < /tmp/vundeka-frontend-0.6.3-alpha.1.patch

cd /tmp/vundeka-source/vundeka-prototype
```

## Requirements

- Node.js 20+
- Python 3.10+ (only for the FastAPI example)

## Verify

```bash
npm test
npm run vundeka:check:website
npm run vundeka:build:website
```

## Project status

This is an alpha prototype, not a stable production release. The 0.6.3 update passes 68 automated tests, website compilation and website build checks. The Node reference API smoke test also succeeds. Live Supabase project verification and real-browser visual QA remain outstanding.
