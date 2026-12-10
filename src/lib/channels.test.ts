import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAndValidateUrl,
  normalizeChannelCompareKey,
  detectChannelProfile,
  parseUploadedUrlsText,
  createChannelFromUrl,
} from './channels';

test('normalizeAndValidateUrl normalizes domain-only inputs and rejects unsafe schemes', () => {
  const valid = normalizeAndValidateUrl('chatgpt.com');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.url, 'https://chatgpt.com/');
    assert.equal(valid.hostname, 'chatgpt.com');
  }

  assert.equal(normalizeAndValidateUrl('javascript:alert(1)').ok, false);
  assert.equal(normalizeAndValidateUrl('http://127.0.0.1:8080/api').ok, false);
  assert.equal(normalizeAndValidateUrl('http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(normalizeAndValidateUrl('http://[fe90::1]/').ok, false);
});

test('normalizeChannelCompareKey matches www and non-www aliases cleanly', () => {
  assert.equal(
    normalizeChannelCompareKey('https://www.meta.ai/'),
    normalizeChannelCompareKey('https://meta.ai'),
  );
  assert.equal(
    normalizeChannelCompareKey('https://chat.openai.com/'),
    normalizeChannelCompareKey('https://chatgpt.com'),
  );
  assert.notEqual(
    normalizeChannelCompareKey('https://chatgpt.com/'),
    normalizeChannelCompareKey('https://chatgpt.com.evil.com/'),
  );
});

test('detectChannelProfile identifies ChatGPT, Claude AI, Meta AI, and custom AI sites as browser-bridge', () => {
  const gpt = detectChannelProfile('https://chatgpt.com/');
  assert.equal(gpt.name, 'ChatGPT');
  assert.equal(gpt.provider, 'chatgpt');
  assert.equal(gpt.mode, 'browser-bridge');

  const claude = detectChannelProfile('https://claude.ai/');
  assert.equal(claude.name, 'Claude AI');
  assert.equal(claude.provider, 'claude');

  const meta = detectChannelProfile('https://www.meta.ai/');
  assert.equal(meta.name, 'Meta AI');
  assert.equal(meta.provider, 'meta');

  const custom = detectChannelProfile('https://hf.co/chat');
  assert.equal(custom.mode, 'browser-bridge');
});

test('parseUploadedUrlsText handles txt, quoted CSV, dot-names, ports/queries, and single/array JSON', () => {
  const txtResult = parseUploadedUrlsText(`
    # My AI websites
    https://chatgpt.com
    claude.ai
    https://chatgpt.com/
    http://localhost:3000
  `);
  assert.equal(txtResult.entries.length, 2);
  assert.equal(txtResult.skipped, 1);

  const csvResult = parseUploadedUrlsText(
    '"Meta AI, Official",https://www.meta.ai\nDr.Ai,https://example.com/chat?v=1,2\nPerplexity,https://www.perplexity.ai',
  );
  assert.equal(csvResult.entries.length, 3);
  assert.equal(csvResult.entries[0]?.name, 'Meta AI, Official');
  assert.equal(csvResult.entries[1]?.name, 'Dr.Ai');
  assert.equal(csvResult.entries[1]?.url, 'https://example.com/chat?v=1');

  const singleJson = parseUploadedUrlsText(
    JSON.stringify({ name: 'Solo Bot', url: 'https://solo.example.com' }),
  );
  assert.equal(singleJson.entries.length, 1);
  assert.equal(singleJson.entries[0]?.name, 'Solo Bot');
});

test('createChannelFromUrl constructs channel with custom mode override', () => {
  const created = createChannelFromUrl('https://www.meta.ai', 'Meta AI', 'embedded-frame');
  assert.equal(created.ok, true);
  if (created.ok) {
    assert.equal(created.channel.name, 'Meta AI');
    assert.equal(created.channel.mode, 'embedded-frame');
    assert.equal(created.channel.enabled, true);
  }
});
