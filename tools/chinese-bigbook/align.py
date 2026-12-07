#!/usr/bin/env python3
"""Align Chinese verses to live Thai songs. usage: align.py 1-10  -> writes out/N.json and prints a report."""
import sys,json,os,re,subprocess,urllib.request
S=os.path.dirname(os.path.abspath(__file__))
P='sb_publishable_iRpQjoext0BgPQXifwwgnw_kCnjFonX'
a,b=map(int,sys.argv[1].split('-'))
u=f'https://vlpuvaofbzdawgjjpgfu.supabase.co/rest/v1/songs?select=number,title_th,content&category=eq.lem-yai&deleted_at=is.null&number=gte.{a}&number=lte.{b}'
live={r['number']:r for r in json.load(urllib.request.urlopen(urllib.request.Request(u,headers={'apikey':P,'Authorization':'Bearer '+P})))}
LET=re.compile(r'[A-Za-z฀-๿]')
os.makedirs(f'{S}/out',exist_ok=True)

def greedy(L, arr, LET):
    """Deal lines to verses round-robin by the Thai counts; overflow and leftovers form the chorus."""
    vs=[];ch=None
    for i,e in enumerate(arr):
        n=len([1 for x in e['syllables'] if x and LET.search(x)]); lab=e.get('label') or ''
        if 'รับ' in lab or 'สร้อย' in lab:
            if ch is not None and ch!=n: return None
            ch=n
        else: vs.append([i,n,[]])
    lines=[l for l in L if l!='CHORUS']
    lines=[[t for t in l if t!='CHORUS_SPLIT'] for l in lines]
    chorus=[];cur=0
    for l in lines:
        act=[k for k in range(len(vs)) if len(vs[k][2])<vs[k][1]]
        if not act: chorus+=l; continue
        k=next((k for k in act if k>=cur), act[0])
        need=vs[k][1]-len(vs[k][2])
        vs[k][2]+=l[:need]; chorus+=l[need:]
        cur=k+1 if k+1<len(vs) else 0
        if not [x for x in act if x>k]: cur=0
    if any(len(v[2])!=v[1] for v in vs): return None
    if (ch or 0)!=len(chorus): return None
    out=[{'i':v[0],'zh':v[2]} for v in vs]
    if ch: out+=[{'i':i,'zh':chorus} for i,e in enumerate(arr) if 'รับ' in (e.get('label') or '') or 'สร้อย' in (e.get('label') or '')]
    return sorted(out,key=lambda e:e['i'])
for n in range(a,b+1):
  try:
      d=json.loads(subprocess.run([sys.executable,f'{S}/parse.py',str(n)],capture_output=True,text=True).stdout)
      V=max(1,d['verse_marks']); L=d['lines']
      pre=[]
      # a chorus that starts in the middle of a verse line: finish that row block, then the chorus
      sp=[j for j,l in enumerate(L) if l!='CHORUS' and 'CHORUS_SPLIT' in l]
      if sp and 'CHORUS' not in L:
          j=sp[0]; l=L[j]; c=l.index('CHORUS_SPLIT')
          start=(j//V)*V; end=start+V
          pre=l[c+1:]; L=L[:j]+[l[:c]]+L[j+1:end]+['CHORUS']+([pre] if pre else [])+L[end:]
      k=L.index('CHORUS') if 'CHORUS' in L else len(L)
      vl=[l for l in L[:k]]; CL=L[k+1:]; cl=[x for l in CL for x in l]
      clA=[x for l in CL[0::2] for x in l]; clB=[x for l in CL[1::2] for x in l]
      if len(vl)%V:
        g=greedy(L,live[n]['content']['arrangement'],LET)
        if g: json.dump({'n':n,'title_zh':'','entries':g,'issues':[],'how':'greedy'},open(f'{S}/out/{n}.json','w'),ensure_ascii=False); print(n,'greedy ok | ตรงหมด'); continue
        print(n,'ROWS NOT DIVISIBLE',len(vl),V); json.dump({'n':n,'entries':[],'issues':['rows']},open(f'{S}/out/{n}.json','w')); continue
      verses=[[x for r in range(len(vl)//V) for x in vl[r*V+v]] for v in range(V)]
      arr=live[n]['content']['arrangement']
      entries=[];issues=[];vi=0
      for i,e in enumerate(arr):
          idx=[j for j,x in enumerate(e['syllables']) if x and LET.search(x)]
          lab=e.get('label') or ''
          if 'รับ' in lab or 'สร้อย' in lab:
              src=cl; name='chorus'
              if len(cl)!=len(idx) and len(clA)==len(idx)==len(clB): src=clB if '(' in lab else clA; name='chorusB' if '(' in lab else 'chorusA'
          else:
              src=verses[vi] if vi<len(verses) else None; name=f'v{vi+1}'; vi+=1
          if src is None: issues.append(f'{lab or i}: no Chinese verse'); continue
          if len(src)!=len(idx): issues.append(f'{lab or "ข้อ1"}({name}): thai {len(idx)} zh {len(src)}'); continue
          entries.append({'i':i,'zh':src})
      if vi!=len(verses): issues.append(f'thai verses {vi} zh verses {len(verses)}')
      if issues:
        g=greedy(L,arr,LET)
        if g: entries,issues=g,[]
      json.dump({'n':n,'title_zh':re.sub(r'^\d+','',d['title'] or ''),'entries':entries,'issues':issues},open(f'{S}/out/{n}.json','w'),ensure_ascii=False)
      print(n,live[n]['title_th'][:30],'| ok',len(entries),'of',len(arr),'|',issues or 'ตรงหมด')
  except Exception as ex:
    json.dump({'n':n,'entries':[],'issues':['parse error '+type(ex).__name__]},open(f'{S}/out/{n}.json','w'),ensure_ascii=False); print(n,'PARSE ERROR',type(ex).__name__)
