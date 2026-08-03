import fs from 'node:fs/promises';
import path from 'node:path';
import { analyze } from '../src/analyzer.mjs';
import { renderKnowledgeCard } from '../src/card.mjs';
import { config, wikiToken } from '../src/config.mjs';
import { toBodyXml, toCoreXml } from '../src/document.mjs';
import { fetchSource } from '../src/links.mjs';
import { getNode, insertImage, overwriteDocument, updateDocument } from '../src/lark.mjs';

const [targetUrl, sourceUrl, senderId, receivedAt, analysisFile] = process.argv.slice(2);
if (!targetUrl || !sourceUrl || !senderId || !receivedAt) {
  throw new Error('用法：node scripts/rebuild-document.mjs <wiki-url> <source-url> <sender-open-id> <received-at>');
}

try {
  let analysis;
  if (analysisFile) {
    console.log('正在读取已审核的新版分析…');
    analysis = JSON.parse(await fs.readFile(path.resolve(config.projectRoot, analysisFile), 'utf8'));
  } else {
    console.log('正在读取原始来源…');
    const source = await fetchSource(sourceUrl, {
      timeoutMs: config.fetchTimeoutMs,
      maxChars: config.maxSourceChars
    });
    console.log('正在使用新版结构重新分析…');
    analysis = await analyze(
      [source],
      '请按新版结构重做现有资讯。严格压缩重复内容，突出可核验事实、产品机制、决策判断和待验证问题。',
      config
    );
  }

  const node = await getNode(wikiToken(targetUrl), 'user');
  const title = node.title;
  const context = { title, senderId, receivedAt };
  const cardPath = await renderKnowledgeCard(analysis, `rebuild-${wikiToken(targetUrl)}`, config);

  console.log('正在原位替换飞书文档…');
  await overwriteDocument(node.obj_token, toCoreXml(analysis, context), 'user');
  try {
    const relativeCardPath = path.relative(config.projectRoot, cardPath);
    await insertImage(node.obj_token, relativeCardPath, '知识卡片', 'user');
  } finally {
    await fs.rm(cardPath, { force: true });
  }
  await updateDocument(node.obj_token, toBodyXml(analysis, context), 'user');
  console.log(JSON.stringify({ ok: true, title, category: analysis.category, core_summary: analysis.core_summary }));
} catch (error) {
  console.log(`REBUILD_ERROR: ${error?.stack || error}`);
  process.exitCode = 1;
}
