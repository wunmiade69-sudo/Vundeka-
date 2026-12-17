# Vundeka package manager example

This project demonstrates a local Vundeka source package and a transitive package dependency.

```bash
cd examples/package-manager
node ../../packages/cli/index.mjs install
node ../../packages/cli/index.mjs verify
node ../../packages/cli/index.mjs check
node ../../packages/cli/index.mjs build --out /tmp/vundeka-package-manager-demo.js
```

`@acme/ui-kit` depends on `@acme/tokens`. Both packages contain only `.vdk` source and explicit Vundeka exports. The package manager copies them into the ignored `vundeka_modules/` directory, stores a SHA-256 integrity record in `vundeka.lock.json`, and caches content under `.vundeka/cache/`.

The package lock is committed; installed copies and cache data are not. This release supports local `file:` directory sources only. It does not contact a registry or run package lifecycle scripts.
