#!/usr/bin/env python3
"""Read Chinese verses of one song from the big-book PDF. usage: parse.py N  -> JSON {title, verses:[[chars]], chorus?}"""
import sys,re,subprocess,json,html
N=int(sys.argv[1]); PDF=sys.argv[2] if len(sys.argv)>2 else __file__.rsplit('/',1)[0]+'/src/big-zh.pdf'
toc=subprocess.run(['pdftotext','-f','1','-l','16',PDF,'-'],capture_output=True,text=True).stdout
pages={int(m[1]):int(m[2]) for m in re.finditer(r'^(\d{3}) .*?(\d+)\s*$',toc,re.M)}
def find(n):
    if n in pages: return pages[n]+1
    prev=max(k for k in pages if k<n); q=pages[prev]+1
    for pg in range(q, q+6):
        t=subprocess.run(['pdftotext','-f',str(pg),'-l',str(pg),PDF,'-'],capture_output=True,text=True).stdout
        if re.search(r'^\s*%03d\s'%n,t,re.M): return pg
    raise KeyError(n)
p0=find(N)
try: p1=find(N+1)
except Exception: p1=p0+1
x=subprocess.run(['pdftotext','-bbox','-f',str(p0),'-l',str(max(p0,p1-1)),PDF,'-'],capture_output=True,text=True).stdout
CJK=re.compile(r'[㐀-鿿]')
PUN='，。、；：！？,.;:!?─—…「」『』（）()'
words=[];page=0
for m in re.finditer(r'<page|<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">(.*?)</word>',x):
    if m[0]=='<page': page+=1; continue
    words.append((page,float(m[2]),float(m[1]),html.unescape(m[4])))
# rows by (page, y)
rows={}
for pg,y,xx,w in words:
    key=None
    for k in rows:
        if k[0]==pg and abs(k[1]-y)<6: key=k;break
    rows.setdefault(key or (pg,y),[]).append((xx,w))
lines=[]
for k in sorted(rows):
    ws=[w for _,w in sorted(rows[k])]
    txt=''.join(ws)
    if not CJK.search(txt): lines.append(('other',txt)); continue
    lines.append(('cjk',ws))
title=None
out=[]
for kind,v in lines:
    if kind=='cjk' and title is None and re.match(r'\d{3}',''.join(v)): title=''.join(v); continue
    if kind=='cjk':
        ws=list(v)
        if ws: ws[0]=re.sub(r'^[(（]?([一二三四五六七八九十]+|\d{1,2}|副)[)、.．）]','',ws[0])
        if ''.join(v).startswith('副)'): out.append('CHORUS')
        if re.fullmatch(r'[(（]?[一二三四五六七八九十\d]+[)、.．）]?',''.join(ws)): continue
        toks=[]
        for w in ws:
            for ch in w:
                if CJK.search(ch): toks.append(ch)
                elif ch in PUN and toks: toks[-1]+=ch
        toks=[t for t in toks if t not in ('調同','同調')]
        if re.search(r'此首|可用|調）|調\)|首調|同調|另調',''.join(toks)): continue
        if re.search(r'節[。，]?$',''.join(toks)) and re.search(r'[至並]',''.join(toks)): continue
        if re.fullmatch(r'[調同詩歌第首\d]*',''.join(toks)) and len(toks)<=3: continue
        cut=[i for i,t in enumerate(toks) if t.rstrip(')）') in ('副','(副','（副')]
        if cut:
            i=cut[0]; before=toks[:i]; after=toks[i+1:]
            if before and before[-1].endswith(('(','（')): before[-1]=before[-1].rstrip('(（')
            if before: out.append(before+['CHORUS_SPLIT']+after)
            else:
                if 'CHORUS' not in out: out.append('CHORUS')
                if after: out.append(after)
            continue
        if toks: out.append(toks)
nv=len(set(re.findall(r'^\s*[(（]?([一二三四五六七八九十]+|\d{1,2})[)、．）]',subprocess.run(['pdftotext','-f',str(p0),'-l',str(max(p0,p1-1)),PDF,'-'],capture_output=True,text=True).stdout,re.M)))
print(json.dumps({'n':N,'title':title,'verse_marks':nv,'lines':out},ensure_ascii=False))
