# Vundeka Frontend

Vundeka is an independent programming-language and frontend ecosystem prototype.

## Current source snapshot

**Vundeka Frontend 0.6.1-alpha.1**

This alpha source snapshot includes:
- A Vundeka source compiler and command-line tool.
- An independent UI runtime.
- Custom reusable components and conditional rendering.
- Client-side routing foundations.
- HTTP and Vundeka Connect abstractions.
- A Supabase adapter for database, authentication, storage and Realtime.
- Node.js and Python backend examples.
- Tests and technical documentation.

The compressed source archive is stored in `releases/` as eleven ordered Base64 text parts because the repository file connector accepts text files rather than binary release uploads.

## Restore the source archive

Run these commands from the repository root (Linux, macOS or Termux):

```bash
cat releases/vundeka-frontend-0.6.1-alpha.1.tar.xz.b64.part-* \
  | base64 -d > vundeka-frontend-0.6.1-alpha.1.tar.xz

echo "8841ad9834f8287fe3fb986b9a4342cac6e2c5e6006af36fd42d53f303d598b6  vundeka-frontend-0.6.1-alpha.1.tar.xz" \
  | sha256sum -c -

tar -xJf vundeka-frontend-0.6.1-alpha.1.tar.xz
cd vundeka-prototype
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

See the source project's `README.md` and `docs/` directory for setup, architecture, backend integration and roadmap details.

## Project status

This is an alpha prototype, not a stable production release. Live Supabase verification and real-browser visual testing remain outstanding. Features in the roadmap should not be treated as implemented until they have passing tests and working examples.
