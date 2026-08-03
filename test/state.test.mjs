import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { State } from '../src/state.mjs';

test('重复指纹和确认状态可持久化并清除', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'daily-state-'));
  const file = path.join(dir, 'state.json');
  try {
    const state = new State(file);
    await state.load();
    await state.recordCompleted('event-1', {
      documentUrl: 'https://example.com/doc',
      documentTitle: '[政策动态] 2026-07-18｜教育发展“十五五”规划解读',
      canonicalEvent: { title: '教育发展“十五五”规划', document_number: '' },
      urls: ['https://example.com/a']
    }, { urlFingerprint: 'url-fp', contentFingerprint: 'content-fp', eventFingerprint: 'event-fp' });
    assert.equal(state.findFingerprint('url', 'url-fp').documentTitle, '[政策动态] 2026-07-18｜教育发展“十五五”规划解读');
    assert.equal(state.findFingerprint('event', 'event-fp').documentUrl, 'https://example.com/doc');
    assert.equal(
      state.findSimilarCompletedEvent({ title: '教育发展十五五规划', document_number: '' }).documentUrl,
      'https://example.com/doc'
    );

    await state.requestConfirmation('event-2', { messageId: 'm2' }, 'chat:user', {
      event: { event_id: 'event-2' }, duplicate: { documentUrl: 'https://example.com/doc' }
    });
    assert.equal(state.getPending('chat:user').event.event_id, 'event-2');
    await state.clearPending('chat:user');
    assert.equal(state.getPending('chat:user'), null);

    await state.set('event-3', { status: 'failed', error: 'temporary failure' });
    assert.equal(state.getEvent('event-3').status, 'failed');
    assert.equal(state.getEvent('missing-event'), null);

    await state.setConversation('chat:user', { documentTitle: '最近资讯', analysis: {}, sources: [] });
    assert.equal(state.getConversation('chat:user', 60_000).documentTitle, '最近资讯');
    await state.appendConversationTurn('chat:user', '有什么影响？', '影响学习任务设计。');
    assert.equal(state.getConversation('chat:user', 60_000).history.length, 1);

    const reloaded = new State(file);
    await reloaded.load();
    assert.equal(reloaded.findFingerprint('content', 'content-fp').documentUrl, 'https://example.com/doc');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
