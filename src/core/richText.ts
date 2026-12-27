/**
 * 富文本渲染（Markdown 子集 → 白名单 HTML）。
 * 安全策略：未知标签转义为文本；仅保留白名单标签与属性；img src 仅允许相对路径 / data:image；丢弃 on* / style 等。
 */
const ALLOWED_TAGS = new Set([
  'strong',
  'b',
  'em',
  'i',
  'u',
  'sub',
  'sup',
  'br',
  'p',
  'ul',
  'ol',
  'li',
  'span',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'img',
  'code',
  'pre',
]);

/** HTML 转义 */
export function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface ParsedTag {
  closing: boolean;
  name: string;
  attrs: Array<{ name: string; value: string }>;
}

function parseTag(inner: string): ParsedTag | null {
  let s = inner.trim();
  if (!s) return null;
  let closing = false;
  if (s.startsWith('/')) {
    closing = true;
    s = s.slice(1).trim();
  }
  if (s.endsWith('/')) {
    s = s.slice(0, -1).trim();
  }
  const nameMatch = /^([a-zA-Z][a-zA-Z0-9]*)/.exec(s);
  if (!nameMatch) return null;
  const name = nameMatch[1].toLowerCase();
  if (closing) return { closing: true, name, attrs: [] };
  const rest = s.slice(nameMatch[0].length);
  const attrs: Array<{ name: string; value: string }> = [];
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rest)) !== null) {
    const attrName = m[1].toLowerCase();
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    attrs.push({ name: attrName, value });
  }
  return { closing: false, name, attrs };
}

/** 校验图片 src 是否安全：仅允许相对路径或 data:image/，禁止 javascript: 等协议 */
export function isSafeImageSrc(src: string): boolean {
  const v = String(src ?? '').trim();
  if (!v) return false;
  const lower = v.toLowerCase();
  if (lower.includes('javascript:')) return false;
  if (/^data:image\//i.test(v)) return true;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return false; // http:, https:, file:, blob: 等一律不接受
  if (v.startsWith('//')) return false;
  return true;
}

/**
 * 白名单清洗 HTML：保留白名单标签（丢弃其属性），img 仅保留安全 src 与 alt；
 * 未在白名单的标签转义为文本（保留文字内容）。
 */
export function sanitizeHtml(html: string): string {
  const src = String(html ?? '');
  let out = '';
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      out += escapeHtml(src.slice(i));
      break;
    }
    if (lt > i) out += escapeHtml(src.slice(i, lt));
    const gt = src.indexOf('>', lt + 1);
    if (gt < 0) {
      out += escapeHtml(src.slice(lt));
      break;
    }
    const inner = src.slice(lt + 1, gt);
    const parsed = parseTag(inner);
    if (!parsed || !ALLOWED_TAGS.has(parsed.name)) {
      out += escapeHtml(src.slice(lt, gt + 1));
      i = gt + 1;
      continue;
    }
    if (parsed.name === 'img') {
      const srcAttr = parsed.attrs.find((a) => a.name === 'src')?.value ?? '';
      const alt = parsed.attrs.find((a) => a.name === 'alt')?.value;
      if (!isSafeImageSrc(srcAttr)) {
        i = gt + 1;
        continue;
      }
      out += `<img src="${escapeHtml(srcAttr)}"${alt != null ? ` alt="${escapeHtml(alt)}"` : ''}>`;
      i = gt + 1;
      continue;
    }
    out += `<${parsed.closing ? '/' : ''}${parsed.name}>`;
    i = gt + 1;
  }
  return out;
}

/** 行内 Markdown 子集：代码 / 加粗 / 斜体（输入为原始文本，输出为含 HTML 的字符串，随后统一清洗） */
function formatInline(text: string): string {
  let out = text;
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  return out;
}

/**
 * 规范化预处理：题库解析大量为「单行内联 Markdown」（如
 * "正确答案是A。### 选项分析：- **A. …**：…不正确。- **B. …**：…正确。"），
 * 在按行解析前把行内标题 / 行内列表拆成独立行，保证既有解析行为不变。
 */
function normalizeInlineMarkdown(text: string): string {
  let out = text;
  // ① 行内标题：不在行首的 #{2,4} 前插入换行，并保证 # 后有空格（同时排除 ##### 这类更长井号串）
  out = out.replace(/([^\n#])[ \t]*(#{2,4})(?!#)[ \t]*/g, '$1\n$2 ');
  // ② 行内列表：空格分隔的 "- **选项**"（如 "。 - **B."、"： - **B."）
  out = out.replace(/[ \t]+-[ \t]+(?=\*\*)/g, '\n- ');
  // ③ 紧贴标点的加粗选项 "：- **A." / "。- **B."
  out = out.replace(/([。；！？：)）】\]])[ \t]*-[ \t]+(?=\*\*)/g, '$1\n- ');
  // ④ 紧贴标点的纯文本选项 "：- A. …"
  out = out.replace(/([。；！？：)）】\]])[ \t]*-[ \t]+(?=[A-ZＡ-Ｅ][.．、])/g, '$1\n- ');
  return out;
}

/**
 * 渲染富文本：Markdown 子集（标题 / 无序列表 / 有序列表 / 加粗 / 斜体 / 行内代码）+ 原始白名单 HTML。
 * 返回已清洗的 HTML 字符串。
 */
export function renderRich(text: string | undefined | null): string {
  const raw = normalizeInlineMarkdown(String(text ?? '').replace(/\r\n?/g, '\n'));
  if (!raw.trim()) return '';
  const lines = raw.split('\n');
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let listItems: string[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      blocks.push(`<p>${paragraph.map(formatInline).join('<br/>')}</p>`);
      paragraph = [];
    }
  };
  const flushList = (): void => {
    if (listType && listItems.length > 0) {
      blocks.push(
        `<${listType}>${listItems.map((item) => `<li>${formatInline(item)}</li>`).join('')}</${listType}>`,
      );
    }
    listType = null;
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushList();
      continue;
    }
    // 标题：兼容 "#标题" / "###该题…" 这类 # 后无空格的写法
    const heading = /^(#{1,4})\s*(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      blocks.push(`<h${level}>${formatInline(heading[2])}</h${level}>`);
      continue;
    }
    const ul = /^[-*•]\s+(.+)$/.exec(line);
    if (ul) {
      flushParagraph();
      if (listType !== 'ul') {
        flushList();
        listType = 'ul';
      }
      listItems.push(ul[1]);
      continue;
    }
    const ol = /^\d+[.)、]\s*(.+)$/.exec(line);
    if (ol) {
      flushParagraph();
      if (listType !== 'ol') {
        flushList();
        listType = 'ol';
      }
      listItems.push(ol[1]);
      continue;
    }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  return sanitizeHtml(blocks.join(''));
}

/**
 * 把相对图片路径改写为可访问路径（qimg/xxx.png → ${baseUrl}qimg/xxx.png）。
 * 绝对 URL 与 data:image 保持原样。
 */
export function rewriteImageSrc(html: string, baseUrl = './'): string {
  const base = !baseUrl ? './' : baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return String(html ?? '').replace(
    /(<img\b[^>]*?\bsrc=")([^"]+)(")/gi,
    (whole: string, pre: string, src: string, post: string) => {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) return whole;
      const clean = src.replace(/^\.?\//, '');
      return `${pre}${base}${clean}${post}`;
    },
  );
}

function defaultBaseUrl(): string {
  try {
    const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
    if (env && typeof env.BASE_URL === 'string' && env.BASE_URL) return env.BASE_URL;
  } catch {
    // ignore
  }
  return './';
}

/** 渲染用于展示：renderRich + 图片路径改写 */
export function renderForDisplay(text: string | undefined | null, baseUrl?: string): string {
  return rewriteImageSrc(renderRich(text), baseUrl ?? defaultBaseUrl());
}
