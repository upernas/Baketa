# Genera public/kit/ a partir de Virtuosity Drums (CC0). Uso:
#   git clone https://github.com/sfzinstruments/virtuosity_drums
#   python3 scripts/kit-select.py && python3 scripts/build-kit.py   (requiere ffmpeg, numpy y soundfile)
import json, subprocess, numpy as np, os, shutil, soundfile as sf
SR=44100
plan=json.load(open('kit-plan.json'))
ROOT='./virtuosity_drums/'
OUT='public/kit'; shutil.rmtree(OUT,ignore_errors=True); os.makedirs(OUT)
MAXLEN={'kick':0.7,'snare':0.6,'snareFlam':0.6,'rim':0.35,'hhc':0.35,'hho':1.2,'hhp':0.35,'ride':2.2,'rideBell':2.2,'crash':2.6,
        'tomH':0.9,'tomF':1.1,'cowbell':0.5,'clave':0.3,'congaH':0.6,'congaL':0.7,'shaker':0.35}
# RMS objetivo (dBFS, primeros 250 ms) del golpe normal: equilibrio de mezcla
TARGET={'kick':-17,'snare':-18,'snareFlam':-18,'rim':-21,'hhc':-26,'hho':-25,'hhp':-27,'ride':-27,'rideBell':-25,'crash':-21,
        'tomH':-18,'tomF':-18,'cowbell':-24,'clave':-24,'congaH':-21,'congaL':-21,'shaker':-27}
REL={'g':-11,'n':0,'a':5}   # dB respecto al golpe normal
def load(p):
    raw=subprocess.run(['ffmpeg','-v','error','-i',ROOT+p,'-ac','1','-ar',str(SR),'-f','f32le','-'],capture_output=True,check=True).stdout
    return np.frombuffer(raw,dtype=np.float32).astype(np.float64)
def rms(m): s=m[:int(0.25*SR)]; return np.sqrt(np.mean(s**2))
manifest={}; done={}
for sid,layers in plan.items():
    raw={}
    for L,rrs in layers.items():
        for i,files in enumerate(rrs):
            key=tuple(files)
            if key not in raw:
                parts=[load(f) for f in files]; n=max(len(p) for p in parts); m=np.zeros(n)
                for p in parts: m[:len(p)]+=p
                on=int(np.argmax(np.abs(m)>np.abs(m).max()*0.05)); m=m[max(0,on-int(0.0015*SR)):]
                raw[key]=m
    ref=np.mean([rms(raw[tuple(f)]) for f in layers['n']])
    gain=10**(TARGET[sid]/20)/ref
    peak=max(np.abs(m).max() for m in raw.values())
    gain=min(gain,0.97/peak)          # el FLAC de 16 bits no admite pasar de 1
    names={}
    for j,(key,m) in enumerate(raw.items()):
        m=m*gain; idx=np.where(np.abs(m)>1e-3)[0]
        end=min(len(m),(idx[-1] if len(idx) else len(m))+int(0.02*SR),int(MAXLEN[sid]*SR))
        m=m[:end].copy(); f=min(len(m),int(0.03*SR)); m[-f:]*=np.linspace(1,0,f)**2
        fn=f'{sid}{j+1}.flac'; sf.write(f'{OUT}/{fn}',m.astype(np.float32),SR,subtype='PCM_16',format='FLAC'); names[key]=(fn,rms(m))
    nref=np.mean([names[tuple(f)][1] for f in layers['n']])
    manifest[sid]={}
    for L,rrs in layers.items():
        lst=[]
        for f in rrs:
            fn,r=names[tuple(f)]
            want=nref*10**(REL[L]/20); g=round(min(want/r, 2.5),3)
            lst.append([fn,g])
        manifest[sid][L]=lst
    print(sid, 'ganancia', round(20*np.log10(gain),1),'dB', {L:[x[1] for x in v] for L,v in manifest[sid].items()})
json.dump(manifest,open(f'{OUT}/kit.json','w'),separators=(',',':'))
