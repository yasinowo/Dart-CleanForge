const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const sourcePath = path.join(__dirname, '..', 'src', 'sidebar', 'sidebar_provider.ts');
const source = fs.readFileSync(sourcePath, 'utf8');
const start = source.indexOf('function validateRunnerForm(operation) {');
const end = source.indexOf('\nfunction showTryApiValidation', start);
assert.ok(start >= 0 && end > start, 'Try API validation function missing');
const functionSource = source.slice(start, end);

const attributes = new Map();
const pathInput = {
  dataset: { name: 'userId', location: 'path' },
  value: '',
  setAttribute(name, value) { attributes.set(name, value); },
  focus() { this.focused = true; },
};
const bodyInput = {
  value: '',
  setAttribute(name, value) { attributes.set(name, value); },
  focus() { this.focused = true; },
};
const contentTypeInput = { value: 'application/json' };
const document = {
  querySelectorAll(selector) {
    return selector === '#inspectorContent .try-param' ? [pathInput] : [];
  },
  getElementById(id) {
    if (id === 'tryBody') return bodyInput;
    if (id === 'tryContentType') return contentTypeInput;
    return null;
  },
};
const sandbox = { document };
vm.runInNewContext(`${functionSource}\nthis.validateRunnerForm = validateRunnerForm;`, sandbox);

const operation = {
  parameters: [{ name: 'userId', location: 'path', required: true }],
  requestBody: { required: true },
};

let result = sandbox.validateRunnerForm(operation);
assert.deepEqual(Array.from(result.issues), [
  'userId (path) is required.',
  'Request body is required.',
]);
assert.equal(result.firstInvalid, pathInput);
assert.equal(attributes.get('aria-invalid'), 'true');

pathInput.value = '42';
bodyInput.value = '{"name":"Ada"}';
result = sandbox.validateRunnerForm(operation);
assert.deepEqual(Array.from(result.issues), []);
assert.equal(attributes.get('aria-invalid'), 'false');

bodyInput.value = '{ invalid json';
result = sandbox.validateRunnerForm(operation);
assert.equal(result.issues.length, 1);
assert.match(result.issues[0], /^Request body must be valid JSON:/);
assert.equal(result.firstInvalid, bodyInput);
assert.equal(attributes.get('aria-invalid'), 'true');

bodyInput.value = '';
result = sandbox.validateRunnerForm({ parameters: [], requestBody: { required: false } });
assert.deepEqual(Array.from(result.issues), []);

console.log('INSPECTOR_VALIDATION_SMOKE_OK required-fields=json-body');
