import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  isSafeImageSrc,
  renderForDisplay,
  renderRich,
  rewriteImageSrc,
  sanitizeHtml,
} from '../richText';

describe('escapeHtml', () => {
  it('转义 5 个特殊字符', () => {
    expect(escapeHtml(`<b>&"'`)).toBe('&lt;b&gt;&amp;&quot;&#39;');
    expect(escapeHtml(undefined)).toBe('');
  });
});

describe('isSafeImageSrc', () => {
  it('仅允许相对路径与 data:image', () => {
    expect(isSafeImageSrc('qimg/nk1.png')).toBe(true);
    expect(isSafeImageSrc('./qimg/a.png')).toBe(true);
    expect(isSafeImageSrc('data:image/png;base64,AAAA')).toBe(true);
    expect(isSafeImageSrc('')).toBe(false);
    expect(isSafeImageSrc('javascript:alert(1)')).toBe(false);
    expect(isSafeImageSrc('JaVaScRiPt:alert(1)')).toBe(false);
    expect(isSafeImageSrc('http://evil.com/a.png')).toBe(false);
    expect(isSafeImageSrc('https://evil.com/a.png')).toBe(false);
    expect(isSafeImageSrc('//cdn.example.com/a.png')).toBe(false);
    expect(isSafeImageSrc('data:text/html,<script>')).toBe(false);
  });
});

describe('sanitizeHtml', () => {
  it('保留白名单标签并丢弃属性', () => {
    expect(sanitizeHtml('<p onclick="alert(1)">hi</p>')).toBe('<p>hi</p>');
    expect(sanitizeHtml('<b>粗体</b><br/>')).toBe('<b>粗体</b><br>');
  });

  it('script 标签整体转义为文本', () => {
    expect(sanitizeHtml('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('img 仅保留安全 src 与 alt，危险 src 直接丢弃', () => {
    expect(sanitizeHtml('<img src="qimg/a.png" onerror="x" alt="图">')).toBe(
      '<img src="qimg/a.png" alt="图">',
    );
    expect(sanitizeHtml('<img src="javascript:alert(1)">')).toBe('');
    expect(sanitizeHtml('<img src="https://evil.com/a.png">')).toBe('');
  });

  it('非白名单标签（如 a）转义为文本', () => {
    expect(sanitizeHtml('<a href="https://x">链接</a>')).toBe(
      '&lt;a href=&quot;https://x&quot;&gt;链接&lt;/a&gt;',
    );
  });

  it('裸 < 不会被当成标签吞掉后续内容', () => {
    expect(sanitizeHtml('a < b')).toBe('a &lt; b');
  });
});

describe('renderRich（Markdown 子集）', () => {
  it('加粗 / 斜体 / 行内代码', () => {
    expect(renderRich('**重点** 内容')).toBe('<p><strong>重点</strong> 内容</p>');
    expect(renderRich('这是 *斜体* 文字')).toBe('<p>这是 <em>斜体</em> 文字</p>');
    expect(renderRich('使用 `code` 示例')).toBe('<p>使用 <code>code</code> 示例</p>');
  });

  it('标题与空行分段', () => {
    expect(renderRich('### 标题\n\n正文第一行\n正文第二行')).toBe(
      '<h3>标题</h3><p>正文第一行<br>正文第二行</p>',
    );
  });

  it('无序列表与有序列表', () => {
    expect(renderRich('- 第一项\n- 第二项')).toBe('<ul><li>第一项</li><li>第二项</li></ul>');
    expect(renderRich('1. 甲\n2. 乙')).toBe('<ol><li>甲</li><li>乙</li></ol>');
  });

  it('原文 HTML 被清洗，脚本被转义', () => {
    const html = renderRich('<b>粗体</b><script>alert(1)</script>');
    expect(html).toContain('<b>粗体</b>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('空值返回空串', () => {
    expect(renderRich('')).toBe('');
    expect(renderRich('   ')).toBe('');
    expect(renderRich(undefined)).toBe('');
    expect(renderRich(null)).toBe('');
  });
});

describe('renderRich（单行内联 Markdown 规范化）', () => {
  // 取自题库真实解析形态：单行内联标题 + 内联加粗选项列表
  const inlineRaw =
    '正确答案是A。### 选项分析：- **A. 生物心理社会医学模式来源于“心身二元论”**：该模式强调生物、心理、社会因素综合作用，并非来源于“心身二元论”，说法不正确。- **B. 该模式由恩格尔提出**：1977 年恩格尔提出生物心理社会医学模式，说法正确。- **C. 该模式强调生物因素的决定作用**：该模式主张多因素综合作用，说法不正确。- **D. 该模式只关注心理因素**：说法片面，不正确。- **E. 该模式否认社会因素的作用**：社会因素是该模式的核心要素之一，说法不正确。';

  it('行内标题拆成 h3，行内 "- **选项**" 拆成 ul 列表', () => {
    const html = renderRich(inlineRaw);
    expect(html).toContain('<h3>选项分析：</h3>');
    expect(html).toContain('<p>正确答案是A。</p>');
    const ull = /<ul>([\s\S]*?)<\/ul>/.exec(html);
    expect(ull).not.toBeNull();
    const items = ull![1].match(/<li>/g) ?? [];
    expect(items.length).toBe(5);
    expect(html).toContain('<li><strong>A. ');
    expect(html).toContain('<li><strong>B. ');
    expect(html).toContain('<li><strong>C. ');
    expect(html).toContain('<li><strong>D. ');
    expect(html).toContain('<li><strong>E. ');
    // 输出不再出现字面 Markdown 标记
    expect(html).not.toContain('###');
    expect(html).not.toContain('**');
    expect(html).not.toContain('### 选项分析：-');
  });

  it('两侧带空格但不是 "**" 开头的文本不会被拆成列表', () => {
    expect(renderRich('生物 - 心理 - 社会')).toBe('<p>生物 - 心理 - 社会</p>');
    expect(renderRich('该模式强调生物 - 心理 - 社会因素')).toBe(
      '<p>该模式强调生物 - 心理 - 社会因素</p>',
    );
  });

  it('"# 后无空格" 的内联标题（###该题…）也能成为标题', () => {
    expect(renderRich('###该题为简答题，请作答')).toBe('<h3>该题为简答题，请作答</h3>');
    expect(renderRich('#一级标题')).toBe('<h1>一级标题</h1>');
  });

  it('纯文本选项（无加粗）紧随标点时也拆成列表；长井号串不被误拆', () => {
    const html = renderRich('下列说法正确的是：- A. 甲说法。- B. 乙说法');
    expect(html).toContain('<ul>');
    expect((html.match(/<li>/g) ?? []).length).toBe(2);
    expect(html).toContain('<li>A. 甲说法。</li>');
    expect(html).toContain('<li>B. 乙说法</li>');
    // 5 个连续 # 不视为合法标题标记，保持段落文本
    expect(renderRich('a ##### b')).toBe('<p>a ##### b</p>');
  });

  it('未闭合的 ** 保持原样且不报错', () => {
    const html = renderRich('这是 **未闭合加粗 文字');
    expect(html).toContain('**未闭合加粗 文字');
  });

  it('已有的行首标题 / 列表 Markdown 不受影响', () => {
    expect(renderRich('### 标题\n\n- 甲\n- 乙')).toBe('<h3>标题</h3><ul><li>甲</li><li>乙</li></ul>');
    expect(renderRich('1. 第一步\n2. 第二步')).toBe('<ol><li>第一步</li><li>第二步</li></ol>');
  });
});

describe('rewriteImageSrc / renderForDisplay', () => {
  it('相对路径加 baseUrl 前缀，绝对/协议地址保持原样', () => {
    expect(rewriteImageSrc('<img src="qimg/a.png">', '/app/')).toBe('<img src="/app/qimg/a.png">');
    expect(rewriteImageSrc('<img src="./qimg/a.png">', 'https://x/')).toBe(
      '<img src="https://x/qimg/a.png">',
    );
    expect(rewriteImageSrc('<img src="data:image/png;base64,AAAA">', '/app/')).toBe(
      '<img src="data:image/png;base64,AAAA">',
    );
  });

  it('renderForDisplay = renderRich + 图片改写', () => {
    const html = renderForDisplay('<img src="qimg/wk1.png">', '/app/');
    expect(html).toContain('<img src="/app/qimg/wk1.png">');
    expect(renderForDisplay('**hi**', '/app/')).toBe('<p><strong>hi</strong></p>');
  });
});
