import fs from 'node:fs/promises';
import path from 'node:path';
import { run } from './cli.mjs';

const fallbackKickers = {
  '友商动态': '友商产品复盘',
  'AI 教育行业': '教育AI行业观察',
  '政策动态': '政策要点解读',
  '前沿论文': '前沿论文拆解',
  '教育新词热词': '教育AI新词',
  'AI 创意设计': 'AI设计灵感'
};

function specificKicker(analysis) {
  const value = String(analysis.knowledge_card.kicker ?? '').trim();
  if (!value || /(?:AI)?产品经理必看|行业必看|人人必看/u.test(value)) {
    return fallbackKickers[analysis.category] ?? '教育AI观察';
  }
  return value;
}

export async function renderKnowledgeCard(analysis, eventId, config) {
  const dir = path.join(config.projectRoot, '.data', 'cards');
  await fs.mkdir(dir, { recursive: true });
  const safeId = String(eventId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const output = path.join(dir, `${safeId}.png`);
  const payload = {
    category: analysis.category,
    kicker: specificKicker(analysis),
    hook: analysis.knowledge_card.hook,
    subhook: analysis.knowledge_card.subhook,
    tags: analysis.knowledge_card.tags
  };
  await run('python3', ['scripts/render_card.py', output], {
    input: JSON.stringify(payload), cwd: config.projectRoot
  });
  return output;
}
