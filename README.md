# Vundeka Frontend

Vundeka is an independent programming-language and frontend ecosystem prototype.

## Current baseline

The initial source snapshot is **Vundeka Frontend 0.6.0-alpha.1**.

The complete source archive is stored at:

- [vundeka-frontend-0.6.0-alpha.1.zip](./releases/vundeka-frontend-0.6.0-alpha.1.zip)

The archive contains the compiler, UI runtime, HTTP client, Connect registry, Supabase adapter, router, CLI, examples, documentation and tests.

## Requirements

- Node.js 20+
- Python 3.10+ (only for the FastAPI example)

## Run after extracting the archive

Extract the ZIP, enter the `vundeka-prototype` directory and run:

```bash
npm test
npm run vundeka:check:website
npm run vundeka:build:website
```

See the extracted project's `README.md` for Node, Python and Supabase integration instructions.

## Project status

This is an alpha prototype, not a stable production release. The roadmap is documented in the source archive under `docs/ROADMAP.md`.