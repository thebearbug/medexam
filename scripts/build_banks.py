# -*- coding: utf-8 -*-
"""把 考试宝导出/ 下的四科题库（外科、内科学、全科医学、神经病学）预处理为
医考智练 App 内置题库 JSON（统一 BankFile 结构）。
用法: python scripts/build_banks.py
输出: public/banks/*.json 及 docs/bank_report.json
"""
import os, re, sys, json, html, collections, hashlib

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(HERE)                 # .../考试宝导出/medexam
ROOT = os.path.dirname(PROJECT)                 # .../考试宝导出
OUTDIR = os.path.join(PROJECT, 'public', 'banks')
QIMG = os.path.join(PROJECT, 'public', 'qimg')
os.makedirs(OUTDIR, exist_ok=True)

HDR = re.compile(r'^\s*(\d+)\s*[\.、．]\s*(.*)$')
OPT = re.compile(r'^\s*([A-H])\s*[\.、．:：]\s*(.*)$')
ANS = re.compile(r'^\s*答案\s*[：:]\s*(.*)$')
EXP = re.compile(r'^\s*解析\s*[：:]\s*(.*)$')
MARK_FULL = re.compile(r'^\s*[（(]\s*主题干\s*[）)]\s*(.*?)\s*[（(]\s*子题干\s*[）)]\s*[\.．。:：]?\s*(.*)$', re.S)
MARK_SUB = re.compile(r'^\s*[（(]\s*子题干\s*[）)]\s*[\.．。:：]?\s*')
MARK_TOP = re.compile(r'^\s*[（(]\s*主题干\s*[）)]\s*[\.．。:：]?\s*')

TYPE_ORDER = ['A1', 'A2', 'A3', 'A4', 'B', 'X', 'J']
FOLDER_TYPE = {'A1': 'A1', 'A2': 'A2', 'A3': 'A3', 'A4': 'A4', 'B1': 'B', 'B': 'B', 'X': 'X',
               '简答题': 'J', '大题': 'J', '论述题': 'J', '名词解释': 'J'}
IMG_HASH = {}
for fn in os.listdir(QIMG) if os.path.isdir(QIMG) else []:
    pass

# 图片 URL hash -> 本地文件名（由 scripts/img_map.txt 维护；脚本按 URL 中的 32 位 hash 匹配）
IMG_FILES = {
    '3f828c6d010b6208f17972a49a37ef07': 'qimg/wk1.png',
    'a255dad572cc8d94495d9235d3c14cdd': 'qimg/nk1.png',
    '4e5b261fe062bce9df2f0354f771079d': 'qimg/qk1.png',
    '5e06e48f075b0554ae00404476e3560d': 'qimg/sj1.png',
    '47041166011efcea791f0fcff39efa69': 'qimg/sj2.png',
    '4426239583bb29149416d54f33117df6': 'qimg/sj3.png',
    '69065d74e8fde186d81c4c035d385202': 'qimg/sj4.png',
    '5f7e4ad0b30e8674cf9332e20e767e8a': 'qimg/sj5.png',
}
STATS = {'images': collections.Counter(), 'issues': []}


def clean_text(s):
    if not s:
        return ''
    s = s.replace('\r\n', '\n').replace('\r', '\n').replace('\xa0', ' ')
    for _ in range(2):
        s2 = html.unescape(s)
        if s2 == s:
            break
        s = s2
    s = s.replace('∗∗', '**').replace('\u2217\u2217', '**')
    # 图片：把远程 img 换成本地资源；未知图片去掉 src 保留占位说明
    def repl_img(m):
        tag = m.group(0)
        hm = re.search(r'([0-9a-f]{32})', tag)
        if hm and hm.group(1) in IMG_FILES:
            STATS['images'][IMG_FILES[hm.group(1)]] += 1
            return '<img src="%s" alt="题图"/>' % IMG_FILES[hm.group(1)]
        STATS['issues'].append({'level': 'warn', 'msg': '未映射图片', 'tag': tag[:120]})
        return ''
    s = re.sub(r'<img\b[^>]*>', repl_img, s, flags=re.I)
    lines = [ln.rstrip() for ln in s.split('\n')]
    while lines and not lines[-1].strip():
        lines.pop()
    return '\n'.join(lines).strip()


def parse_txt_file(fp, force_essay=False):
    """解析一个导出 txt。返回 [{num, stem, options, answer, explanation, material_marker, refAnswer}]"""
    raw = open(fp, encoding='utf-8', errors='ignore').read().replace('\r\n', '\n').replace('\r', '\n').replace('\xa0', ' ')
    lines = raw.split('\n')
    starts = []
    expect = 1
    for i, l in enumerate(lines):
        m = HDR.match(l)
        if m and int(m.group(1)) == expect:
            starts.append((i, int(m.group(1)), m.group(2)))
            expect += 1
    if not starts:
        # 兜底：接受第一个编号，然后按 +1 递进
        for i, l in enumerate(lines):
            m = HDR.match(l)
            if m:
                n = int(m.group(1))
                if not starts and n >= 1:
                    starts.append((i, n, m.group(2)))
                elif starts and n == starts[-1][1] + 1:
                    starts.append((i, n, m.group(2)))
    out = []
    for k, (i, num, first) in enumerate(starts):
        end = starts[k + 1][0] if k + 1 < len(starts) else len(lines)
        blk = lines[i:end]
        stem_lines = [first]
        opts = []
        ans = None
        exp_lines = []
        state = 'stem'
        for l in blk[1:]:
            s = l.strip()
            if state == 'expl':
                exp_lines.append(s)
                continue
            ma = ANS.match(l)
            if ma and state in ('stem', 'opt', 'ans') and ans is None:
                ans = ma.group(1).strip()
                state = 'ans'
                continue
            me = EXP.match(l)
            if me and state in ('ans', 'expl'):
                exp_lines.append(me.group(1).strip())
                state = 'expl'
                continue
            if state == 'ans':
                if s:
                    ans = (ans or '') + '\n' + s
                continue
            if state == 'stem':
                mo = OPT.match(l) if not force_essay else None
                if mo and mo.group(1) == 'A':
                    opts.append(mo.group(2).strip())
                    state = 'opt'
                else:
                    stem_lines.append(l)
                continue
            if state == 'opt':
                mo = OPT.match(l)
                expected = chr(65 + len(opts))
                if mo and mo.group(1) == expected:
                    opts.append(mo.group(2).strip())
                elif s:
                    opts[-1] = (opts[-1] + '\n' + s).strip()
                continue
        stem = '\n'.join(stem_lines).strip()
        answer = (ans or '').strip()
        explanation = '\n'.join(exp_lines).strip()
        if force_essay:
            out.append(dict(num=num, stem=stem, options=[], answer='', refAnswer=answer, explanation=explanation,
                            material_marker=None, material_text=None))
            continue
        if len(opts) >= 2:
            out.append(dict(num=num, stem=stem, options=[o.strip() for o in opts], answer=answer,
                            refAnswer=None, explanation=explanation, material_marker=None, material_text=None))
        else:
            # 无选项：按简答/大题处理（外科文件末尾混排的大题）
            out.append(dict(num=num, stem=stem, options=[], answer='', refAnswer=answer,
                            explanation=explanation, material_marker=None, material_text=None))
    return out


def norm_key(s):
    s = re.sub(r'[\s\u3000]+', '', s or '')
    s = s.replace('（', '(').replace('）', ')').replace('？', '?').replace('，', ',').replace('。', '').replace('?', '')
    s = re.sub(r'^[\(（]?主题干[\)）]?|子题干', '', s)
    return s


def lcp_len(a, b):
    n = min(len(a), len(b))
    i = 0
    while i < n and a[i] == b[i]:
        i += 1
    return i


def cut_sentence(s, pos):
    """在 s[:pos] 中找最后一个句末标点，返回其后的下标；找不到返回 0"""
    best = 0
    for i in range(min(pos, len(s)) - 1, -1, -1):
        if s[i] in '。？！?!；;':
            best = i + 1
            break
    return best


def finalize_stems(qs):
    """处理 (主题干)/(子题干) 标记；返回带 marker 信息的题；A3/A4 未标记但连续重复病例的做最长公共前缀拆分（由 group_cases 处理）"""
    for q in qs:
        st = q['stem']
        m = MARK_FULL.match(st)
        if m:
            q['material_text'] = m.group(1).strip()
            q['stem'] = m.group(2).strip()
            q['material_marker'] = 'case'
        else:
            if MARK_SUB.match(st):
                q['stem'] = MARK_SUB.sub('', st, count=1).strip()
            elif MARK_TOP.match(st):
                q['stem'] = MARK_TOP.sub('', st, count=1).strip()
    return qs


def group_case_questions(qs, qtype, tag):
    """为 A3/A4 题目分组共用病例材料：
    1) 显式 (主题干) 标记：连续相同材料归组；
    2) 未标记：相邻题干共享长病例前缀（LCP 裁剪到最后句末标点，长度>=12）则归组并拆分材料与子题干。
    原地修改 q，增加 materialId/materialKind/materialText。"""
    if qtype not in ('A3', 'A4'):
        return
    i = 0
    g = 0
    n = len(qs)
    while i < n:
        q = qs[i]
        if q.get('material_text'):
            mat = q['material_text']
            j = i
            while j + 1 < n and qs[j + 1].get('material_text') == mat:
                j += 1
            if j > i:
                g += 1
                mid = '%s-case%d' % (tag, g)
                for k in range(i, j + 1):
                    qs[k]['materialId'] = mid
                    qs[k]['materialKind'] = 'case'
                    qs[k]['materialText'] = mat
                    qs[k].pop('material_text', None)
            else:
                q.pop('material_text', None)
            i = j + 1
            continue
        # 未标记：尝试和后续题目找公共病例前缀
        if i + 1 < n and not qs[i + 1].get('material_text'):
            a, b = q['stem'], qs[i + 1]['stem']
            L = lcp_len(a, b)
            cut = cut_sentence(a, L)
            if cut >= 12 and a[cut:].strip() and b[cut:].strip():
                mat = a[:cut].strip()
                j = i + 1
                while j + 1 < n and not qs[j + 1].get('material_text') and qs[j + 1]['stem'].startswith(mat):
                    j += 1
                # 至少两题共享该材料
                g += 1
                mid = '%s-case%d' % (tag, g)
                for k in range(i, j + 1):
                    sub = qs[k]['stem'][cut:].strip() if qs[k]['stem'].startswith(mat) else qs[k]['stem']
                    if not sub:
                        sub = qs[k]['stem']
                    qs[k]['stem'] = sub
                    qs[k]['materialId'] = mid
                    qs[k]['materialKind'] = 'case'
                    qs[k]['materialText'] = mat
                i = j + 1
                continue
        i += 1


def group_shared_options(qs, qtype, tag):
    """B 型题：连续且选项完全相同的题目归为共用选项组"""
    if qtype != 'B':
        return
    i = 0
    g = 0
    n = len(qs)
    while i < n:
        j = i
        while j + 1 < n and qs[j + 1]['options'] == qs[i]['options'] and len(qs[i]['options']) >= 2:
            j += 1
        if j > i:
            g += 1
            mid = '%s-share%d' % (tag, g)
            for k in range(i, j + 1):
                qs[k]['materialId'] = mid
                qs[k]['materialKind'] = 'shared'
                qs[k]['sharedOptions'] = list(qs[i]['options'])
        i = j + 1


def make_questions(qs, *, qtype, tag, prefix, chapter, is_essay_file=False):
    """把 parse 结果整理成 BankFileQuestion 列表，处理标记/分组/答案归一化/校验。"""
    # 分类型处理（先处理标记）
    finalize_stems(qs)
    group_case_questions(qs, qtype, tag)
    group_shared_options(qs, qtype, tag)
    out = []
    used = set()
    for idx, q in enumerate(qs, 1):
        stem = q['stem'].strip()
        opts = q.get('options') or []
        ans = (q.get('answer') or '').strip()
        expl = clean_text(q.get('explanation') or '')
        material_id = q.get('materialId')
        if material_id:
            material_id = prefix + '-' + material_id
        # 简答题：无选项（或所在目录为简答/大题）
        is_essay = is_essay_file or (not opts)
        if is_essay:
            if not q.get('refAnswer') and ans and re.fullmatch(r'[A-H]+', ans) and len(ans) <= 2:
                # 可能是异常：无选项但答案像字母；保留为 refAnswer 文本
                pass
            ref = (q.get('refAnswer') if q.get('refAnswer') is not None else ans) or ''
            ref = clean_text(ref)
            is_essay_file_final = True
            rec = dict(no='%s-%03d' % (prefix, q['num']), type=qtype if is_essay_file else '', kind='essay',
                       stem=clean_text(stem), options=[], answer='', refAnswer=ref, explanation=expl,
                       chapter=list(chapter))
            # 简答题的答案有时写在解析中
            if not rec['refAnswer'] and not rec['explanation']:
                STATS['issues'].append({'level': 'error', 'where': prefix + '#%d' % q['num'], 'msg': '简答题缺少参考答案'})
            out.append(rec)
            continue
        # 选择题
        opts = [clean_text(o) for o in opts]
        ans_letters = re.sub(r'[^A-Za-z]', '', ans).upper()
        # 规范化多选答案：去重 + 升序
        seen = []
        for ch in ans_letters:
            if ch not in seen:
                seen.append(ch)
        ans_letters = ''.join(sorted(seen))
        if not ans_letters:
            STATS['issues'].append({'level': 'error', 'where': prefix + '#%d' % q['num'], 'msg': '缺少答案', 'stem': stem[:40]})
            continue
        if any(ord(c) - 65 >= len(opts) for c in ans_letters):
            STATS['issues'].append({'level': 'error', 'where': prefix + '#%d' % q['num'], 'msg': '答案超出选项范围', 'ans': ans_letters, 'n': len(opts), 'stem': stem[:40]})
            continue
        if len(opts) < 4:
            STATS['issues'].append({'level': 'warn', 'where': prefix + '#%d' % q['num'], 'msg': '选项少于4个', 'n': len(opts)})
        qtype_final = qtype
        # X 型题若答案为单字母仍为 X（可能是多选题但答案唯一/多选特殊）
        if qtype_final == 'X' and len(ans_letters) < 2:
            STATS['issues'].append({'level': 'warn', 'where': prefix + '#%d' % q['num'], 'msg': 'X型题答案仅1个字母', 'ans': ans_letters})
        rec = dict(no='%s-%03d' % (prefix, q['num']), type=qtype_final, kind='choice', stem=clean_text(stem),
                   options=opts, answer=ans_letters, explanation=expl)
        rec['chapter'] = list(chapter)
        if material_id:
            rec['materialId'] = material_id
            rec['materialKind'] = q.get('materialKind') or ('case' if q.get('materialText') else 'shared')
            if q.get('materialText'):
                rec['materialText'] = clean_text(q['materialText'])
            if q.get('sharedOptions'):
                rec['sharedOptions'] = [clean_text(o) for o in q['sharedOptions']]
        out.append(rec)
    return out


def read_system_aggregate_rank(base, chapters):
    """用系统级 A1（或 A2）汇总文件里的题目出现顺序给章节目录排序。"""
    rank = {}
    for t in ('A1', 'A2', 'A3'):
        fp = os.path.join(base, t, t + '.txt')
        if not os.path.exists(fp):
            continue
        agg = parse_txt_file(fp)
        pos = {}
        for i, q in enumerate(agg):
            pos.setdefault(norm_key(q['stem']), i)
        for ch in chapters:
            tp = os.path.join(base, ch, t, t + '.txt')
            if not os.path.exists(tp):
                continue
            qs = parse_txt_file(tp)
            vals = [pos[norm_key(x['stem'])] for x in qs if norm_key(x['stem']) in pos]
            if vals:
                rank[ch] = min(vals)
        if rank:
            break
    return rank


def sort_chapters(chapters, base=None):
    if base:
        rank = read_system_aggregate_rank(base, chapters)
        return sorted(chapters, key=lambda c: (0 if '绪论' in c or c.endswith('总论') else 1, rank.get(c, 10 ** 9), chapters.index(c)))
    return chapters


# ----------------------------------------------------------------------------
# 外科学
# ----------------------------------------------------------------------------
def build_waike():
    subject = '外科学'
    src = os.path.join(ROOT, '外科')
    sys_order = ['外科总论', '神经外科疾病', '颈部与乳腺外科疾病', '胸部外科疾病（食管纵膈肺）',
                 '心脏与血管外科疾病', '腹部外科疾病（肝胆阑尾肠消化）', '泌尿外科疾病', '骨科疾病']
    systems = [d for d in sys_order if os.path.isdir(os.path.join(src, d))]
    systems += sorted([d for d in os.listdir(src) if os.path.isdir(os.path.join(src, d)) and d not in systems])
    questions = []
    chapter_order = []
    for si, system in enumerate(systems, 1):
        sysdir = os.path.join(src, system)
        chapters = sorted([d for d in os.listdir(sysdir) if os.path.isdir(os.path.join(sysdir, d))])
        chapters = sorted(chapters, key=lambda c: (0 if ('绪论' in c or c.endswith('总论')) else 1, c))
        for ci, ch in enumerate(chapters, 1):
            fp = os.path.join(sysdir, ch, ch + '.txt')
            if not os.path.exists(fp):
                STATS['issues'].append({'level': 'error', 'where': f'外科/{system}/{ch}', 'msg': '缺少txt'})
                continue
            raw_qs = parse_txt_file(fp)
            tag = 'c%02d' % ((si - 1) * 100 + ci)
            prefix = 'wk-%02d-%02d' % (si, ci)
            qs = make_questions(raw_qs, qtype='', tag=tag, prefix=prefix, chapter=[system, ch])
            questions += qs
            chapter_order.append(' / '.join([system, ch]))
    return dict(format='medexam-bank', version=1, id='builtin-waike', name='外科学', subject=subject,
                description='外科学（外科总论 + 各论，共8篇；题库无题型标记，按原顺序练习）', builtin=True,
                chapterOrder=chapter_order, questions=questions)



NEIKE_ORDER = {
    '呼吸系统疾病': ['绪论', '呼吸总论', '烟草病', '慢性支气管炎和慢阻肺', '支气管哮喘', '支气管扩张症', '肺部感染性疾病',
                     '肺结核', '肺癌', '间质性肺疾病', '肺血栓栓塞', '肺动脉高压和肺源性心脏病', '胸膜疾病',
                     '睡眠呼吸暂停低通气综合征', '急性呼吸窘迫综合征', '呼吸衰竭与呼吸支持', '急性上呼吸道感染和急性气'],
    '循环系统疾病': ['循环总论', '心力衰竭', '心律失常', '心脏骤停，心脏性猝死', '先天性心血管病', '高血压',
                     '动脉粥样硬化和冠状动脉粥样硬化', '心肌疾病', '心脏瓣膜病', '感染性心内膜炎', '心包疾病',
                     '主动脉疾病和周围血管病', '心血管神经症', '肿瘤心脏病'],
    '消化系统疾病': ['总论', '胃食管反流', '胃炎', '消化性溃疡', '炎症性肠病', '结直肠癌', '功能性胃肠病', '慢性腹泻',
                     '便秘', '腹痛', '肝硬化', '肝外胆结石炎症', '胆道系统肿瘤', '胰腺炎', '胰腺癌', '消化道出血',
                     '急性肝衰竭', '原发性肝癌', '药物性肝病', '脂肪性肝病', '自身免疫性肝病', '病毒性肝炎',
                     '肠结核，结核性腹膜炎', '食管癌', '胃癌'],
    '泌尿系统疾病': ['总论', '原发性肾小球疾病', '继发性肾病', '尿路感染', '肾小管疾病', '间质性肾炎', '肾血管疾病',
                     '遗传性肾病', '急性肾损伤', '慢性肾衰竭', '肾脏代替治疗'],
    '血液系统疾病': ['总论', '贫血概述', '缺铁性贫血', '巨幼细胞贫血', '再生障碍性贫血', '溶血性贫血', '白细胞减少和粒细胞缺乏',
                     '骨髓增生异常综合征', '白血病', '淋巴瘤', '多发性骨髓瘤', '紫癜性疾病', '凝血障碍性疾病',
                     '弥散性血管内凝血', '血栓性疾病', '脾功能亢进', '输血和输血反应', '造血干细胞移植', '出血性疾病概述'],
}


def order_neike_chapters(system, chapters):
    if system in NEIKE_ORDER:
        pref = NEIKE_ORDER[system]
        return ([c for c in pref if c in chapters] + sorted([c for c in chapters if c not in pref]))
    # 数字编号章节（内分泌、风湿、理化）按编号排序
    def key(c):
        m = re.match(r'^(\d+)', c)
        return (0, int(m.group(1)), '') if m else (1, 0, c)
    return sorted(chapters, key=key)


# ----------------------------------------------------------------------------
# 内科学
# ----------------------------------------------------------------------------
def build_neike():
    subject = '内科学'
    src = os.path.join(ROOT, '内科学')
    sys_order = ['呼吸系统疾病', '循环系统疾病', '消化系统疾病', '泌尿系统疾病', '血液系统疾病',
                 '内分泌系统疾病', '风湿免疫病', '理化因素所致疾病']
    systems = [d for d in sys_order if os.path.isdir(os.path.join(src, d))]
    systems += sorted([d for d in os.listdir(src) if os.path.isdir(os.path.join(src, d)) and d not in systems])
    AGG = {'A1', 'A2', 'A3', 'A4', 'B1', 'X', '简答题', '大题', '大题-汇总', '简答题-汇总'}
    questions = []
    chapter_order = []
    for si, system in enumerate(systems, 1):
        sysdir = os.path.join(src, system)
        chapters = [d for d in os.listdir(sysdir) if os.path.isdir(os.path.join(sysdir, d)) and d not in AGG]
        chapters = order_neike_chapters(system, chapters)
        chapter_essay_stems = set()
        # 第一遍：章节目录下的题型目录
        for ci, ch in enumerate(chapters, 1):
            chdir = os.path.join(sysdir, ch)
            prefix_base = 'nk-%02d-%02d' % (si, ci)
            tag = 'c%02d' % ((si - 1) * 100 + ci)
            chapter_questions = []
            # 章节目录表：A1,A2,A3,A4,B1,X,J
            subdirs = [d for d in os.listdir(chdir) if os.path.isdir(os.path.join(chdir, d))]
            ordered_sub = []
            for code in ['A1', 'A2', 'A3', 'A4', 'B1', 'X']:
                for d in subdirs:
                    if d.upper() == code and d not in [x[0] for x in ordered_sub]:
                        ordered_sub.append((d, 'B' if code == 'B1' else code))
            for d in subdirs:
                if d in ('简答题', '大题', '论述题', '名词解释'):
                    ordered_sub.append((d, 'J'))
            for tdir, qtype in ordered_sub:
                fp = os.path.join(chdir, tdir, tdir + '.txt')
                if not os.path.exists(fp):
                    cands = [f for f in os.listdir(os.path.join(chdir, tdir)) if f.endswith('.txt')]
                    if not cands:
                        continue
                    fp = os.path.join(chdir, tdir, cands[0])
                raw_qs = parse_txt_file(fp, force_essay=(qtype == 'J'))
                if qtype == 'J':
                    for x in raw_qs:
                        chapter_essay_stems.add(norm_key(x['stem']))
                prefix = '%s-%s' % (prefix_base, qtype)
                qs = make_questions(raw_qs, qtype=qtype, tag=tag + '-' + qtype.lower(), prefix=prefix,
                                    chapter=[system, ch], is_essay_file=(qtype == 'J'))
                if qtype == 'J':
                    # J 型题在题库中 type 记为 J
                    for q in qs:
                        q['type'] = 'J'
                chapter_questions += qs
            # 章节目录下直接放的杂项 txt（未分类）
            for f in os.listdir(chdir):
                if f.endswith('.txt'):
                    raw_qs = parse_txt_file(os.path.join(chdir, f))
                    qs = make_questions(raw_qs, qtype='', tag=tag + '-x', prefix=prefix_base + '-X0',
                                        chapter=[system, ch])
                    for q in qs:
                        q['type'] = ''
                    chapter_questions += qs
            questions += chapter_questions
            if chapter_questions:
                chapter_order.append(' / '.join([system, ch]))
        # 第二遍：系统级大题/简答题汇总（只补充章节目录里没有的题，作为“综合大题”章节）
        agg_essays = []
        for tdir in ('大题', '简答题'):
            fp = os.path.join(sysdir, tdir, tdir + '.txt')
            if not os.path.exists(fp):
                continue
            for q in parse_txt_file(fp, force_essay=True):
                if norm_key(q['stem']) not in chapter_essay_stems:
                    agg_essays.append(q)
        if agg_essays:
            ci = len(chapters) + 1
            prefix = 'nk-%02d-%02d-J' % (si, ci)
            qs = make_questions(agg_essays, qtype='J', tag='c%02d-z' % ((si - 1) * 100 + ci), prefix=prefix,
                                chapter=[system, '综合大题'], is_essay_file=True)
            for q in qs:
                q['type'] = 'J'
            # 重新编号，避免与上面的题号冲突
            for k, q in enumerate(qs, 1):
                q['no'] = '%s-%03d' % (prefix, k)
            questions += qs
            chapter_order.append(' / '.join([system, '综合大题']))
    return dict(format='medexam-bank', version=1, id='builtin-neike', name='内科学', subject=subject,
                description='内科学（8大系统，按教材章节与题型整理）', builtin=True,
                chapterOrder=chapter_order, questions=questions)


# ----------------------------------------------------------------------------
# 全科医学概论 / 神经病学（章节 + 题型目录）
# ----------------------------------------------------------------------------
def build_chaptered(bank_id, name, src_name, num_re, title_fn, desc, extra_types=()):
    src = os.path.join(ROOT, src_name)
    chapters = []
    for d in os.listdir(src):
        p = os.path.join(src, d)
        if not os.path.isdir(p):
            continue
        m = re.match(num_re, d)
        if not m:
            continue
        chapters.append((int(m.group(1)), d))
    chapters.sort()
    questions = []
    chapter_order = []
    for ci, (num, folder) in enumerate(chapters, 1):
        chdir = os.path.join(src, folder)
        title = title_fn(num, folder)
        chapter_questions = []
        for tdir in ['A1', 'A2', 'A3', 'A4', 'B1', 'X', *extra_types]:
            tp = os.path.join(chdir, tdir)
            if not os.path.isdir(tp):
                continue
            qtype = FOLDER_TYPE.get(tdir, '')
            if not qtype:
                continue
            txts = [f for f in os.listdir(tp) if f.endswith('.txt')]
            if not txts:
                continue
            fp = os.path.join(tp, txts[0])
            raw_qs = parse_txt_file(fp, force_essay=(qtype == 'J'))
            prefix = '%s-%02d-%s' % (bank_id.split('-')[-1][:2], ci, qtype)
            qs = make_questions(raw_qs, qtype=qtype, tag='c%02d-%s' % (ci, qtype.lower()), prefix=prefix,
                                chapter=[title], is_essay_file=(qtype == 'J'))
            if qtype == 'J':
                for q in qs:
                    q['type'] = 'J'
            chapter_questions += qs
        if chapter_questions:
            questions += chapter_questions
            chapter_order.append(title)
    return dict(format='medexam-bank', version=1, id=bank_id, name=name, subject=name, description=desc,
                builtin=True, chapterOrder=chapter_order, questions=questions)


def build_quanke():
    return build_chaptered(
        'builtin-quanke', '全科医学概论', '全科医学', r'^第(\d+)章',
        lambda num, folder: '第%d章 %s' % (num, folder.split('章', 1)[1]),
        '全科医学概论（按章节与题型整理）', extra_types=('大题',))


def build_shenjing():
    def title_fn(num, folder):
        rest = folder[len(str(num)):].strip().replace('+', '、')
        return '第%d章 %s' % (num, rest)
    return build_chaptered(
        'builtin-shenjing', '神经病学', '神经病学', r'^(\d+)(?!\d)',
        title_fn, '神经病学（第9版教材章节题库）', extra_types=('简答题',))


def validate(bank):
    qs = bank['questions']
    nos = [q['no'] for q in qs]
    dup = [k for k, v in collections.Counter(nos).items() if v > 1]
    bad = []
    for q in qs:
        if q.get('kind') == 'essay':
            if not q['stem'] or not q.get('refAnswer'):
                bad.append((q['no'], 'essay-missing'))
            if q.get('answer') or q.get('options'):
                bad.append((q['no'], 'essay-has-options'))
        else:
            n = len(q.get('options') or [])
            if not q['stem'] or n < 2 or not re.fullmatch(r'[A-H]+', q.get('answer', '')):
                bad.append((q['no'], 'choice-invalid', n, q.get('answer')))
            elif any(ord(c) - 65 >= n for c in q['answer']):
                bad.append((q['no'], 'answer-oob'))
        if not q.get('chapter'):
            bad.append((q['no'], 'no-chapter'))
    types = collections.Counter(q['type'] or '(未分类)' for q in qs)
    kinds = collections.Counter(q.get('kind', 'choice') for q in qs)
    mats = collections.Counter(q.get('materialKind') for q in qs if q.get('materialId'))
    chapters = collections.Counter(' / '.join(q['chapter']) for q in qs)
    return dict(total=len(qs), dup=dup[:10], bad=bad[:20], badCount=len(bad), types=dict(types), kinds=dict(kinds),
                materials=dict(mats), chapterCount=len(chapters),
                chapters={k: chapters[k] for k in bank.get('chapterOrder', list(chapters)) if k in chapters},
                topChapters=chapters.most_common(8))


def emit(bank):
    fname = bank['id'].replace('builtin-', '') + '.json'
    path = os.path.join(OUTDIR, fname)
    raw = json.dumps(bank, ensure_ascii=False, separators=(',', ':'))
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(raw)
    return path, len(raw.encode('utf-8'))


def main():
    builders = [('waike', build_waike), ('neike', build_neike), ('quanke', build_quanke), ('shenjing', build_shenjing)]
    report = {}
    for key, fn in builders:
        bank = fn()
        rep = validate(bank)
        path, size = emit(bank)
        rep['file'] = os.path.relpath(path, PROJECT).replace('\\', '/')
        rep['bytes'] = size
        report[key] = rep
        print('==', bank['name'], '总题数', rep['total'], '字节', size, '章节', rep['chapterCount'])
        print('   题型', rep['types'], '类型', rep['kinds'], '共用组', rep['materials'])
        print('   重复编号', len(rep['dup']), '校验问题', rep['badCount'], rep['bad'][:3])
        print('   章节数(有题)', len(rep['chapters']), '前5', list(rep['chapters'].items())[:5])
    print('汇总', {k: v['total'] for k, v in report.items()}, '总题数', sum(v['total'] for v in report.values()))
    print('图片替换', dict(STATS['images']))
    errs = [x for x in STATS['issues'] if x.get('level') == 'error']
    print('全局问题 error', len(errs), errs[:8])
    with open(os.path.join(PROJECT, 'docs', 'bank_report.json'), 'w', encoding='utf-8') as f:
        json.dump({'banks': report, 'issues': STATS['issues'][:200]}, f, ensure_ascii=False, indent=1)
    # 写 manifest 供 App 内置题库列表使用
    manifest = []
    for key, rep in report.items():
        bank_id = 'builtin-' + key
        # re-read tiny meta from file
        bank = json.load(open(os.path.join(PROJECT, rep['file']), encoding='utf-8'))
        manifest.append(dict(id=bank_id, name=bank['name'], subject=bank['subject'], description=bank['description'],
                             count=rep['total'], file=os.path.basename(rep['file'])))
    with open(os.path.join(OUTDIR, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
