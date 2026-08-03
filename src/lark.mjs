import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { runJson } from './cli.mjs';

const cliEnv = { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' };

async function lark(args, options = {}) {
  return runJson('lark-cli', args, { ...options, env: cliEnv });
}

export function parseFileAttachment(content) {
  const value = String(content ?? '');
  const fileKey = value.match(/\bkey=["'](file_[^"']+)["']/iu)?.[1]
    ?? value.match(/["']file_key["']\s*:\s*["'](file_[^"']+)["']/iu)?.[1]
    ?? '';
  const fileName = value.match(/\bname=["']([^"']+)["']/iu)?.[1]
    ?? value.match(/["']file_name["']\s*:\s*["']([^"']+)["']/iu)?.[1]
    ?? '';
  return fileKey ? { fileKey, fileName } : null;
}

export async function resolveMessageFile(messageId, eventContent) {
  const direct = parseFileAttachment(eventContent);
  if (direct) return direct;
  const data = await lark([
    'im', '+messages-mget', '--message-ids', messageId,
    '--no-reactions', '--as', 'bot', '--format', 'json'
  ]);
  const message = data.messages?.find((item) => item.message_id === messageId) ?? data.messages?.[0];
  const resolved = parseFileAttachment(message?.content);
  if (!resolved) throw new Error('未能从飞书消息中解析文件标识');
  return resolved;
}

export async function downloadMessageFile(messageId, fileKey, relativeOutput) {
  return lark([
    'im', '+messages-resources-download', '--message-id', messageId,
    '--file-key', fileKey, '--type', 'file', '--output', relativeOutput,
    '--as', 'bot', '--format', 'json'
  ]);
}

export async function getNode(nodeToken, identity = 'bot') {
  return lark(['wiki', '+node-get', '--node-token', nodeToken, '--as', identity, '--format', 'json']);
}

export async function listChildren(spaceId, parentNodeToken, identity = 'bot') {
  const data = await lark(['wiki', '+node-list', '--space-id', spaceId, '--parent-node-token', parentNodeToken, '--page-all', '--as', identity, '--format', 'json']);
  return data.nodes ?? [];
}

export async function createNode(parentNodeToken, title, identity = 'bot') {
  return lark(['wiki', '+node-create', '--parent-node-token', parentNodeToken, '--title', title, '--obj-type', 'docx', '--as', identity, '--format', 'json']);
}

export async function ensureChild(spaceId, parentNodeToken, title, identity = 'bot') {
  const children = await listChildren(spaceId, parentNodeToken, identity);
  const existing = children.find((node) => node.title === title);
  if (existing) return { ...existing, created: false };
  return { ...(await createNode(parentNodeToken, title, identity)), created: true };
}

export async function updateDocument(docToken, xml, identity = 'bot') {
  return lark(['docs', '+update', '--doc', docToken, '--command', 'append', '--content', '-', '--as', identity, '--format', 'json'], { input: xml });
}

export async function overwriteDocument(docToken, xml, identity = 'bot') {
  return lark(['docs', '+update', '--doc', docToken, '--command', 'overwrite', '--content', '-', '--as', identity, '--format', 'json'], { input: xml });
}

export async function insertImage(docToken, relativeFile, caption, identity = 'bot') {
  return lark([
    'docs', '+media-insert', '--doc', docToken, '--file', relativeFile,
    '--type', 'image', '--width', '720', '--align', 'center', '--caption', caption,
    '--as', identity, '--format', 'json'
  ]);
}

export async function fetchDocument(docToken, identity = 'bot') {
  return lark(['docs', '+fetch', '--doc', docToken, '--detail', 'full', '--as', identity, '--format', 'json']);
}

export async function moveBlocks(docToken, anchorBlockId, sourceBlockIds, identity = 'bot') {
  return lark([
    'docs', '+update', '--doc', docToken, '--command', 'block_move_after',
    '--block-id', anchorBlockId, '--src-block-ids', sourceBlockIds.join(','),
    '--as', identity, '--format', 'json'
  ]);
}

export async function deleteBlocks(docToken, blockIds, identity = 'bot') {
  return lark([
    'docs', '+update', '--doc', docToken, '--command', 'block_delete',
    '--block-id', blockIds.join(','), '--as', identity, '--format', 'json'
  ]);
}

export async function renameDriveFile(fileToken, type, newTitle, identity = 'bot') {
  return lark([
    'drive', 'files', 'patch', '--file-token', fileToken, '--type', type,
    '--data', JSON.stringify({ new_title: newTitle }), '--as', identity, '--format', 'json'
  ]);
}

export async function deleteWikiNode(nodeToken, spaceId, identity = 'bot') {
  return lark([
    'wiki', '+node-delete', '--node-token', nodeToken, '--space-id', spaceId,
    '--include-children=false', '--yes', '--as', identity, '--format', 'json'
  ]);
}

export async function reply(messageId, text) {
  const digest = createHash('sha256').update(text).digest('hex').slice(0, 10);
  const key = `daily-${messageId.replace(/^om_/, '').slice(0, 26)}-${digest}`;
  return lark(['im', '+messages-reply', '--message-id', messageId, '--markdown', text, '--as', 'bot', '--idempotency-key', key, '--format', 'json']);
}

export function consumeMessages({ onReady, onEvent, onError }) {
  const child = spawn('lark-cli', ['event', 'consume', 'im.message.receive_v1', '--as', 'bot'], {
    env: cliEnv, stdio: ['pipe', 'pipe', 'pipe']
  });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  let stdoutBuffer = '';
  let stderrBuffer = '';
  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk;
    const lines = stdoutBuffer.split('\n');
    stdoutBuffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try { onEvent(JSON.parse(line)); }
      catch (error) { onError(error); }
    }
  });
  child.stderr.on('data', (chunk) => {
    stderrBuffer += chunk;
    const lines = stderrBuffer.split('\n');
    stderrBuffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.includes('[event] ready event_key=im.message.receive_v1')) onReady();
      else if (line.trim()) console.error(line);
    }
  });
  child.on('error', onError);
  child.on('exit', (code, signal) => {
    if (code !== 0) onError(new Error(`飞书事件长连接退出：code=${code}, signal=${signal ?? ''}`));
  });
  const stop = () => child.kill('SIGTERM');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return child;
}
