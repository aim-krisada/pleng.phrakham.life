#!/usr/bin/env python3
"""Set content.titles.zh = the first Chinese line, for every song with Chinese words (needs db/025).
Reads the song list from the site's catalog.json on GitHub (no Supabase egress), plus only the songs
changed after that file from Supabase. Dry run unless --go. --limit N sends at most N."""
import json,re,sys,os,urllib.request,urllib.parse,copy
env={}
for l in open(os.path.expanduser('~/OneDrive/4 Personal/claude/.env'),encoding='utf-8'):
    if '=' in l and not l.lstrip().startswith('#'):
        k,v=l.split('=',1); env[k.strip()]=v.strip().strip('"').strip("'")
KEY=env['PLENG_IMPORT_KEY'].strip(); PUB='sb_publishable_iRpQjoext0BgPQXifwwgnw_kCnjFonX'
BASE='https://vlpuvaofbzdawgjjpgfu.supabase.co/rest/v1/'
H={'apikey':PUB,'Authorization':'Bearer '+PUB}
go='--go' in sys.argv
lim=int(sys.argv[sys.argv.index('--limit')+1]) if '--limit' in sys.argv else 10**9
cat=json.load(urllib.request.urlopen('https://pleng.phrakham.life/catalog.json'))
rows={r['id']:r for r in cat['rows']}
u=BASE+'songs?select=id,number,category,content,title_en&deleted_at=is.null&updated_at=gt.'+urllib.parse.quote(cat['at'])
for r in json.load(urllib.request.urlopen(urllib.request.Request(u,headers=H))): rows[r['id']]=r
PUNCT=re.compile(r'[，,。．.；;！!？?、：:]')
def first_line(c):
    for ar in c.get('arrangement') or []:
        zh=(ar.get('lyrics') or {}).get('zh')
        if not zh or not any(x for x in zh): continue
        out=''
        for t in zh:
            if not t: continue
            t=t.replace('‿','').strip()
            t=t.strip('“”「」『』"\'')
            m=PUNCT.search(t)
            if m:
                if len(out)+m.start()>=4: return out+t[:m.start()]
                out+=t[:m.start()]+'，'; continue  # a very short phrase (主啊，) takes the next one too
            out+=t
            if len(out)>=14: return out
        return out.rstrip('，')
    return ''
todo=[]
for r in sorted(rows.values(),key=lambda r:(r.get('category') or '',r.get('number') or 0)):
    c=r['content'] or {}
    t=first_line(c)
    if not t: continue
    if (c.get('titles') or {}).get('zh')==t: continue
    todo.append((r,t))
print('songs to set:',len(todo))
for r,t in todo[:12]+todo[-3:]: print(' ',r.get('category'),r.get('number'),t)
lens=sorted(len(t) for _,t in todo); print('length min/median/max',lens[0] if lens else 0,lens[len(lens)//2] if lens else 0,lens[-1] if lens else 0)
if not go: sys.exit()
sent=0;err=[]
for r,t in todo[:lim]:
    c=copy.deepcopy(r['content']); c.setdefault('titles',{})['zh']=t
    body={'p_key':KEY,'p_song_id':r['id'],'p_content':c,'p_title_en':r.get('title_en')}
    try:
        urllib.request.urlopen(urllib.request.Request(BASE+'rpc/import_publish_langs',data=json.dumps(body).encode(),headers={**H,'Content-Type':'application/json'},method='POST')); sent+=1
    except urllib.error.HTTPError as ex:
        err.append((r.get('number'),ex.read().decode()[:160]))
        if 'publish limit' in err[-1][1]: break
print('sent',sent,'errors',len(err),err[:5])
