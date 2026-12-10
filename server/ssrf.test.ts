import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateIp } from './ssrf.ts';
import { checkIframeAllowed } from './urlCheck.ts';

test('isPrivateIp blocks IPv4, expanded IPv4-mapped IPv6, and fe80::/10 link-local addresses', () => {
  assert.equal(isPrivateIp('127.0.0.1'), true);
  assert.equal(isPrivateIp('10.0.0.5'), true);
  assert.equal(isPrivateIp('172.16.4.1'), true);
  assert.equal(isPrivateIp('192.168.1.1'), true);
  assert.equal(isPrivateIp('169.254.169.254'), true);
  assert.equal(isPrivateIp('::1'), true);
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIp('::ffff:7f00:1'), true);
  assert.equal(isPrivateIp('::ffff:a9fe:a9fe'), true);
  assert.equal(isPrivateIp('0:0:0:0:0:ffff:7f00:1'), true);
  assert.equal(isPrivateIp('fe80::1'), true);
  assert.equal(isPrivateIp('fe90::1'), true);
  assert.equal(isPrivateIp('febf::1'), true);
  assert.equal(isPrivateIp('8.8.8.8'), false);
  assert.equal(isPrivateIp('::ffff:0808:0808'), false);
  assert.equal(isPrivateIp('2606:4700:4700::1111'), false);
});

test('checkIframeAllowed properly distinguishes standalone wildcard vs domain-restricted CSP frame-ancestors', () => {
  assert.equal(
    checkIframeAllowed(new Headers({ 'content-security-policy': "frame-ancestors 'self' https://*.example.com" })),
    false,
  );
  assert.equal(
    checkIframeAllowed(new Headers({ 'content-security-policy': 'frame-ancestors *' })),
    true,
  );
  assert.equal(
    checkIframeAllowed(new Headers({ 'x-frame-options': 'SAMEORIGIN' })),
    false,
  );
});
