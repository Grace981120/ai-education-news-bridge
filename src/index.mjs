import { config, wikiOrigin } from './config.mjs';
import { extractPdfFile, extractUrls, fetchSourceWithFallback, fingerprintCanonicalEvent, fingerprintSources, fingerprintUrls } from './links.mjs';
import { analyze, answerFollowUp } from './analyzer.mjs';
import path from 'node:path';
import fs from 'node:fs/promises';
import { makeTitle, toBodyXml, toCoreXml } from './document.mjs';
import { consumeMessages, downloadMessageFile, ensureChild, getNode, insertImage, overwriteDocument, reply, resolveMessageFile, updateDocument } from './lark.mjs';
import { State } from './state.mjs';
import { categories } from './taxonomy.mjs';
import { renderKnowledgeCard } from './card.mjs';
import { researchSources } from './research.mjs';
import { compactFollowUpSources, completionMarkdown } from './followup.mjs';

const state = new State(config.stateFile);
await state.load();
let queue = Promise.resolve();

function shanghaiParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(date).reduce((acc, item) => ({ ...acc, [item.type]: item.value }), {});
  return {
    display: `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}`
  };
}

async function archive(event, analysis, eventId, { forceNew = false } = {}) {
  const identity = config.contentIdentity;
  const root = await getNode(config.wikiUrl, identity);
  const now = shanghaiParts();
  const category = await ensureChild(root.space_id, root.node_token, categories[analysis.category], identity);
  const title = `${makeTitle(analysis)}${forceNew ? `（再次沉淀 ${now.time}）` : ''}`;
  const doc = await ensureChild(root.space_id, category.node_token, title, identity);
  const context = { title, senderId: event.sender_id, receivedAt: now.display };
  await updateDocument(doc.obj_token, toCoreXml(analysis, context), identity);
  const cardPath = await renderKnowledgeCard(analysis, eventId, config);
  try {
    const relativeCardPath = path.relative(config.projectRoot, cardPath);
    await insertImage(doc.obj_token, relativeCardPath, '知识卡片', identity);
  } finally {
    await fs.rm(cardPath, { force: true });
  }
  await updateDocument(doc.obj_token, toBodyXml(analysis, context), identity);
  return { title, nodeToken: doc.node_token, url: `${wikiOrigin()}/wiki/${doc.node_token}` };
}

async function mergeArchive(event, analysis, eventId, duplicate) {
  if (!duplicate.documentUrl) throw new Error('检测到同一事件，但历史记录缺少文档链接');
  const identity = config.contentIdentity;
  const node = await getNode(duplicate.documentUrl, identity);
  const now = shanghaiParts();
  const title = duplicate.documentTitle || makeTitle(analysis);
  const context = { title, senderId: event.sender_id, receivedAt: now.display };
  const cardPath = await renderKnowledgeCard(analysis, `merge-${eventId}`, config);
  try {
    await overwriteDocument(node.obj_token, toCoreXml(analysis, context), identity);
    const relativeCardPath = path.relative(config.projectRoot, cardPath);
    await insertImage(node.obj_token, relativeCardPath, '知识卡片', identity);
    await updateDocument(node.obj_token, toBodyXml(analysis, context), identity);
  } finally {
    await fs.rm(cardPath, { force: true });
  }
  return { title, nodeToken: node.node_token, url: duplicate.documentUrl, merged: true };
}

function confirmationKey(event) {
  return `${event.chat_id}:${event.sender_id}`;
}

async function handleFollowUp(event, id) {
  const key = confirmationKey(event);
  const context = state.getConversation(key, config.followupTtlMinutes * 60_000);
  if (!context) {
    await reply(event.message_id, '请先发送一个资讯链接或 PDF。处理完成后，你可以直接用中文继续追问。');
    return true;
  }
  const question = String(event.content ?? '').trim();
  await state.set(id, { status: 'processing', messageId: event.message_id, followUp: true });
  try {
    await reply(event.message_id, `正在结合最近一篇资讯「${context.documentTitle}」回答。`);
    const answer = await answerFollowUp(context, question, config);
    await reply(event.message_id, `${answer}\n\n[查看原资讯文档](${context.documentUrl})`);
    await state.appendConversationTurn(key, question, answer);
    await state.set(id, {
      status: 'completed', messageId: event.message_id, followUp: true,
      documentUrl: context.documentUrl, documentTitle: context.documentTitle
    });
  } catch (error) {
    console.error(error);
    try { await reply(event.message_id, `追问处理失败：${error.message}`); } catch (replyError) { console.error(replyError); }
    await state.set(id, { status: 'failed', messageId: event.message_id, followUp: true, error: error.message });
  }
  return true;
}

function duplicateMarkdown(duplicate, reason) {
  const link = duplicate.documentUrl
    ? `[${duplicate.documentTitle || '查看已有文档'}](${duplicate.documentUrl})`
    : '已有沉淀记录';
  return `检测到${reason}已经沉淀过：${link}\n\n是否仍要新建？请在 15 分钟内回复“仍要新建”；回复“取消”则不创建。`;
}

async function askDuplicate(event, id, urls, duplicate, reason) {
  await state.requestConfirmation(id, {
    messageId: event.message_id, urls, duplicateReason: reason
  }, confirmationKey(event), {
    event: {
      event_id: id, message_id: event.message_id, message_type: event.message_type,
      content: event.content, sender_id: event.sender_id, chat_id: event.chat_id,
      chat_type: event.chat_type
    },
    duplicate
  });
  await reply(event.message_id, duplicateMarkdown(duplicate, reason));
}

async function handleConfirmation(event) {
  const key = confirmationKey(event);
  const pending = state.getPending(key);
  if (!pending) return false;
  const ageMs = Date.now() - new Date(pending.createdAt).getTime();
  if (ageMs > 15 * 60_000) {
    await state.clearPending(key);
    return false;
  }
  const answer = String(event.content ?? '').trim().replace(/[。！!]+$/u, '');
  const confirm = /^(仍要新建|确认新建|继续新建)$/u.test(answer);
  const cancel = /^(取消|不新建|不用了)$/u.test(answer);
  if (!confirm && !cancel) return false;
  const confirmationId = event.event_id || event.message_id;
  await state.clearPending(key);
  await state.set(confirmationId, { status: 'completed', messageId: event.message_id, command: answer });
  if (cancel) {
    await reply(event.message_id, '已取消，不会创建重复文档。');
    return true;
  }
  await reply(event.message_id, '已确认，继续新建一篇独立文档。');
  await processEvent(pending.event, { force: true });
  return true;
}

async function processEvent(event, { force = false } = {}) {
  const id = event.message_id || event.event_id;
  const previous = id ? state.getEvent(id) : null;
  if (!id || (!force && previous && previous.status !== 'failed')) return;
  if (config.allowedSenders.size && !config.allowedSenders.has(event.sender_id)) return;
  const isLinkMessage = ['text', 'post'].includes(event.message_type);
  const isFileMessage = event.message_type === 'file';
  if (!isLinkMessage && !isFileMessage) return;
  if (!force && await handleConfirmation(event)) return;
  const urls = isLinkMessage ? extractUrls(event.content, config.maxUrlsPerMessage) : [];
  if (isLinkMessage && !urls.length) {
    if (/(?:file:\/\/|\/(?:Users|home)\/|[A-Za-z]:\\)/u.test(String(event.content ?? ''))) {
      await reply(event.message_id, '本机路径无法通过飞书访问。请把 PDF 作为“文件附件”上传给我，不要发送 file:// 或本地磁盘路径。');
    } else {
      await handleFollowUp(event, id);
    }
    return;
  }

  const urlFingerprint = urls.length ? fingerprintUrls(urls) : '';
  if (!force && urlFingerprint) {
    const duplicateUrl = state.findFingerprint('url', urlFingerprint) || state.findCompletedByUrls(urls);
    if (duplicateUrl) {
      await askDuplicate(event, id, urls, duplicateUrl, '相同链接');
      return;
    }
  }

  await state.set(id, { status: 'processing', messageId: event.message_id, urls, messageType: event.message_type });
  let attachmentPath = '';
  try {
    const fetchOptions = {
      timeoutMs: config.fetchTimeoutMs, maxChars: config.maxSourceChars,
      maxPdfBytes: config.maxPdfBytes, pdfPython: config.pdfPython
    };
    let settled;
    if (isFileMessage) {
      await reply(event.message_id, '收到文件。正在下载 PDF、提取正文并检索相关权威来源。');
      const attachment = await resolveMessageFile(event.message_id, event.content);
      if (attachment.fileName && !/\.pdf$/iu.test(attachment.fileName)) {
        throw new Error(`目前仅支持 PDF 文件附件：${attachment.fileName}`);
      }
      await fs.mkdir(path.join(config.projectRoot, '.data', 'inbox'), { recursive: true });
      const safeId = id.replace(/[^a-z0-9_-]/giu, '_');
      const relativePath = path.join('.data', 'inbox', `${safeId}.pdf`);
      attachmentPath = path.join(config.projectRoot, relativePath);
      await downloadMessageFile(event.message_id, attachment.fileKey, relativePath);
      settled = [{
        status: 'fulfilled',
        value: await extractPdfFile(attachmentPath, fetchOptions, {
          messageId: event.message_id, fileName: attachment.fileName
        })
      }];
    } else {
      await reply(event.message_id, `收到 ${urls.length} 个链接。正在提取正文、全网检索同一事件并核验权威来源。`);
      settled = await Promise.allSettled(urls.map((url) => fetchSourceWithFallback(url, fetchOptions)));
    }
    const sources = settled.filter((x) => x.status === 'fulfilled').map((x) => x.value);
    const failures = settled.map((x, i) => x.status === 'rejected' ? `${urls[i]}：${x.reason.message}` : '').filter(Boolean);
    if (!sources.length) throw new Error(`链接正文均提取失败：${failures.join('；')}`);
    const contentFingerprint = fingerprintSources(sources);
    if (!force) {
      const duplicateContent = state.findFingerprint('content', contentFingerprint);
      if (duplicateContent) {
        await askDuplicate(event, id, urls, duplicateContent, '相同正文内容');
        return;
      }
    }
    const research = await researchSources(sources, {
      timeoutMs: config.fetchTimeoutMs,
      maxChars: config.maxSourceChars,
      maxSources: config.maxResearchSources,
      maxPdfBytes: config.maxPdfBytes,
      pdfPython: config.pdfPython
    });
    const analysis = await analyze(research.sources, event.content, config);
    const eventFingerprint = fingerprintCanonicalEvent(analysis.canonical_event);
    const duplicateEvent = !force && (
      state.findFingerprint('event', eventFingerprint) || state.findSimilarCompletedEvent(analysis.canonical_event)
    );
    const doc = duplicateEvent
      ? await mergeArchive(event, analysis, id, duplicateEvent)
      : await archive(event, analysis, id, { forceNew: force });
    const warnings = [];
    const metadataFallbacks = sources.filter((source) => source.fallback === 'crossref_metadata');
    if (metadataFallbacks.length) {
      warnings.push(`出版商页面拒绝自动访问，已使用 DOI/Crossref 元数据并继续检索开放来源：${metadataFallbacks.map((source) => source.title).join('；')}`);
    }
    if (failures.length) warnings.push(`未能读取：${failures.join('；')}`);
    if (!research.additionalSourceCount) {
      warnings.push(research.searchFailures === research.queriesRun
        ? '公开网络检索失败，本次仅基于投递链接分析；建议稍后重试。'
        : '已完成公开网络检索，但没有提取到额外可用来源。');
    }
    const completion = doc.merged ? '识别为同一事件，已合并并更新' : '已完成';
    await state.recordCompleted(id, {
      messageId: event.message_id, urls, documentUrl: doc.url, documentTitle: doc.title,
      canonicalEvent: analysis.canonical_event, sourceUrls: analysis.sources.map((source) => source.url), failures
    }, { urlFingerprint, contentFingerprint, eventFingerprint });
    await state.setConversation(confirmationKey(event), {
      documentUrl: doc.url,
      documentTitle: doc.title,
      analysis,
      sources: compactFollowUpSources(research.sources, 6, config.followupSourceChars)
    });
    await reply(event.message_id, completionMarkdown(analysis, doc, { completion, warnings }));
  } catch (error) {
    console.error(error);
    try { await reply(event.message_id, `处理失败：${error.message}\n\n请检查链接访问、机器人权限与 bridge 配置后重试。`); } catch (replyError) { console.error(replyError); }
    await state.set(id, { status: 'failed', messageId: event.message_id, error: error.message });
  } finally {
    if (attachmentPath) await fs.rm(attachmentPath, { force: true });
  }
}

consumeMessages({
  onReady: () => console.log(`AI Education News Bridge 已连接。归档根目录：${config.wikiUrl}`),
  onEvent: (event) => { queue = queue.then(() => processEvent(event)).catch(console.error); },
  onError: (error) => console.error(error)
});
