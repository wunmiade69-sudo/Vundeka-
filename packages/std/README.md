# @vundeka/std

Dependency-free standard utilities for the Vundeka ecosystem.

```js
import * as std from "@vundeka/std";

const urlPart = std.string.slugify("Vundeka — build for everyone");
const amount = std.number.formatCurrency(1250, "NGN", { locale: "en-NG" });
const batches = std.array.chunk([1, 2, 3, 4], 2);
const parsed = std.json.parseJson('{"ready":true}');
```

Subpath exports are available for `string`, `number`, `array`, `object`,
`json`, `result`, and `date`.

The 0.6.6 compiler supports curated imports from `@vundeka/std` and the
listed subpaths inside `.vdk` source files. This built-in mapping does not
install packages or resolve arbitrary third-party dependencies.
