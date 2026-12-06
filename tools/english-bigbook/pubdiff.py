#!/usr/bin/env python3
"""Publish every song (sup + hy) whose live English differs from out/N.json.  --go to send; else dry run."""
import json,re,sys,os,urllib.request,copy,subprocess
S=os.path.dirname(os.path.abspath(__file__))
env={}
for l in open(os.path.expanduser('~/OneDrive/4 Personal/claude/.env'),encoding='utf-8'):
    if '=' in l and not l.lstrip().startswith('#'):
        k,v=l.split('=',1); env[k.strip()]=v.strip().strip('"').strip("'")
KEY=env['PLENG_IMPORT_KEY']; PUB='sb_publishable_iRpQjoext0BgPQXifwwgnw_kCnjFonX'
BASE='https://vlpuvaofbzdawgjjpgfu.supabase.co/rest/v1/'
LET=re.compile(r'[A-Za-z฀-๿]')
go='--go' in sys.argv
want={}
for d in ('sup','hy'):
    for f in os.listdir(f'{S}/{d}/out'):
        o=json.load(open(f'{S}/{d}/out/{f}')); n=int(f[:-5])
        if not o['entries']: continue
        if n in want and d=='hy': continue   # Supplement wins where both exist
        want[n]=(d,o)
nums=sorted(want); live={}
for i in range(0,len(nums),150):
    ch=nums[i:i+150]
    u=BASE+f'songs?select=id,number,content,title_en&category=eq.lem-yai&deleted_at=is.null&number=in.({",".join(map(str,ch))})'
    for r in json.load(urllib.request.urlopen(urllib.request.Request(u,headers={'apikey':PUB,'Authorization':'Bearer '+PUB}))): live[r['number']]=r
todo=[];sent=0;err=[]
for n in nums:
    d,o=want[n]
    if subprocess.run([sys.executable,f'{S}/{d}/check.py',str(n)],capture_output=True).returncode: err.append((n,'check')); continue
    s=live[n]; c=copy.deepcopy(s['content'])
    for a in c['arrangement']:
        if isinstance(a.get('lyrics'),dict): a['lyrics'].pop('en',None)
        if a.get('lyrics')=={}: a.pop('lyrics')
    for e in o['entries']:
        a=c['arrangement'][e['i']]; syl=a['syllables']
        idx=[k for k,x in enumerate(syl) if x and LET.search(x)]
        en=['']*len(syl)
        for k,x in zip(idx,e['en']): en[k]=x
        a.setdefault('lyrics',{})['en']=en
    title=s['title_en'] or o['title_en']
    if c==s['content'] and title==s['title_en']: continue
    todo.append(n)
    if not go: continue
    body={'p_key':KEY,'p_song_id':s['id'],'p_content':c,'p_title_en':title}
    try:
        urllib.request.urlopen(urllib.request.Request(BASE+'rpc/import_publish_langs',data=json.dumps(body).encode(),headers={'apikey':PUB,'Authorization':'Bearer '+PUB,'Content-Type':'application/json'},method='POST')); sent+=1
    except urllib.error.HTTPError as ex:
        m=ex.read().decode()[:160]; err.append((n,m))
        if 'limit' in m: break
print('need publish',len(todo),'sent',sent,'errors',len(err),err[:3])
