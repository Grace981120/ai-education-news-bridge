import fs from 'node:fs/promises';
import path from 'node:path';
import { renderKnowledgeCard } from '../src/card.mjs';
import { config, wikiToken } from '../src/config.mjs';
import { deleteBlocks, fetchDocument, getNode, insertImage, moveBlocks } from '../src/lark.mjs';

const [targetUrl, analysisFile] = process.argv.slice(2);
if (!targetUrl || !analysisFile) {
  throw new Error('用法：node scripts/replace-document-card.mjs <wiki-url> <analysis-json>');
}

const token = wikiToken(targetUrl);
const analysis = JSON.parse(await fs.readFile(path.resolve(config.projectRoot, analysisFile), 'utf8'));
const node = await getNode(token, 'user');
const current = await fetchDocument(node.obj_token, 'user');
const xml = current.document?.content ?? current.content ?? '';
const match = xml.match(/<img\s+id="([^"]+)"[^>]*caption="知识卡片[^"]*"[^>]*\/>/u);
if (!match) throw new Error('未找到 caption 为“知识卡片”的现有图片块');
const oldBlockId = match[1];

const cardPath = await renderKnowledgeCard(analysis, `final-${token}`, config);
const relativeCardPath = path.relative(config.projectRoot, cardPath);
const inserted = await insertImage(node.obj_token, relativeCardPath, '知识卡片', 'user');
const newBlockId = inserted.block_id ?? inserted.document?.new_blocks?.[0]?.block_id;
if (!newBlockId) throw new Error('新图片已上传，但未取得 block_id，已停止移动和删除操作');

try {
  await moveBlocks(node.obj_token, oldBlockId, [newBlockId], 'user');
} catch (error) {
  try { await deleteBlocks(node.obj_token, [newBlockId], 'user'); } catch {}
  throw error;
}
await deleteBlocks(node.obj_token, [oldBlockId], 'user');
console.log(JSON.stringify({ ok: true, title: node.title, oldBlockId, newBlockId, cardPath }));
