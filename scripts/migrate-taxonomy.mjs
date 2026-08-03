import { config } from '../src/config.mjs';
import { deleteWikiNode, getNode, listChildren, overwriteDocument, renameDriveFile } from '../src/lark.mjs';
import { guideXml } from '../src/taxonomy.mjs';

const identity = config.contentIdentity;
const deleteObsolete = process.argv.includes('--delete-obsolete');
const root = await getNode(config.wikiUrl, identity);
const before = await listChildren(root.space_id, root.node_token, identity);
const byTitle = new Map(before.map((node) => [node.title, node]));

const renames = [
  ['04 赛事活动', '04 前沿论文'],
  ['05 跨界亮点', '05 教育新词热词'],
  ['06 教育新词热词', '06 AI 创意设计']
];

for (const [oldTitle, newTitle] of renames) {
  const node = byTitle.get(oldTitle);
  if (!node || byTitle.has(newTitle)) continue;
  await renameDriveFile(node.obj_token, node.obj_type, newTitle, identity);
  console.log(`已改名：${oldTitle} → ${newTitle}`);
}

const obsolete = byTitle.get('07 创意教育设计');
if (obsolete && deleteObsolete) {
  if (obsolete.has_child) throw new Error('07 创意教育设计仍有子节点，已停止删除，请先人工确认迁移范围');
  await deleteWikiNode(obsolete.node_token, root.space_id, identity);
  console.log('已删除空目录：07 创意教育设计');
} else if (obsolete) {
  console.log('待确认删除空目录：07 创意教育设计（使用 --delete-obsolete）');
}

const guide = byTitle.get('00 使用说明与索引');
if (guide) {
  await overwriteDocument(guide.obj_token, guideXml, identity);
  console.log('已更新：00 使用说明与索引');
}

const after = await listChildren(root.space_id, root.node_token, identity);
console.log(JSON.stringify({
  ok: true,
  root: config.wikiUrl,
  directories: after.map((node) => ({ title: node.title, has_child: node.has_child }))
}, null, 2));
