import { fetchSourceWithFallback } from './links.mjs';

const POLICY_HINT = /(政策|规划|意见|通知|办法|标准|条例|指南|指导|行动计划|教育部|国务院|部委|白皮书)/u;
const PAPER_HINT = /(论文|期刊|研究|doi|journal|article|study|research|theoretical|model)/iu;
const OFFICIAL_HOST = /(?:^|\.)(?:gov\.cn|moe\.gov\.cn|samr\.gov\.cn|npc\.gov\.cn|miit\.gov\.cn|most\.gov\.cn|ndrc\.gov\.cn|cac\.gov\.cn)$/iu;
const SEARCH_HOSTS = new Set(['search.brave.com', 'cdn.search.brave.com', 'imgs.search.brave.com', 'tiles.search.brave.com']);
const NON_RESULT_HOSTS = new Set(['www.w3.org', 'w3.org', 'schema.org']);

function decode(value) {
  return String(value)
    .replace(/&amp;/giu, '&')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/\\u002f/giu, '/')
    .replace(/\\u0026/giu, '&');
}

function canonical(raw) {
  try {
    const url = new URL(decode(raw));
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|spm|from|source)$/iu.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return '';
  }
}

export function parseSearchLinks(html) {
  const links = [];
  const seen = new Set();
  for (const match of String(html).matchAll(/https?:\/\/[^"'<>\s\\]+/giu)) {
    const value = canonical(match[0].replace(/[),.;]+$/u, ''));
    if (!value) continue;
    const host = new URL(value).hostname.toLowerCase();
    if (SEARCH_HOSTS.has(host) || host.endsWith('.brave.com') || NON_RESULT_HOSTS.has(host)) continue;
    if (!seen.has(value)) {
      seen.add(value);
      links.push(value);
    }
  }
  return links;
}

function querySeed(source) {
  const title = String(source.title ?? '')
    .replace(/\s+/gu, ' ')
    .replace(/\s+[-_|｜]\s+(?:中华人民共和国)?[^-|｜]{0,40}(?:官网|门户网站|官方网站).*$/u, '')
    .trim();
  if (title.length >= 6) return title.slice(0, 120);
  return String(source.text ?? '').replace(/\s+/gu, ' ').trim().slice(0, 90);
}

export function buildResearchQueries(initialSources) {
  const queries = [];
  for (const source of initialSources.slice(0, 3)) {
    const seed = querySeed(source);
    if (!seed) continue;
    queries.push(`"${seed}"`);
    if (POLICY_HINT.test(seed)) {
      queries.push(`site:moe.gov.cn ${seed}`);
      queries.push(`site:gov.cn ${seed}`);
    } else if (PAPER_HINT.test(seed)) {
      queries.push(`"${seed}" DOI`);
      queries.push(`"${seed}" journal`);
    }
  }
  return [...new Set(queries)].slice(0, 6);
}

async function search(query, { timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = new URL('https://search.brave.com/search');
    url.searchParams.set('q', query);
    url.searchParams.set('source', 'web');
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; DailyNewsBridge/0.2; +AI education research)' }
    });
    const body = await response.text();
    const links = parseSearchLinks(body);
    if (!links.length && !response.ok) throw new Error(`公开搜索 HTTP ${response.status}`);
    return links;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCandidate(url, options) {
  const variants = [];
  const parsed = new URL(url);
  if (parsed.protocol === 'http:') {
    parsed.protocol = 'https:';
    variants.push(parsed.toString());
  }
  variants.push(url);
  let lastError;
  for (const candidate of [...new Set(variants)]) {
    try { return await fetchSourceWithFallback(candidate, options); }
    catch (error) { lastError = error; }
  }
  throw lastError;
}

function authorityScore(rawUrl, initialHosts) {
  const host = new URL(rawUrl).hostname.toLowerCase();
  if (OFFICIAL_HOST.test(host)) return 0;
  if (/(?:^|\.)(?:doi\.org|eric\.ed\.gov|sciencedirect\.com|link\.springer\.com|tandfonline\.com|journals\.sagepub\.com|onlinelibrary\.wiley\.com|frontiersin\.org|nature\.com)$/iu.test(host)) return 1;
  if (initialHosts.has(host)) return 2;
  if (/\.(?:edu|ac)\.[a-z]{2,}$/iu.test(host) || host.endsWith('.edu.cn')) return 3;
  return 4;
}

function isNationalOfficial(rawUrl) {
  return OFFICIAL_HOST.test(new URL(rawUrl).hostname.toLowerCase());
}

export async function researchSources(initialSources, options) {
  const initialUrls = new Set(initialSources.map((source) => canonical(source.url)).filter(Boolean));
  const initialHosts = new Set([...initialUrls].map((url) => new URL(url).hostname.toLowerCase()));
  const queries = buildResearchQueries(initialSources);
  const searchLinks = [];
  let searchFailures = 0;
  for (const query of queries) {
    try { searchLinks.push(...await search(query, options)); }
    catch { searchFailures += 1; }
  }
  const candidates = [...new Set(searchLinks)]
    .filter((url) => !initialUrls.has(url))
    .sort((a, b) => authorityScore(a, initialHosts) - authorityScore(b, initialHosts))
    .slice(0, Math.max(0, options.maxSources - initialSources.length));
  const fetched = await Promise.allSettled(candidates.map((url) => fetchCandidate(url, options)));
  const discovered = fetched.filter((item) => item.status === 'fulfilled').map((item) => ({
    ...item.value, discovery: 'web_search'
  }));
  const official = discovered.filter((source) => isNationalOfficial(source.url));
  const selected = queries.some((query) => query.startsWith('site:moe.gov.cn')) && official.length
    ? official
    : discovered;
  const sources = [
      ...initialSources.map((source) => ({ ...source, discovery: 'user_link' })),
      ...selected
    ].slice(0, options.maxSources);
  return {
    sources,
    queriesRun: queries.length,
    candidateCount: searchLinks.length,
    additionalSourceCount: sources.filter((source) => source.discovery === 'web_search').length,
    searchFailures
  };
}
