import dns from 'node:dns/promises';
import net from 'node:net';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './cli.mjs';

const URL_RE = /https?:\/\/[^\s<>\]）】}"']+/giu;

export function extractUrls(text, max = 8) {
  const matches = String(text ?? '').match(URL_RE) ?? [];
  const normalized = [];
  for (const raw of matches) {
    const value = raw.replace(/[，。！？；：,.!?;:)]+$/u, '');
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) continue;
      url.hash = '';
      const href = url.toString();
      if (!normalized.includes(href)) normalized.push(href);
    } catch {}
    if (normalized.length >= max) break;
  }
  return normalized;
}

export function extractDoi(value) {
  let decoded = String(value ?? '');
  try { decoded = decodeURIComponent(decoded); } catch {}
  const match = decoded.match(/10\.\d{4,9}\/[-._;()/:a-z0-9]+/iu);
  return match?.[0]?.replace(/[.,;:)]+$/u, '') ?? '';
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function canonicalUrl(raw) {
  const url = new URL(raw);
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_.+|fbclid|gclid|spm|from|source)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.toString();
}

export function fingerprintUrls(urls) {
  return hash([...urls].map(canonicalUrl).sort().join('\n'));
}

export function fingerprintSources(sources) {
  const parts = sources.map((source) => hash(String(source.text ?? '')
    .normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim())).sort();
  return hash(parts.join('\n'));
}

export function normalizeEventText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/^\[[^\]]+\]\s*\d{4}-\d{2}-\d{2}\s*[｜|]\s*/u, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}

export function fingerprintCanonicalEvent(event) {
  const key = normalizeEventText(event?.event_key || [
    event?.issuer, event?.document_number || event?.title, event?.published_at
  ].filter(Boolean).join('|'));
  if (!key) throw new Error('canonical_event 缺少可用于去重的事件标识');
  return hash(key);
}

function decodeEntities(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16)));
}

function htmlTitle(html) {
  const og = String(html).match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["'][^>]*>/iu)
    ?? String(html).match(/<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["'][^>]*>/iu);
  const title = og?.[1] ?? String(html).match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu)?.[1] ?? '';
  return decodeEntities(title.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim());
}

export function htmlToText(html) {
  return decodeEntities(String(html))
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|svg|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

export function isPrivateAddress(address) {
  if (!address) return true;
  const value = address.toLowerCase().split('%')[0];
  if (net.isIPv4(value)) {
    const [a, b] = value.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || a >= 224;
  }
  if (net.isIPv6(value)) {
    return value === '::' || value === '::1' || value.startsWith('fc') ||
      value.startsWith('fd') || /^fe[89ab]/.test(value) || value.startsWith('ff') ||
      value.startsWith('::ffff:127.') || value.startsWith('::ffff:10.') ||
      value.startsWith('::ffff:192.168.') || /^::ffff:172\.(1[6-9]|2\d|3[01])\./.test(value);
  }
  return true;
}

async function assertPublicUrl(rawUrl) {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('只允许 HTTP(S) 链接');
  const hostname = url.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error('拒绝访问本机或内网地址');
  }
  const literalType = net.isIP(hostname);
  const addresses = literalType ? [{ address: hostname }] : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error('拒绝访问本机、内网或保留地址');
  }
  return url;
}

export async function fetchSource(url, options) {
  const {
    timeoutMs, maxChars, maxPdfBytes = 25 * 1024 * 1024, pdfPython = 'python3'
  } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let current = String(url);
    let response;
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      await assertPublicUrl(current);
      response = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'Mozilla/5.0 (compatible; DailyNewsBridge/0.1; +AI education research)',
          accept: 'text/html,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.5'
        }
      });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers.get('location');
      if (!location) throw new Error('重定向响应缺少 Location');
      current = new URL(location, current).toString();
      response = undefined;
    }
    if (!response) throw new Error('重定向次数超过 5 次');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const type = response.headers.get('content-type') ?? '';
    const isPdf = /application\/pdf/iu.test(type) || /\.pdf(?:$|\?)/iu.test(response.url);
    if (isPdf) {
      const declared = Number.parseInt(response.headers.get('content-length') ?? '0', 10);
      if (declared && declared > maxPdfBytes) throw new Error(`PDF 超过大小限制：${declared} bytes`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > maxPdfBytes) throw new Error(`PDF 超过大小限制：${bytes.length} bytes`);
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'daily-pdf-'));
      const pdfPath = path.join(tmpDir, 'paper.pdf');
      try {
        await fs.writeFile(pdfPath, bytes);
        const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
        const { stdout } = await run(pdfPython, ['scripts/extract_pdf.py', pdfPath, String(maxChars)], { cwd: projectRoot });
        const extracted = JSON.parse(stdout);
        if (!extracted.text) throw new Error('PDF 没有可提取的正文');
        return {
          url: response.url,
          title: extracted.title || decodeURIComponent(new URL(response.url).pathname.split('/').pop() || '论文 PDF'),
          contentType: type || 'application/pdf',
          text: extracted.text,
          truncated: Boolean(extracted.truncated)
        };
      } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    }
    if (!/(text|html|xml|json)/i.test(type)) throw new Error(`暂不支持的内容类型：${type || 'unknown'}`);
    const body = await response.text();
    const isMarkup = /html|xml/i.test(type);
    const text = isMarkup ? htmlToText(body) : body.trim();
    if (!text) throw new Error('页面没有可提取的正文');
    return {
      url: response.url,
      title: isMarkup ? htmlTitle(body) : '',
      contentType: type,
      text: text.slice(0, maxChars),
      truncated: text.length > maxChars
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function extractPdfFile(filePath, options, { messageId = '', fileName = '' } = {}) {
  const {
    maxChars, maxPdfBytes = 25 * 1024 * 1024, pdfPython = 'python3'
  } = options;
  const stat = await fs.stat(filePath);
  if (stat.size > maxPdfBytes) throw new Error(`PDF 超过大小限制：${stat.size} bytes`);
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { stdout } = await run(pdfPython, ['scripts/extract_pdf.py', filePath, String(maxChars)], { cwd: projectRoot });
  const extracted = JSON.parse(stdout);
  if (!extracted.text) throw new Error('PDF 没有可提取的正文');
  const doi = extractDoi(extracted.text);
  return {
    url: doi ? `https://doi.org/${doi}` : `lark://message/${messageId || 'attachment'}`,
    title: extracted.title || fileName || '飞书 PDF 附件',
    contentType: 'application/pdf',
    text: extracted.text,
    truncated: Boolean(extracted.truncated),
    fallback: 'lark_attachment'
  };
}

function crossrefDate(message) {
  const parts = message?.published?.['date-parts']?.[0]
    ?? message?.['published-online']?.['date-parts']?.[0]
    ?? message?.issued?.['date-parts']?.[0]
    ?? [];
  return parts.filter((part) => part !== undefined).map((part, index) =>
    index ? String(part).padStart(2, '0') : String(part)
  ).join('-');
}

export function crossrefToSource(payload, doi, maxChars = 40_000) {
  const message = payload?.message;
  if (!message || typeof message !== 'object') throw new Error('Crossref 未返回论文元数据');
  const title = Array.isArray(message.title) ? message.title[0] : message.title;
  if (!title) throw new Error('Crossref 元数据缺少论文标题');
  const authors = (message.author ?? []).map((author) =>
    [author.given, author.family].filter(Boolean).join(' ')
  ).filter(Boolean);
  const journal = Array.isArray(message['container-title']) ? message['container-title'][0] : message['container-title'];
  const abstract = message.abstract ? htmlToText(message.abstract) : '';
  const lines = [
    'DOI metadata fallback (Crossref; publisher page did not allow automated access).',
    `Title: ${title}`,
    `DOI: ${doi}`,
    authors.length ? `Authors: ${authors.join(', ')}` : '',
    journal ? `Journal: ${journal}` : '',
    message.publisher ? `Publisher: ${message.publisher}` : '',
    crossrefDate(message) ? `Published: ${crossrefDate(message)}` : '',
    message.type ? `Type: ${message.type}` : '',
    message.volume ? `Volume: ${message.volume}` : '',
    message.issue ? `Issue: ${message.issue}` : '',
    message.page ? `Pages/article number: ${message.page}` : '',
    abstract ? `Abstract: ${abstract}` : 'Abstract: not available in Crossref metadata.',
    'Important: this is bibliographic metadata, not the article full text. Do not infer methods, findings, or conclusions that are not stated above.'
  ].filter(Boolean).join('\n');
  return {
    url: message.URL || `https://doi.org/${doi}`,
    title: String(title),
    contentType: 'application/vnd.crossref-api-message+json',
    text: lines.slice(0, maxChars),
    truncated: lines.length > maxChars,
    fallback: 'crossref_metadata'
  };
}

export async function fetchSourceWithFallback(url, options) {
  try {
    return await fetchSource(url, options);
  } catch (primaryError) {
    const doi = extractDoi(url);
    if (!doi) throw primaryError;
    try {
      const endpoint = `https://api.crossref.org/works/${encodeURIComponent(doi)}`;
      const metadata = await fetchSource(endpoint, options);
      return crossrefToSource(JSON.parse(metadata.text), doi, options.maxChars);
    } catch (fallbackError) {
      throw new Error(`${primaryError.message}；DOI 元数据回退失败：${fallbackError.message}`);
    }
  }
}
