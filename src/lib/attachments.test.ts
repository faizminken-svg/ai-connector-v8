import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ATTACHMENTS_PER_PROMPT,
  classifyAttachmentKind,
  compactChatsForStorage,
  formatFileSize,
  inferMimeTypeFromName,
  validateCandidateFile,
} from './attachments';
import type { ChatThread } from './workspaceStore';

test('classifyAttachmentKind and inferMimeTypeFromName handle images, videos, and files', () => {
  assert.equal(inferMimeTypeFromName('screenshot.png', ''), 'image/png');
  assert.equal(inferMimeTypeFromName('demo.mp4', ''), 'video/mp4');
  assert.equal(inferMimeTypeFromName('report.pdf', 'application/octet-stream'), 'application/pdf');

  assert.equal(classifyAttachmentKind('image/webp', 'photo.webp'), 'image');
  assert.equal(classifyAttachmentKind('', 'clip.MOV'), 'video');
  assert.equal(classifyAttachmentKind('application/pdf', 'spec.pdf'), 'file');
});

test('formatFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');
});

test('validateCandidateFile enforces count, empty files, and per-type size limits', () => {
  assert.equal(
    validateCandidateFile({ name: 'empty.txt', size: 0, mimeType: 'text/plain' }, 0, 0).ok,
    false,
  );

  const countFail = validateCandidateFile(
    { name: 'img.png', size: 1024, mimeType: 'image/png' },
    MAX_ATTACHMENTS_PER_PROMPT,
    0,
  );
  assert.equal(countFail.ok, false);

  const tooBigPdf = validateCandidateFile(
    { name: 'big.pdf', size: 10 * 1024 * 1024, mimeType: 'application/pdf' },
    0,
    0,
  );
  assert.equal(tooBigPdf.ok, false);

  const validImg = validateCandidateFile(
    { name: 'photo.png', size: 1024 * 1024, mimeType: 'image/png' },
    1,
    100_000,
  );
  assert.equal(validImg.ok, true);
  if (validImg.ok) {
    assert.equal(validImg.kind, 'image');
    assert.equal(validImg.mimeType, 'image/png');
  }
});

test('compactChatsForStorage strips oldest heavy attachment dataUrls when exceeding budget', () => {
  const bigData = 'data:image/png;base64,' + 'A'.repeat(2000);
  const chats: ChatThread[] = [
    {
      id: 'chat_new',
      title: 'Newer Chat',
      projectId: null,
      pinned: false,
      createdAt: 2000,
      updatedAt: 2000,
      turns: [
        {
          id: 'run_2',
          prompt: 'Look at this image',
          createdAt: 2000,
          attachments: [
            {
              id: 'att_2',
              name: 'new.png',
              mimeType: 'image/png',
              size: 1500,
              kind: 'image',
              dataUrl: bigData,
            },
          ],
          results: [],
        },
      ],
    },
    {
      id: 'chat_old',
      title: 'Older Chat',
      projectId: null,
      pinned: false,
      createdAt: 1000,
      updatedAt: 1000,
      turns: [
        {
          id: 'run_1',
          prompt: 'Old image',
          createdAt: 1000,
          attachments: [
            {
              id: 'att_1',
              name: 'old.png',
              mimeType: 'image/png',
              size: 1500,
              kind: 'image',
              dataUrl: bigData,
            },
          ],
          results: [],
        },
      ],
    },
  ];

  const compacted = compactChatsForStorage(chats, 3200);
  assert.equal(compacted[1].turns[0].attachments?.[0].dataUrl, '');
  assert.equal(compacted[1].turns[0].attachments?.[0].name, 'old.png');
  assert.equal(compacted[0].turns[0].attachments?.[0].dataUrl, bigData);
});
