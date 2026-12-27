# -*- coding: utf-8 -*-
import os,re,sys,json,glob,collections
sys.stdout.reconfigure(encoding='utf-8')
HDR=re.compile(r'^\s*(\d+)\s*[\.、．]\s*(.*)$')
OPT=re.compile(r'^\s*([A-F])\s*[\.、．:：]\s*(.*)$')
ANS=re.compile(r'^\s*答案\s*[：:]\s*(.*)$')
EXP=re.compile(r'^\s*解析\s*[：:]\s*(.*)$')

def parse_file(fp, kind):
    raw=open(fp,encoding='utf-8',errors='ignore').read().replace('\r\n','\n').replace('\xa0',' ')
    lines=raw.split('\n')
    # find starts: sequential numbering
    starts=[]; expect=1
    for i,l in enumerate(lines):
        m=HDR.match(l)
        if m and int(m.group(1))==expect and (expect>1 or True):
            # avoid option-like lines
            starts.append((i,int(m.group(1)),m.group(2)))
            expect+=1
    qs=[]
    for k,(i,num,first) in enumerate(starts):
        end=starts[k+1][0] if k+1<len(starts) else len(lines)
        blk=lines[i:end]
        # header first line content after number
        stem_lines=[first]
        opts=[]; ans=None; exp_lines=[]; state='stem'
        for l in blk[1:]:
            s=l.strip()
            if state in ('stem','opt'):
                ma=ANS.match(l)
                if ma:
                    ans=ma.group(1).strip(); state='ans'; continue
                mo=OPT.match(l)
                if mo and state in ('stem','opt'):
                    # option start only if letter is next expected or any and we already in opt/after stem
                    opts.append(mo.group(2).strip()); state='opt'; last_opt=True; continue
                me=EXP.match(l)
            if state=='ans':
                me=EXP.match(l)
                if me:
                    exp_lines.append(me.group(1).strip()); state='expl'; continue
                # continuation of answer
                if ans is not None: ans+='\n'+s
                continue
            if state=='expl':
                exp_lines.append(s); continue
            if state=='stem':
                stem_lines.append(s)
            elif state=='opt':
                if s: opts[-1]=(opts[-1]+'\n'+s).strip()
        # First header: if first line included option? no
        stem='\n'.join([x for x in stem_lines]).strip()
        exp='\n'.join(exp_lines).strip()
        qs.append(dict(num=num,stem=stem,options=opts,answer=ans,expl=exp))
    return qs

if __name__=='__main__':
    # 外科 all files
    for subj in ['外科']:
        files=sorted(glob.glob(subj+'/**/*.txt',recursive=True))
        tot=collections.Counter(); issues=[]
        for fp in files:
            qs=parse_file(fp,'choice')
            tot['q']+=len(qs)
            for q in qs:
                n=len(q['options'])
                tot['opt%d'%n]+=1
                if not q['answer']: issues.append((fp,q['num'],'no_ans'))
                elif not re.fullmatch(r'[A-F]+',q['answer']): issues.append((fp,q['num'],'bad_ans',q['answer'][:30]))
                elif any(ord(c)-65>=n for c in q['answer']): issues.append((fp,q['num'],'ans_oob',q['answer'],n))
                if n<4: issues.append((fp,q['num'],'opts<4',n,q['stem'][:30]))
                if not q['expl']: tot['no_exp']+=1
                if '(' in q['stem'][:20] and '题干' in q['stem'][:20]: tot['marker']+=1
        print(subj,dict(tot)); print('issues',len(issues)); [print('  ',x) for x in issues[:25]]
