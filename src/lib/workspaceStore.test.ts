import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendTurnToChat,
  buildEffectivePrompt,
  createChatThread,
  createProject,
  deleteChatThread,
  deleteProjectAndUnassignChats,
  deriveChatTitle,
  exportChatAsMarkdown,
  groupChatsByTime,
  migrateLegacyHistoryToChats,
  moveChatToProject,
  renameChatThread,
  togglePinChatThread,
  updateProject,
} from './workspaceStore';
import type { PromptRun } from './channels';

function makeRun(id: string, prompt: string, createdAt: number): PromptRun {
  return {
    id,
    prompt,
    createdAt,
    results: [
      {
        channelId: 'ch_chatgpt',
        channelName: 'ChatGPT',
        url: 'https://chatgpt.com/',
        provider: 'chatgpt',
        mode: 'browser-bridge',
        status: 'success',
        stage: 'confirmed',
        answer: `Reply to ${prompt}`,
        latencyMs: 1200,
      },
    ],
  };
}

test('deriveChatTitle trims whitespace and truncates cleanly on word boundary', () => {
  assert.equal(deriveChatTitle('   '), 'New Chat');
  assert.equal(deriveChatTitle('Short question here'), 'Short question here');
  const longTitle = deriveChatTitle(
    'Please compare Python FastAPI and Node Express for high throughput APIs in detail',
  );
  assert.ok(longTitle.length <= 49);
  assert.ok(longTitle.endsWith('...'));
});

test('buildEffectivePrompt prepends project instructions when enabled', () => {
  const proj = createProject({
    name: 'Trading Bot',
    instructions: 'Reply in concise Pine Script v6 code.',
    now: 1000,
  });
  const withInstr = buildEffectivePrompt('Build RSI divergence alert', proj, true);
  assert.match(withInstr, /\[Project: Trading Bot\]/);
  assert.match(withInstr, /Reply in concise Pine Script v6 code\./);
  assert.match(withInstr, /Build RSI divergence alert/);

  const withoutInstr = buildEffectivePrompt('Build RSI divergence alert', proj, false);
  assert.equal(withoutInstr, 'Build RSI divergence alert');
});

test('groupChatsByTime separates pinned, today, yesterday, last 7 days, and older', () => {
  const now = new Date(2026, 5, 15, 14, 0, 0).getTime(); // June 15, 2026 14:00 local
  const todayTs = new Date(2026, 5, 15, 9, 30, 0).getTime();
  const yesterdayTs = new Date(2026, 5, 14, 18, 0, 0).getTime();
  const weekTs = new Date(2026, 5, 10, 12, 0, 0).getTime();
  const olderTs = new Date(2026, 4, 20, 12, 0, 0).getTime();

  let chats = [
    createChatThread(makeRun('r1', 'Today chat', todayTs), { chatId: 'c_today' }),
    createChatThread(makeRun('r2', 'Yesterday chat', yesterdayTs), { chatId: 'c_yesterday' }),
    createChatThread(makeRun('r3', 'Last week chat', weekTs), { chatId: 'c_week' }),
    createChatThread(makeRun('r4', 'Older archive', olderTs), { chatId: 'c_older' }),
  ];

  chats = togglePinChatThread(chats, 'c_older');
  const grouped = groupChatsByTime(chats, now);

  assert.deepEqual(grouped.pinned.map((c) => c.id), ['c_older']);
  assert.deepEqual(grouped.today.map((c) => c.id), ['c_today']);
  assert.deepEqual(grouped.yesterday.map((c) => c.id), ['c_yesterday']);
  assert.deepEqual(grouped.last7Days.map((c) => c.id), ['c_week']);
  assert.deepEqual(grouped.older, []);

  const searchFiltered = groupChatsByTime(chats, now, { query: 'yesterday' });
  assert.deepEqual(searchFiltered.yesterday.map((c) => c.id), ['c_yesterday']);
  assert.equal(searchFiltered.today.length, 0);
});

test('chat CRUD operations: rename, move to project, append turn, delete', () => {
  const proj = createProject({ name: 'Design System', color: 'emerald', now: 1000 });
  let chats = [createChatThread(makeRun('r1', 'First prompt', 1000), { chatId: 'c1' })];

  chats = renameChatThread(chats, 'c1', 'Kaal Navigation Overhaul');
  assert.equal(chats[0].title, 'Kaal Navigation Overhaul');

  chats = moveChatToProject(chats, 'c1', proj.id);
  assert.equal(chats[0].projectId, proj.id);

  chats = appendTurnToChat(chats, 'c1', makeRun('r2', 'Follow-up prompt', 2000));
  assert.equal(chats[0].turns.length, 2);
  assert.equal(chats[0].updatedAt, 2000);

  const md = exportChatAsMarkdown(chats[0], proj);
  assert.match(md, /# Kaal Navigation Overhaul/);
  assert.match(md, /Project: Design System/);
  assert.match(md, /Turn 2/);
  assert.match(md, /Reply to Follow-up prompt/);

  const afterProjDelete = deleteProjectAndUnassignChats([proj], chats, proj.id);
  assert.equal(afterProjDelete.projects.length, 0);
  assert.equal(afterProjDelete.chats[0].projectId, null);

  chats = deleteChatThread(afterProjDelete.chats, 'c1');
  assert.equal(chats.length, 0);
});

test('project update and legacy PromptRun migration preserve data safely', () => {
  const legacyRuns = [
    makeRun('old_1', 'Old prompt one', 5000),
    makeRun('old_2', 'Old prompt two', 9000),
  ];
  const migrated = migrateLegacyHistoryToChats(legacyRuns);
  assert.equal(migrated.length, 2);
  assert.equal(migrated[0].title, 'Old prompt two');
  assert.equal(migrated[1].turns[0].id, 'old_1');

  const p = createProject({ name: 'Alpha', now: 100 });
  const updated = updateProject([p], p.id, {
    name: 'Alpha Updated',
    instructions: 'Be brief.',
    color: 'amber',
  }, 200);
  assert.equal(updated[0].name, 'Alpha Updated');
  assert.equal(updated[0].instructions, 'Be brief.');
  assert.equal(updated[0].color, 'amber');
});
