import { test, describe } from 'node:test';
import assert from 'node:assert';
import { normalizeLinkUrl } from '../src/components/link-popover.js';

describe('normalizeLinkUrl', () => {
  test('adds https:// to bare domains and keeps explicit http(s)', () => {
    assert.strictEqual(normalizeLinkUrl('example.com'), 'https://example.com/');
    assert.strictEqual(normalizeLinkUrl('  http://example.com/a?b=1 '), 'http://example.com/a?b=1');
    assert.strictEqual(normalizeLinkUrl('https://sub.example.co.uk/path'), 'https://sub.example.co.uk/path');
  });

  test('allows mailto and tel', () => {
    assert.strictEqual(normalizeLinkUrl('mailto:me@example.com'), 'mailto:me@example.com');
    assert.strictEqual(normalizeLinkUrl('tel:+15551234'), 'tel:+15551234');
  });

  test('rejects dangerous or unusable schemes', () => {
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>1</script>', 'file:///etc/passwd', 'vbscript:x', 'ftp://example.com']) {
      assert.strictEqual(normalizeLinkUrl(bad), null, bad);
    }
  });

  test('rejects empty input and single-word hosts', () => {
    assert.strictEqual(normalizeLinkUrl(''), null);
    assert.strictEqual(normalizeLinkUrl('   '), null);
    assert.strictEqual(normalizeLinkUrl('notaurl'), null);
  });

  test('host:port without a scheme is treated as a web address', () => {
    assert.strictEqual(normalizeLinkUrl('example.com:8080/x'), 'https://example.com:8080/x');
  });
});
