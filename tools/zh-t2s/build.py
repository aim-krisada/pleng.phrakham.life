#!/usr/bin/env python3
"""Rebuild src/data/zhT2S.js from OpenCC's TSCharacters.txt.
   curl -sfLO https://raw.githubusercontent.com/BYVoid/OpenCC/master/data/dictionary/TSCharacters.txt
   python3 tools/zh-t2s/build.py TSCharacters.txt
Only one-character entries, first choice. OpenCC is Apache License 2.0."""
import sys,json
T=[];S=[]
for l in open(sys.argv[1],encoding='utf-8'):
    if l.startswith('#') or '\t' not in l: continue
    k,v=l.rstrip('\n').split('\t',1); v=v.split(' ')[0]
    if len(k)==1 and len(v)==1 and k!=v: T.append(k);S.append(v)
t=''.join(T);s=''.join(S)
body=f"""// Traditional → simplified Chinese, one character to one (ใบ v3/pleng#190, พี่เอม 7 ธ.ค. 2569 — จีนเต็ม/จีนย่อ).
// Built from OpenCC data/dictionary/TSCharacters.txt (https://github.com/BYVoid/OpenCC, Apache License 2.0),
// keeping only single-character entries and the first choice; {len(t)} pairs. Regenerate: tools/zh-t2s/build.py.
// Character i of T becomes character i of S. Loaded only when Chinese is on screen or typed.
export const T = {json.dumps(t,ensure_ascii=False)}
export const S = {json.dumps(s,ensure_ascii=False)}
"""
open('src/data/zhT2S.js','w',encoding='utf-8').write(body)
print(len(t),'pairs')
