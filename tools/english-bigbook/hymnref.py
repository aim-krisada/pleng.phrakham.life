#!/usr/bin/env python3
"""Set อ. numbers on big-book songs from the CSV via import_set_hymn_ref. --go to send; else dry run."""
import csv,json,os,sys,urllib.request
S=os.path.dirname(os.path.abspath(__file__))
env={}
for l in open(os.path.expanduser('~/OneDrive/4 Personal/claude/.env'),encoding='utf-8'):
    if '=' in l and not l.lstrip().startswith('#'):
        k,v=l.split('=',1); env[k.strip()]=v.strip().strip('"').strip("'")
KEY=env['PLENG_IMPORT_KEY'].strip(); PUB='sb_publishable_iRpQjoext0BgPQXifwwgnw_kCnjFonX'
BASE='https://vlpuvaofbzdawgjjpgfu.supabase.co/rest/v1/'
go='--go' in sys.argv
want={int(r[0]):int(r[1]) for r in list(csv.reader(open(f'{S}/เลขอังกฤษ-เล่มใหญ่.csv',encoding='utf-8-sig')))[1:] if r[1].strip().isdigit()}
live={}
for off in (0,1000):
    u=BASE+f'songs?select=id,number,book_refs,content->bookRefs&category=eq.lem-yai&deleted_at=is.null&order=number&offset={off}&limit=1000'
    for r in json.load(urllib.request.urlopen(urllib.request.Request(u,headers={'apikey':PUB,'Authorization':'Bearer '+PUB}))): live[r['number']]=r
def has(r,no):
    refs=r['bookRefs'] if isinstance(r['bookRefs'],list) else (r['book_refs'] or [])
    return [x.get('no') for x in refs if x.get('book')=='อ']==[no]
todo=[n for n in sorted(want) if n in live and not has(live[n],want[n])]
missing=[n for n in want if n not in live]
sent=0;err=[]
for n in todo if go else []:
    body={'p_key':KEY,'p_song_id':live[n]['id'],'p_no':want[n]}
    try:
        urllib.request.urlopen(urllib.request.Request(BASE+'rpc/import_set_hymn_ref',data=json.dumps(body).encode(),headers={'apikey':PUB,'Authorization':'Bearer '+PUB,'Content-Type':'application/json'},method='POST')); sent+=1
    except urllib.error.HTTPError as ex:
        err.append((n,ex.read().decode()[:160]))
        if len(err)>3: break
print('numbers',len(want),'need',len(todo),'not on site',missing,'sent',sent,'errors',err[:3])
