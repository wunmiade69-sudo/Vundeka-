import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../packages/compiler/index.js';

test('frontend compiler output exposes a disposable app entry and keeps declared app state HMR-stable', () => {
  const source = `import UI from "vundeka/ui"
app HmrCounter {
  state count = 0
  page Home {
    column {
      text(count)
      button("Add") {
        onClick { increment(count) }
      }
    }
  }
}
`;
  const result = compile(source, { runtimeTarget: 'frontend' });
  assert.equal(result.success, true, JSON.stringify(result.diagnostics));
  assert.match(result.code, /globalThis\.__VUNDEKA_HMR_STATES__/);
  assert.match(result.code, /__vdkStates\[__vdkStateKey\]/);
  assert.match(result.code, /__vdkMissingState/);
  assert.match(result.code, /export \{ __paxiRender, __paxiDispose \}/);
  assert.match(result.code, /__vdkState\.update\("count"/);
});
