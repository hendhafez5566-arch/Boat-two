import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';

function element() {
  return {
    children: [],
    style: {},
    appendChild(child) { this.children.push(child); },
    set textContent(text) { this.text = text; this.children = []; },
    get textContent() { return this.text; },
    addEventListener(event, listener) { this[event] = listener; },
  };
}
const root = element();
const body = element();
let attempts = 0;
runInNewContext(await readFile('apps/api/assets/widget.js', 'utf8'), {
  document: {
    currentScript: { src: 'https://widget.invalid/widget.js', getAttribute: () => 'fixture' },
    body,
    createElement: () => Object.assign(element(), { attachShadow: () => root }),
  },
  fetch: async () => {
    attempts++;
    return { ok: false, status: 429, json: async () => ({ message: 'Too many requests' }) };
  },
});
// A limited config request leaves a visible retry control rather than hiding the widget.
await setImmediate();
assert.equal(root.children.length, 1);
assert.match(root.children[0].textContent, /try again/i);
await root.children[0].click();
assert.equal(attempts, 2);
assert.equal(root.children.length, 1);
