#!/usr/bin/env python3
"""Publish Chinese words from out/N.json for songs in range A-B (only songs with no issues). --go to send; else dry run."""
import json,re,sys,os,urllib.request,copy
S=os.path.dirname(os.path.abspath(__file__))
env={}
for l in open(os.path.expanduser('~/OneDrive/4 Personal/claude/.env'),encoding='utf-8'):
    if '=' in l and not l.lstrip().startswith('#'):
        k,v=l.split('=',1); env[k.strip()]=v.strip().strip('"').strip("'")
KEY=env['PLENG_IMPORT_KEY'].strip(); PUB='sb_publishable_iRpQjoext0BgPQXifwwgnw_kCnjFonX'
BASE='https://vlpuvaofbzdawgjjpgfu.supabase.co/rest/v1/'
LET=re.compile(r'[A-Za-z฀-๿]')
a,b=map(int,sys.argv[1].split('-')); go='--go' in sys.argv
u=BASE+f'songs?select=id,number,content,title_en&category=eq.lem-yai&deleted_at=is.null&number=gte.{a}&number=lte.{b}'
live={r['number']:r for r in json.load(urllib.request.urlopen(urllib.request.Request(u,headers={'apikey':PUB,'Authorization':'Bearer '+PUB})))}
todo=[];sent=0;err=[];skip=[]
for n in range(a,b+1):
    o=json.load(open(f'{S}/out/{n}.json'))
    if o['issues'] or not o['entries']: skip.append(n); continue
    s=live[n]; c=copy.deepcopy(s['content'])
    for e in o['entries']:
        ar=c['arrangement'][e['i']]; syl=ar['syllables']
        idx=[k for k,x in enumerate(syl) if x and LET.search(x)]
        assert len(idx)==len(e['zh'])
        zh=['']*len(syl)
        for k,x in zip(idx,e['zh']): zh[k]=x
        ar.setdefault('lyrics',{})['zh']=zh
    if c==s['content']: continue
    todo.append(n)
    if not go: continue
    body={'p_key':KEY,'p_song_id':s['id'],'p_content':c,'p_title_en':s['title_en']}
    try:
        urllib.request.urlopen(urllib.request.Request(BASE+'rpc/import_publish_langs',data=json.dumps(body).encode(),headers={'apikey':PUB,'Authorization':'Bearer '+PUB,'Content-Type':'application/json'},method='POST')); sent+=1
    except urllib.error.HTTPError as ex: err.append((n,ex.read().decode()[:200]))
print('need',todo,'skipped',skip,'sent',sent,'errors',err)
