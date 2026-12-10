import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPreviewableHtmlCode,
  isSafeFileSrc,
  isSafeImageSrc,
  isSafeMediaSrc,
  parseInlineSegments,
  parseMarkdownBlocks,
} from './formatMarkdown';

test('parseInlineSegments splits bold, italic, links, and inline code cleanly', () => {
  const segs = parseInlineSegments(
    'Use **Solar PV**, *clean energy*, [Docs](https://example.com/docs) and `npm run build` now.',
  );
  assert.deepEqual(segs, [
    { type: 'text', value: 'Use ' },
    { type: 'bold', value: 'Solar PV' },
    { type: 'text', value: ', ' },
    { type: 'italic', value: 'clean energy' },
    { type: 'text', value: ', ' },
    { type: 'link', label: 'Docs', href: 'https://example.com/docs' },
    { type: 'text', value: ' and ' },
    { type: 'code', value: 'npm run build' },
    { type: 'text', value: ' now.' },
  ]);
});

test('parseMarkdownBlocks parses headings, tables, blockquotes, lists, horizontal rules, and paragraphs', () => {
  const blocks = parseMarkdownBlocks(
    '### Summary\n\nIntro line.\n---\n> Key insight\n\n| Model | Speed |\n| --- | --- |\n| Alpha | Fast |\n\n* **Point A:** Alpha\n\n1. First',
  );
  assert.equal(blocks[0]?.type, 'heading');
  assert.equal(blocks[1]?.type, 'paragraph');
  assert.equal(blocks[2]?.type, 'hr');
  assert.equal(blocks[3]?.type, 'blockquote');
  assert.equal(blocks[4]?.type, 'table');
  assert.equal(blocks[5]?.type, 'ul');
  assert.equal(blocks[6]?.type, 'ol');
});

test('parseMarkdownBlocks preserves fenced HTML code blocks and detects previewable HTML', () => {
  const raw =
    'Here is your website:\n\n```html index.html\n<!DOCTYPE html>\n<html>\n  <body><h1>Hello</h1></body>\n</html>\n```\n\nDone!';
  const blocks = parseMarkdownBlocks(raw);
  assert.equal(blocks.length, 3);
  assert.equal(blocks[1]?.type, 'codeblock');
  if (blocks[1]?.type === 'codeblock') {
    assert.equal(blocks[1].language, 'html');
    assert.ok(blocks[1].code.includes('<h1>Hello</h1>'));
    assert.equal(isPreviewableHtmlCode(blocks[1].language, blocks[1].code), true);
  }
});

test('parseMarkdownBlocks captures unfenced HTML/SVG even with trailing text on closing line', () => {
  const raw =
    'Sure:\n<!DOCTYPE html>\n<html><body><p>Site</p></body></html> Done\n<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>\nLet me know!';
  const blocks = parseMarkdownBlocks(raw);
  assert.equal(blocks.length, 4);
  assert.equal(blocks[1]?.type, 'codeblock');
  assert.equal(blocks[2]?.type, 'codeblock');
  if (blocks[2]?.type === 'codeblock') {
    assert.equal(blocks[2].language, 'svg');
    assert.equal(isPreviewableHtmlCode(blocks[2].language, blocks[2].code), true);
  }
});

test('parseMarkdownBlocks parses images, videos, audio, and file attachments while blocking unsafe URIs', () => {
  assert.equal(isSafeImageSrc('javascript:alert(1)'), false);
  assert.equal(isSafeImageSrc('data:text/html,<script>1</script>'), false);
  assert.equal(isSafeImageSrc('https://cdn.example.com/pic.png'), true);
  assert.equal(isSafeMediaSrc('https://cdn.example.com/clip.mp4', 'video'), true);
  assert.equal(isSafeMediaSrc('javascript:alert(1)', 'video'), false);
  assert.equal(isSafeFileSrc('data:text/html,<script>1</script>'), false);
  assert.equal(isSafeFileSrc('https://cdn.example.com/report.pdf'), true);

  const raw = [
    '![Sunset](https://cdn.example.com/sunset.webp)',
    '::video[Demo Clip](https://cdn.example.com/demo.mp4)',
    '::audio[Voice Note](https://cdn.example.com/voice.mp3)',
    '::file[report.pdf](https://cdn.example.com/report.pdf)',
    '::file[bad.html](data:text/html,<script>1</script>)',
  ].join('\n\n');

  const blocks = parseMarkdownBlocks(raw);
  assert.equal(blocks[0]?.type, 'image');
  assert.equal(blocks[1]?.type, 'video');
  assert.equal(blocks[2]?.type, 'audio');
  assert.equal(blocks[3]?.type, 'file');
  assert.equal(blocks[4]?.type, 'paragraph');
});
