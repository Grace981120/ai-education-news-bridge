import { config } from './config.mjs';
import { ensureChild, getNode, overwriteDocument } from './lark.mjs';
import { categories, guideXml } from './taxonomy.mjs';

const identity = config.contentIdentity;
const root = await getNode(config.wikiUrl, identity);
const guide = await ensureChild(root.space_id, root.node_token, '00 使用说明与索引', identity);
await overwriteDocument(guide.obj_token, guideXml, identity);

for (const title of Object.values(categories)) {
  const node = await ensureChild(root.space_id, root.node_token, title, identity);
  console.log(`${node.created ? '已创建' : '已存在'}：${title}`);
}

console.log(`目录初始化完成：${config.wikiUrl}`);
