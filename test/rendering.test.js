import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const script = fs.readFileSync(new URL('../public/script.js', import.meta.url), 'utf8');
const markdown = script.slice(script.indexOf('function formatMarkdown('), script.indexOf('//  INPUT EVENTS'));
const escape = script.slice(script.indexOf('function escapeHtml('), script.indexOf('function formatTime('));
const { formatMarkdown } = vm.runInNewContext(`${markdown}\n${escape}\n({ formatMarkdown })`);

test('model content is shown as text, not executable HTML', () => {
  const html = formatMarkdown('Hello <img src=x onerror=alert(1)> **student**');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('<strong>student</strong>'));
  assert.ok(!html.includes('<img'));
});
