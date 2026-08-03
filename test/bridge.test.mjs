import test from 'node:test';
import assert from 'node:assert/strict';
import { crossrefToSource, extractDoi, extractUrls, fingerprintCanonicalEvent, fingerprintSources, fingerprintUrls, htmlToText, isPrivateAddress } from '../src/links.mjs';
import { makeTitle, toXml } from '../src/document.mjs';
import { buildResearchQueries, parseSearchLinks } from '../src/research.mjs';
import { parseFileAttachment } from '../src/lark.mjs';
import { buildFollowUpPrompt, compactFollowUpSources, completionMarkdown } from '../src/followup.mjs';

test('extractUrls 去重并移除中文标点', () => {
  assert.deepEqual(extractUrls('看 https://example.com/a。 还有 https://example.com/a#x 和 https://b.com/x，'), [
    'https://example.com/a', 'https://b.com/x'
  ]);
});

test('从出版商和 doi.org 链接识别 DOI', () => {
  assert.equal(extractDoi('https://www.tandfonline.com/doi/full/10.1080/2331186X.2026.2699495'), '10.1080/2331186X.2026.2699495');
  assert.equal(extractDoi('https://doi.org/10.1000/example'), '10.1000/example');
});

test('Crossref 元数据转换为明确标注的论文来源', () => {
  const source = crossrefToSource({ message: {
    title: ['Learning with AI'], author: [{ given: 'Ada', family: 'Lovelace' }],
    'container-title': ['Education Journal'], publisher: 'Example',
    published: { 'date-parts': [[2026, 8, 3]] }, abstract: '<jats:p>Tested learning outcomes.</jats:p>',
    URL: 'https://doi.org/10.1000/example', type: 'journal-article'
  } }, '10.1000/example');
  assert.equal(source.title, 'Learning with AI');
  assert.equal(source.fallback, 'crossref_metadata');
  assert.match(source.text, /Ada Lovelace/u);
  assert.match(source.text, /not the article full text/u);
});

test('解析飞书文件消息中的 file_key 和文件名', () => {
  assert.deepEqual(parseFileAttachment('<file key="file_v3_abc" name="paper.pdf"/>'), {
    fileKey: 'file_v3_abc', fileName: 'paper.pdf'
  });
  assert.deepEqual(parseFileAttachment('{"file_key":"file_v3_xyz","file_name":"研究.pdf"}'), {
    fileKey: 'file_v3_xyz', fileName: '研究.pdf'
  });
});

test('完成消息包含摘要、要点和中文追问提示', () => {
  const markdown = completionMarkdown({
    title: '示例资讯',
    core_summary: { judgment: '这是一条核心判断。', highlights: [{ title: '变化', content: '产品进入课堂任务。' }] }
  }, { title: '示例文档', url: 'https://example.com/doc' });
  assert.match(markdown, /\*\*摘要\*\*/u);
  assert.match(markdown, /产品进入课堂任务/u);
  assert.match(markdown, /中文追问/u);
});

test('追问上下文限制来源长度并要求资料不足时明示', () => {
  const sources = compactFollowUpSources([{ title: '来源', url: 'https://example.com', text: 'abcdef' }], 1, 3);
  assert.equal(sources[0].text, 'abc');
  const prompt = buildFollowUpPrompt({ analysis: { title: '资讯' }, sources, history: [] }, '有什么影响？');
  assert.match(prompt, /现有资料不足以判断/u);
  assert.match(prompt, /有什么影响/u);
});

test('htmlToText 移除脚本并保留段落', () => {
  const text = htmlToText('<h1>标题</h1><script>steal()</script><p>A &amp; B</p>');
  assert.match(text, /标题/);
  assert.match(text, /A & B/);
  assert.doesNotMatch(text, /steal/);
});

test('拦截内网和保留地址', () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '172.16.2.3', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1']) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  assert.equal(isPrivateAddress('8.8.8.8'), false);
  assert.equal(isPrivateAddress('2606:4700:4700::1111'), false);
});

test('链接指纹忽略追踪参数和参数顺序', () => {
  const a = fingerprintUrls(['https://example.com/a?b=2&a=1&utm_source=x']);
  const b = fingerprintUrls(['https://example.com/a?a=1&b=2']);
  assert.equal(a, b);
});

test('正文指纹忽略大小写和空白差异', () => {
  const a = fingerprintSources([{ text: 'AI  Education\nNews' }]);
  const b = fingerprintSources([{ text: 'ai education news' }]);
  assert.equal(a, b);
});

test('规范事件指纹忽略标点、空白和大小写', () => {
  const a = fingerprintCanonicalEvent({ event_key: '教育部｜教科信〔2026〕1号' });
  const b = fingerprintCanonicalEvent({ event_key: '教育部 | 教科信[2026]1号' });
  assert.equal(a, b);
});

test('公开搜索结果只保留外部候选链接并去重', () => {
  const html = '<a href="https://search.brave.com/a">x</a>' +
    '<a href="http://www.moe.gov.cn/policy?a=1&amp;utm_source=x">政策</a>' +
    '<script>"http://www.moe.gov.cn/policy?a=1&amp;utm_source=x"</script>';
  assert.deepEqual(parseSearchLinks(html), ['http://www.moe.gov.cn/policy?a=1']);
});

test('政策线索会补充教育部和国家官网定向查询', () => {
  const queries = buildResearchQueries([{ title: '教育发展十五五规划政策解读', text: '' }]);
  assert.equal(queries.length, 3);
  assert.match(queries[1], /site:moe\.gov\.cn/u);
  assert.match(queries[2], /site:gov\.cn/u);
});

test('文档 XML 转义外部内容并保留 cite', () => {
  const analysis = {
    category: 'AI 教育行业', title: 'A & B',
    canonical_event: {
      event_key: '示例机构|A & B|2026-07-18', title: 'A & B', issuer: '示例机构',
      published_at: '2026-07-18', document_number: '', primary_source_url: 'https://example.com/',
      authority_status: 'first_party_primary', research_note: '已核验一手发布页面。'
    },
    paper_analysis: {
      is_paper: false, journal_name: '', journal_profile: '', paper_title: '', authors: [],
      published_at: '', doi: '', core_argument: '', theoretical_model: '',
      theoretical_contribution: '', problem_solved: '', theoretical_foundation: [],
      research_design: { research_questions: '', method: '', sample_context: '', data_sources: '', analysis_method: '' },
      key_findings: [], conclusion: ''
    },
    core_summary: {
      judgment: '摘要 <事实>，关注产品价值与学习效果。',
      highlights: [
        { title: '变化', content: '产品进入教学任务流程' },
        { title: '机制', content: '通过追问推动学生思考' },
        { title: '启示', content: '用学习结果验证产品价值' }
      ]
    },
    knowledge_card: { kicker: 'AI产品经理必看', hook: '教育智能体的分水岭', subhook: '真正的竞争不只在模型能力', tags: ['看趋势', '看影响', '看行动'] },
    main_points: [{
      title: '价值主张', content: '通过 A & B 提升验证质量',
      source_quote: 'Evidence before conclusions.', quote_translation: '先证据后结论。',
      source_title: '一手来源', source_url: 'https://example.com/source?a=1&b=2'
    }],
    implications: [{ title: '关注结果', content: '教育产品需要验证学习效果' }],
    hot_terms: [{ term_cn: '迁移表现', term_en: 'Transfer Performance', explanation: '衡量学习能否迁移到新任务', source: '学习科学与教育评价研究' }],
    english_expressions: [{ zh: '先证据后结论', en: 'Evidence before conclusions.' }],
    sources: [{
      title: '来源', url: 'https://example.com/?a=1&b=2', published_at: '',
      organization: '示例机构', source_type: 'primary'
    }]
  };
  const title = makeTitle(analysis, new Date('2026-07-18T00:00:00Z'));
  const xml = toXml(analysis, { title, senderId: 'ou_x', receivedAt: '2026-07-18 12:00' });
  assert.match(xml, /A &amp; B/);
  assert.match(xml, /摘要 &lt;事实&gt;/);
  assert.match(xml, /<cite type="user" user-id="ou_x"><\/cite>/);
  assert.match(xml, /a=1&amp;b=2/);
});

test('前沿论文使用独立详细模板', () => {
  const analysis = {
    category: '前沿论文', title: '生成式 AI 如何影响学习',
    canonical_event: {
      event_key: '10.1000/example', title: 'Generative AI and Learning', issuer: 'Example Journal',
      published_at: '2026-01-01', document_number: '', primary_source_url: 'https://doi.org/10.1000/example',
      authority_status: 'first_party_primary', research_note: '已核验期刊原文页。'
    },
    paper_analysis: {
      is_paper: true, journal_name: 'Computers & Education', journal_profile: '教育技术领域高影响力期刊',
      paper_title: 'Generative AI and Learning', authors: ['Alice', 'Bob'], published_at: '2026-01-01',
      doi: '10.1000/example', core_argument: '生成式 AI 的价值取决于学习任务设计。',
      theoretical_model: '提出“支持—调节—迁移”模型。', theoretical_contribution: '连接工具使用与学习迁移。',
      problem_solved: '解释相同工具为何产生不同学习结果。',
      theoretical_foundation: [{ name: '认知负荷理论', explanation: '解释任务支持与学习投入之间的关系。' }],
      research_design: {
        research_questions: 'AI 支持如何影响迁移？', method: '准实验', sample_context: '两所学校 240 名学生',
        data_sources: '测验、日志与访谈', analysis_method: '多层线性模型'
      },
      key_findings: [{ title: '脚手架优于代答', content: '提供过程性脚手架的组别表现出更好的迁移。' }],
      conclusion: '教育 AI 应优化学习过程而非替代作答。'
    },
    core_summary: {
      judgment: '论文说明教育 AI 的关键不是生成答案，而是通过任务脚手架促进迁移。',
      highlights: [
        { title: '理论', content: '提出支持—调节—迁移模型' },
        { title: '设计', content: '使用准实验和多模态数据' },
        { title: '启示', content: '产品应优先设计过程性脚手架' }
      ]
    },
    knowledge_card: { kicker: '前沿论文拆解', hook: 'AI代答不等于学习', subhook: '脚手架设计决定知识能否迁移', tags: ['理论模型', '准实验', '学习迁移'] },
    main_points: [{
      title: '脚手架促进迁移', content: '过程性支持比直接答案更能促进学习迁移。',
      source_quote: 'Scaffolding improved transfer.', quote_translation: '脚手架改善了迁移。',
      source_title: '论文原文', source_url: 'https://doi.org/10.1000/example'
    }, {
      title: '任务设计是变量', content: '不同任务设计会改变生成式 AI 的学习效果。',
      source_quote: 'Task design moderated the effect.', quote_translation: '任务设计调节了效果。',
      source_title: '论文原文', source_url: 'https://doi.org/10.1000/example'
    }],
    implications: [{ title: '设计脚手架', content: '将提示、追问和反思嵌入学习过程。' }, { title: '验证迁移', content: '用新任务表现而非完成率衡量效果。' }],
    hot_terms: [{ term_cn: '学习迁移', term_en: 'Learning Transfer', explanation: '知识在新任务中的应用能力', source: '论文理论模型' }],
    english_expressions: [{ zh: '任务设计调节了人工智能的学习效果', en: 'Task design moderated the learning effect of AI.' }, { zh: '过程性脚手架促进了学习迁移', en: 'Process scaffolding improved learning transfer.' }],
    sources: [{ title: '论文原文', url: 'https://doi.org/10.1000/example', published_at: '2026-01-01', organization: 'Example Journal', source_type: 'primary' }]
  };
  const title = makeTitle(analysis, new Date('2026-07-23T00:00:00Z'));
  const xml = toXml(analysis, { title, senderId: 'ou_x', receivedAt: '2026-07-23 12:00' });
  assert.match(xml, /<h1>论文信息<\/h1>/u);
  assert.match(xml, /Computers &amp; Education/u);
  assert.match(xml, /支持—调节—迁移/u);
  assert.match(xml, /多层线性模型/u);
});
