import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundledCodex = '/Applications/ChatGPT.app/Contents/Resources/codex';

try { loadEnvFile(path.join(projectRoot, '.env')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }

function int(name, fallback) {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) ? value : fallback;
}

function csv(name) {
  return new Set((process.env[name] ?? '').split(',').map((x) => x.trim()).filter(Boolean));
}

export const config = {
  projectRoot,
  wikiUrl: process.env.DAILY_WIKI_URL ?? '',
  contentIdentity: (process.env.LARK_CONTENT_IDENTITY ?? 'user').toLowerCase(),
  aiBackend: (process.env.AI_BACKEND ?? 'codex').toLowerCase(),
  codexBin: process.env.CODEX_BIN ?? (existsSync(bundledCodex) ? bundledCodex : 'codex'),
  codexModel: process.env.CODEX_MODEL ?? '',
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  openaiModel: process.env.OPENAI_MODEL ?? '',
  fetchTimeoutMs: int('FETCH_TIMEOUT_MS', 20_000),
  maxSourceChars: int('MAX_SOURCE_CHARS', 40_000),
  maxResearchSources: int('MAX_RESEARCH_SOURCES', 10),
  maxPdfBytes: int('MAX_PDF_BYTES', 25 * 1024 * 1024),
  pdfPython: process.env.PDF_PYTHON ?? 'python3',
  maxUrlsPerMessage: int('MAX_URLS_PER_MESSAGE', 8),
  followupTtlMinutes: int('FOLLOWUP_TTL_MINUTES', 24 * 60),
  followupSourceChars: int('FOLLOWUP_SOURCE_CHARS', 5_000),
  allowedSenders: csv('ALLOWED_SENDER_IDS'),
  stateFile: path.join(projectRoot, '.data', 'state.json'),
  schemaFile: path.join(projectRoot, 'schemas', 'analysis.schema.json')
};

export function wikiToken(url = config.wikiUrl) {
  const match = String(url).match(/\/wiki\/([A-Za-z0-9_-]+)/);
  if (!match) throw new Error('DAILY_WIKI_URL 必须是包含 /wiki/<token> 的飞书 Wiki 链接');
  return match[1];
}

export function wikiOrigin(url = config.wikiUrl) {
  return new URL(url).origin;
}
