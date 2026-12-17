import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

test('registry OpenAPI document is valid JSON and pins the declared API version', () => {
  const api = readJson('docs/registry/openapi.v1.json');
  assert.equal(api.openapi, '3.1.0');
  assert.equal(api.info.version, '1.0.0-alpha.1');
  assert.ok(api.paths['/packages/{namespace}/{package}/versions/{version}']);
  assert.ok(api.paths['/publishers/{namespace}/packages/{package}/versions']);
  assert.ok(api.paths['/uploads/{uploadId}/complete']);
  assert.ok(api.paths['/artifacts/sha256/{digest}']);
});

test('publisher writes are protected by a scoped bearer and idempotency key', () => {
  const api = readJson('docs/registry/openapi.v1.json');
  const publish = api.paths['/publishers/{namespace}/packages/{package}/versions'].post;
  assert.deepEqual(publish.security, [{ PublisherBearer: [] }]);
  assert.ok(publish.parameters.some(parameter => parameter.name === 'Idempotency-Key' && parameter.required));
});

test('public version metadata exposes immutable digest and lifecycle state', () => {
  const api = readJson('docs/registry/openapi.v1.json');
  const version = api.components.schemas.PackageVersion;
  assert.ok(version.required.includes('artifact'));
  assert.ok(version.properties.artifact.properties.sha256);
  assert.deepEqual(version.properties.status.enum, ['available', 'deprecated', 'yanked']);
  assert.equal(version.additionalProperties, false);
});

test('JSON Schema documents use 2020-12 and reject unknown response fields', () => {
  for (const file of [
    'docs/registry/schemas/package-version.schema.json',
    'docs/registry/schemas/error.schema.json'
  ]) {
    const schema = readJson(file);
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(schema.additionalProperties, false);
  }
});
