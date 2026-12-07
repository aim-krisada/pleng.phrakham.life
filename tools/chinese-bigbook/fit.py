#!/usr/bin/env python3
"""Second pass for songs align.py could not match exactly (พี่เอม 7 ธ.ค. 2569: like the English —
too many → two characters on one note, too few → hold, missing verses are fine).
usage: fit.py N...  -> rewrites out/N.json with how='fit' and the entries that could be placed."""
import sys,json,os,re,subprocess,urllib.request
S=os.path.dirname(os.path.abspath(__file__))
P='sb_publishable_iRpQjoext0BgPQXifwwgnw_kCnjFonX'
LET=re.compile(r'[A-Za-z฀-๿]')
PUNC=re.compile(r'[，。、；：！？,.;:!?─—…」』）)]$')
MAXD=4
nums=[int(x) for x in sys.argv[1:]]
u=f'https://vlpuvaofbzdawgjjpgfu.supabase.co/rest/v1/songs?select=number,content&category=eq.lem-yai&deleted_at=is.null&number=in.({",".join(map(str,nums))})'
live={r['number']:r for r in json.load(urllib.request.urlopen(urllib.request.Request(u,headers={'apikey':P,'Authorization':'Bearer '+P})))}
def phrases(toks):
    out=[[]]
    for t in toks:
        out[-1].append(t)
        if PUNC.search(t): out.append([])
    return [p for p in out if p]
def fit(toks,n,thai=None):
    d=len(toks)-n
    if d==0: return list(toks)
    # the Thai repeats a stretch the Chinese prints once: find it and repeat the Chinese there
    if d<0 and thai:
        m=-d
        for q in range(m,len(thai)-m+1):
            if thai[q-m:q]==thai[q:q+m] and q<=len(toks):
                t=list(toks[:q])+list(toks[q-m:q])+list(toks[q:])
                if len(t)==n: return t
    if abs(d)>MAXD: return None
    if d<0:   # too few: the last characters hold over the spare notes (empty slots)
        return list(toks)+['']*(-d)
    ph=phrases(toks)
    order=sorted(range(len(ph)),key=lambda i:-len(ph[i]))
    k=0
    while d>0:
        i=order[k%len(order)]; p=ph[i]
        j=next((j for j in range(len(p)-1) if '‿' not in p[j] and '‿' not in p[j+1]),None)
        if j is None: k+=1; continue
        p[j:j+2]=[p[j]+'‿'+p[j+1]]; d-=1; k+=1
    return [t for p in ph for t in p]
for n in nums:
    d=json.loads(subprocess.run([sys.executable,f'{S}/parse.py',str(n)],capture_output=True,text=True).stdout)
    V=max(1,d['verse_marks']); L=d['lines']
    sp=[j for j,l in enumerate(L) if l!='CHORUS' and 'CHORUS_SPLIT' in l]
    if sp and 'CHORUS' not in L:
        j=sp[0]; l=L[j]; c=l.index('CHORUS_SPLIT'); start=(j//V)*V; end=start+V
        pre=l[c+1:]; L=L[:j]+[l[:c]]+L[j+1:end]+['CHORUS']+([pre] if pre else [])+L[end:]
    L=[[t for t in l if t!='CHORUS_SPLIT'] if l!='CHORUS' else l for l in L]
    k=L.index('CHORUS') if 'CHORUS' in L else len(L)
    vl=L[:k]; CL=L[k+1:]
    rows=len(vl)//V if len(vl)%V==0 else None
    verses=[[x for l in vl[v::V] for x in l] for v in range(V)]
    arr=live[n]['content']['arrangement']
    chs=[i for i,e in enumerate(arr) if re.search(r'รับ|สร้อย',e.get('label') or '')]
    cl=[x for l in CL for x in l]
    # a chorus printed once per verse: split into as many versions as the Thai has choruses
    variants=None
    if chs and CL:
        m=len(chs)
        if m>1 and len(CL)%m==0: variants=[[x for l in CL[j::m] for x in l] for j in range(m)]
    entries=[];notes=[];vi=0;ci=0
    for i,e in enumerate(arr):
        thai=[x for x in e['syllables'] if x and LET.search(x)]
        nslot=len(thai)
        if i in chs:
            src=variants[ci] if variants and fit(variants[ci],nslot,thai) is not None else cl; ci+=1; name=f'chorus{ci}'
        else:
            src=verses[vi] if vi<len(verses) else None; vi+=1; name=f'v{vi}'
        if not src: notes.append(f'{name}: none'); continue
        f=fit(src,nslot,thai)
        if f is None: notes.append(f'{name}: thai {nslot} zh {len(src)}'); continue
        if len(src)!=nslot: notes.append(f'{name}: fitted {len(src)}→{nslot}')
        entries.append({'i':i,'zh':f})
    ok=len(entries)
    json.dump({'n':n,'entries':entries,'issues':[] if ok else ['nothing placed'],'how':'fit','notes':notes},open(f'{S}/out/{n}.json','w'),ensure_ascii=False)
    print(n,f'placed {ok}/{len(arr)}',notes[:4])
