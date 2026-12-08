import os, re, json, subprocess, sys
SRC, OUT = sys.argv[1], sys.argv[2]
NAMES = ['C','Cs','D','Ds','E','F','Fs','G','Gs','A','As','B']
OPEN = {'LowE':40,'A':45,'D':50,'G':55,'B':59,'HighE':64}
# พี่เปา 8 ธ.ค. 2569 "ในมือถือแหลมไปนิด": the brightest pick layer (Vel03) is gone — the tune now plays the
# softer pick layer, the accompaniment the finger layer — and every file gets a gentle cut above 3.5 kHz.
# 8 ธ.ค. 2569 (G ค้นลึก: ดีดเบาเสียงต้องนุ่มทุ้ม ดีดแรงเสียงใส): the finger layer is split in two — the
# softest accompaniment notes (inner strings, light brushes) play the same finger recording through a
# low-pass, so a quiet touch sounds rounder than the bass and the accented strums.
LAYERS = [('Vel01Finger','v0',[1,54],'lowpass=f=2400,'),('Vel01Finger','v1',[55,79],''),('Vel02Pick','v2',[80,127],'')]
SOFTEN = 'highshelf=f=4000:g=-3,lowpass=f=11000'
def midi(n):
    m = re.match(r'([A-G]s?)(\d)', n); return NAMES.index(m.group(1)) + 12*(int(m.group(2))+1)
files = {}
for f in os.listdir(SRC):
    m = re.match(r'INSGuitarNylon_String(\w+?)_(Vel\d+\w+?)_([A-G]s?\d)_01\.wav', f)
    if m: files[(m.group(1), m.group(2), midi(m.group(3)))] = f
PITCHES = list(range(40, 84, 2)) + [83]   # every 2nd semitone E2..B5
def peak(f):
    r = subprocess.run(['ffmpeg','-i',f,'-af','volumedetect','-f','null','-'],capture_output=True,text=True).stderr
    return float(re.search(r'max_volume: (-?[\d.]+) dB', r).group(1))
def pick(vel, p):
    cands = [s for s in OPEN if OPEN[s] <= p and (s, vel, p) in files]
    return max(cands, key=lambda s: OPEN[s])
# one gain for every file (keeps the layers' natural loudness steps), loudest peak at -1 dB
GAIN_DB = round(-1 - max(peak(os.path.join(SRC, files[(pick(v,p),v,p)])) for v,_,_,_ in LAYERS for p in PITCHES), 1)
print('gain', GAIN_DB)
groups = []
for vel, short, vr, extra in LAYERS:
    os.makedirs(os.path.join(OUT, short), exist_ok=True)
    regions = []
    for i, p in enumerate(PITCHES):
        # the string a guitarist uses in open position: the highest string that reaches the note
        s = pick(vel, p)
        lo = 24 if i == 0 else (PITCHES[i-1] + p) // 2 + 1
        hi = 108 if i == len(PITCHES)-1 else (p + PITCHES[i+1]) // 2
        out = os.path.join(OUT, short, f'{p}.ogg')
        subprocess.run(['ffmpeg','-v','error','-y','-i',os.path.join(SRC, files[(s,vel,p)]),
            '-af', f'{extra}{SOFTEN},volume={GAIN_DB}dB,atrim=0:6,afade=t=out:st=4.5:d=1.5', '-ar','44100','-ac','2',
            '-c:a','libvorbis','-q:a','4', out], check=True)
        regions.append({'sample': f'{short}/{p}', 'keyRange': [lo, hi], 'pitch': p})
    groups.append({'velRange': vr, 'regions': regions})
json.dump({'name':'nylon','samples':{'baseUrl':'','formats':['ogg']},'groups':groups}, open(os.path.join(OUT,'preset.json'),'w'), indent=1)
print('ok', len(PITCHES))
