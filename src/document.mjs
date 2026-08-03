function esc(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

const sectionTitles = {
  '友商动态': ['友商提出了什么', '给我们的启示'],
  'AI 教育行业': ['这条动态的核心价值', '对产品意味着什么'],
  '政策动态': ['政策释放了什么信号', '对产品有什么影响'],
  '教育新词热词': ['这些概念在说什么', '对教育产品意味着什么'],
  'AI 创意设计': ['设计巧思在哪里', '可以借鉴什么']
};

function point(item) {
  return `<p><b>${esc(item.title)}。</b>${esc(item.content)}</p>`;
}

function sourcedPoint(item) {
  const translation = item.quote_translation ? `<br/><span text-color="gray">${esc(item.quote_translation)}</span>` : '';
  return `${point(item)}<blockquote><em>${esc(item.source_quote)}</em>${translation}<br/><a href="${esc(item.source_url)}">${esc(item.source_title)}</a></blockquote>`;
}

export function makeTitle(analysis, now = new Date()) {
  const date = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now).replaceAll('/', '-');
  return `[${analysis.category}] ${date}｜${analysis.title}`;
}

export function toCoreXml(analysis, { title }) {
  return [
    `<title>${esc(title)}</title>`,
    '<h1>核心摘要</h1>',
    '<callout emoji="💡" background-color="light-blue" border-color="blue">',
    `<p><b>${esc(analysis.core_summary.judgment)}</b></p>`,
    analysis.core_summary.highlights.map(point).join(''),
    '</callout>'
  ].join('\n');
}

function sharedSections(analysis) {
  const quotes = analysis.english_expressions.map((item) => `<blockquote>${esc(item.zh)}<br/><em>${esc(item.en)}</em></blockquote>`).join('');
  const terms = analysis.hot_terms.map((item) => `<p><b>${esc(item.term_cn)}｜${esc(item.term_en)}</b></p><p>${esc(item.explanation)}</p><p><span text-color="gray">来源：${esc(item.source)}</span></p>`).join('');
  const sourceLabels = { primary: '一手原文', official_interpretation: '官方解读', supplementary: '补充材料' };
  const sources = analysis.sources.map((source) => `<p><b>${esc(sourceLabels[source.source_type] ?? '来源')}｜</b><a href="${esc(source.url)}">${esc(source.title)}</a>${source.organization ? ` · ${esc(source.organization)}` : ''}${source.published_at ? ` · ${esc(source.published_at)}` : ''}</p>`).join('');
  const event = analysis.canonical_event;
  const authorityLabel = {
    official_primary: '已找到官方原文',
    first_party_primary: '已找到一手发布',
    secondary_only: '暂未找到一手原文'
  }[event.authority_status] ?? '来源状态待核验';
  return {
    terms,
    quotes,
    sources,
    authority: `<p><b>${esc(authorityLabel)}。</b>${esc(event.research_note)}</p>`
  };
}

function paperBodyXml(analysis, { senderId, receivedAt }) {
  const paper = analysis.paper_analysis;
  const shared = sharedSections(analysis);
  const value = (input) => esc(input || '资料未披露');
  const foundations = paper.theoretical_foundation.length
    ? paper.theoretical_foundation.map((item) => `<p><b>${esc(item.name)}。</b>${esc(item.explanation)}</p>`).join('')
    : '<p>资料未披露。</p>';
  const findings = paper.key_findings.length
    ? paper.key_findings.map(point).join('')
    : '<p>资料未披露。</p>';
  const design = paper.research_design;
  return [
    `<p><b>分类：</b>${esc(analysis.category)}　<b>沉淀时间：</b>${esc(receivedAt)}　<b>投递人：</b><cite type="user" user-id="${esc(senderId)}"></cite></p>`,
    '<h1>论文信息</h1>',
    '<table><tbody>',
    `<tr><td><b>期刊</b></td><td>${value(paper.journal_name)}</td></tr>`,
    `<tr><td><b>期刊影响力 / 热度依据</b></td><td>${value(paper.journal_profile)}</td></tr>`,
    `<tr><td><b>论文标题</b></td><td>${value(paper.paper_title)}</td></tr>`,
    `<tr><td><b>作者</b></td><td>${value(paper.authors.join('、'))}</td></tr>`,
    `<tr><td><b>发表时间</b></td><td>${value(paper.published_at)}</td></tr>`,
    `<tr><td><b>DOI</b></td><td>${value(paper.doi)}</td></tr>`,
    '</tbody></table>',
    '<h1>核心论点与理论模型</h1>',
    `<p><b>核心论点。</b>${value(paper.core_argument)}</p>`,
    `<p><b>理论模型。</b>${value(paper.theoretical_model)}</p>`,
    '<h1>理论贡献</h1>',
    `<p><b>解决的关键问题。</b>${value(paper.problem_solved)}</p>`,
    `<p><b>理论贡献。</b>${value(paper.theoretical_contribution)}</p>`,
    '<h1>理论基础</h1>',
    foundations,
    '<h1>研究设计</h1>',
    '<table><tbody>',
    `<tr><td><b>研究问题 / 假设</b></td><td>${value(design.research_questions)}</td></tr>`,
    `<tr><td><b>研究方法</b></td><td>${value(design.method)}</td></tr>`,
    `<tr><td><b>样本与情境</b></td><td>${value(design.sample_context)}</td></tr>`,
    `<tr><td><b>数据来源</b></td><td>${value(design.data_sources)}</td></tr>`,
    `<tr><td><b>分析方法</b></td><td>${value(design.analysis_method)}</td></tr>`,
    '</tbody></table>',
    '<h1>关键发现与结论</h1>',
    findings,
    `<p><b>结论。</b>${value(paper.conclusion)}</p>`,
    '<h1>对我们的启示</h1>',
    analysis.implications.map(point).join(''),
    '<h1>核心术语与英文表达</h1>',
    shared.terms,
    '<p><b>English Expressions</b></p>',
    shared.quotes,
    '<h1>来源</h1>',
    shared.authority,
    shared.sources,
    '<hr/>',
    '<p><span text-color="gray">论文拆解基于当前可访问的原文与元数据；未披露内容不会推测补全。</span></p>'
  ].filter(Boolean).join('\n');
}

export function toBodyXml(analysis, { senderId, receivedAt }) {
  if (analysis.category === '前沿论文') return paperBodyXml(analysis, { senderId, receivedAt });
  const shared = sharedSections(analysis);
  const [mainTitle, implicationTitle] = sectionTitles[analysis.category];
  const event = analysis.canonical_event;

  return [
    `<p><b>分类：</b>${esc(analysis.category)}　<b>沉淀时间：</b>${esc(receivedAt)}　<b>投递人：</b><cite type="user" user-id="${esc(senderId)}"></cite></p>`,
    `<p><b>规范事件：</b>${esc(event.title)}　<b>发布方：</b>${esc(event.issuer)}${event.document_number ? `　<b>文号：</b>${esc(event.document_number)}` : ''}</p>`,
    `<h1>${esc(mainTitle)}</h1>`,
    analysis.main_points.map(sourcedPoint).join(''),
    `<h1>${esc(implicationTitle)}</h1>`,
    analysis.implications.map(point).join(''),
    '<h1>热词 &amp; English Expressions</h1>',
    shared.terms,
    '<p><b>English Expressions</b></p>',
    shared.quotes,
    '<h1>来源</h1>',
    shared.authority,
    shared.sources,
    '<hr/>',
    '<p><span text-color="gray">本页由 AI Education News Bridge 自动生成。外部页面可能发生变化；涉及决策时请回看原始来源。</span></p>'
  ].filter(Boolean).join('\n');
}

export function toXml(analysis, context) {
  return `${toCoreXml(analysis, context)}\n${toBodyXml(analysis, context)}`;
}
