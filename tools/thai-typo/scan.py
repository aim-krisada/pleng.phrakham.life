# ไล่หาคำไทยพิมพ์ผิดทั้ง 3 เล่ม (ใช้ครั้งแรก 10 ธ.ค. 2569 · เจอแล้วแก้ 17 เพลง)
#
#   curl -s https://pleng.phrakham.life/catalog.json -o cat.json   # ⛔ ไม่ดึงจาก Supabase (โควตาส่งออก)
#   python3 tools/thai-typo/scan.py cat.json > flags.txt
#
# จับ 3 แบบ ⇒ RULE ตัวอักษรเรียงผิดกฎ (เช่น ไม้โทหลังสระอำ "นำ้" · นิคหิต "นํ้า" · พยางค์ขึ้นต้นด้วยสระ "พร|ะองค์" · เ สองตัว "เเข็ง")
#             SWAP ตัวอักษรชุดเดียวกับคำที่พบบ่อยแต่สลับที่ · NEAR ต่างจากคำที่พบบ่อยตัวเดียว
# ⚠️ ผลคือ "น่าสงสัย" ไม่ใช่ "ผิดแน่" ⇒ คนหรือ AI ต้องอ่านบริบททีละคำก่อนแก้ (NEAR ส่วนใหญ่ถูกอยู่แล้ว)
# ⚠️ คำที่สะกดถูกแต่ใช้ผิดความหมาย จับไม่ได้
# แก้ขึ้นเว็บ ⇒ tools/fix-thai.mjs (แก้ได้แค่ตัวอักษรในพยางค์เดิม) · คำที่ไม่แน่ใจ ⇒ tools/import-draft.mjs ส่งให้พี่เปาตรวจ
import json,re,collections,sys
rows=json.load(open(sys.argv[1]))['rows']
TH=re.compile(r'[ก-๛]+')
UP='ัิีึื็'; TONE='่้๊๋'; LOW='ฺุู'; LEAD='เแโใไ'
CONS=''.join(chr(c) for c in range(0x0e01,0x0e2f))
bad=[ (re.compile('ำ['+TONE+']'),'tone after sara-am'),
      (re.compile('['+TONE+'์]['+UP+LOW+']'),'vowel after tone/karan'),
      (re.compile('['+TONE+']['+TONE+'์]'),'two marks'),
      (re.compile('['+UP+']['+UP+']'),'two upper vowels'),
      (re.compile('['+LOW+']['+LOW+']'),'two lower vowels'),
      (re.compile('['+LEAD+']$'),'lead vowel at end'),
      (re.compile('^['+UP+LOW+TONE+'์ำะา]'),'starts with mark'),
      (re.compile('['+LEAD+']['+LEAD+']'),'two lead vowels'),
      (re.compile('ํ|ฺ'),'rare char')]
freq=collections.Counter(); where=collections.defaultdict(list)
for r in rows:
    for k,a in enumerate(r['content'].get('arrangement',[])):
        for s in a['syllables']:
            for w in TH.findall(s or ''):
                freq[w]+=1
                if len(where[w])<3: where[w].append((r['category'],r['number'],r['title_th'][:30],k))
def dl(a,b):
    d=[[0]*(len(b)+1) for _ in range(len(a)+1)]
    for i in range(len(a)+1): d[i][0]=i
    for j in range(len(b)+1): d[0][j]=j
    for i in range(1,len(a)+1):
        for j in range(1,len(b)+1):
            d[i][j]=min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1]!=b[j-1]))
            if i>1 and j>1 and a[i-1]==b[j-2] and a[i-2]==b[j-1]: d[i][j]=min(d[i][j],d[i-2][j-2]+1)
    return d[-1][-1]
common=[w for w,c in freq.items() if c>=8]
out=[]
for w,c in freq.items():
    rs=[n for p,n in bad if p.search(w)]
    if rs: out.append(('RULE',w,c,','.join(rs),'',where[w])); continue
    if c<=2 and len(w)>=2:
        cand=[(freq[x],x) for x in common if abs(len(x)-len(w))<=1 and dl(w,x)==1 and sorted(x)==sorted(w)]  # transposition-like / same letters
        cand2=[(freq[x],x) for x in common if abs(len(x)-len(w))<=1 and dl(w,x)==1]
        if cand: out.append(('SWAP',w,c,max(cand)[1],max(cand)[0],where[w]))
        elif cand2 and max(cand2)[0]>=40: out.append(('NEAR',w,c,max(cand2)[1],max(cand2)[0],where[w]))
for kind in ('RULE','SWAP','NEAR'):
    L=[o for o in out if o[0]==kind]; print('##',kind,len(L))
    for o in L: print(o[1],o[2],'→',o[3],o[4],'|',';'.join(f'{a}#{b} {c} s{d}' for a,b,c,d in o[5][:2]))
