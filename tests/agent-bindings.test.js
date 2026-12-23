import test from 'node:test';
import assert from 'node:assert/strict';
import { createToolBindingRegistry, resolveToolBinding } from '../packages/agent/index.js';

test('host registry resolves only explicitly registered logical bindings', () => {
  const handler = async input => ({ result: input.value });
  const registry = createToolBindingRegistry([
    { binding: 'catalog.readProduct', handler }
  ]);
  assert.equal(registry.has('catalog.readProduct'), true);
  assert.equal(registry.resolve('catalog.readProduct'), handler);
  assert.deepEqual(registry.list(), ['catalog.readProduct']);
  assert.equal(resolveToolBinding({ host: 'catalog.readProduct' }, registry), handler);
});

test('unknown and malformed host bindings fail closed', () => {
  const registry = createToolBindingRegistry([]);
  assert.equal(registry.resolve('catalog.unknown'), null);
  assert.equal(resolveToolBinding({ host: 'catalog.unknown' }, registry), null);
  assert.equal(resolveToolBinding({ host: '../secret' }, registry), null);
  assert.equal(resolveToolBinding({ host: 'sk-secret-value' }, registry), null);
});

test('registry rejects invalid entries and duplicate bindings', () => {
  assert.throws(() => createToolBindingRegistry({}), /array/);
  assert.throws(() => createToolBindingRegistry([{ binding: 'catalog.read', handler: 'not-a-function' }]), /function handler/);
  assert.throws(() => createToolBindingRegistry([
    { binding: 'catalog.read', handler() {} },
    { binding: 'catalog.read', handler() {} }
  ]), /Duplicate tool binding/);
  assert.throws(() => createToolBindingRegistry([{ binding: 'sk-secret-value', handler() {} }]), /valid logical binding/);
});

test('registry facade does not expose a mutable handler map', () => {
  const registry = createToolBindingRegistry([{ binding: 'catalog.read', handler() {} }]);
  assert.deepEqual(Object.keys(registry).sort(), ['has', 'list', 'resolve']);
  assert.equal(Object.isFrozen(registry), true);
  assert.equal(registry.handlers, undefined);
});
