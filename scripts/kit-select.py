import re, json, os, sys
M='./virtuosity_drums/Programs/mappings'
def regions(path):
    txt=open(path).read()
    out=[]
    for blk in txt.split('<region>')[1:]:
        d=dict(re.findall(r'(\w+)=(\S+)', blk))
        out.append(d)
    return out
def pick(path, vel, rrs):
    res=[]
    for r in regions(path):
        lo=int(r.get('lovel',0)); hi=int(r.get('hivel',127)); sp=int(r.get('seq_position',1))
        if lo<=vel<=hi and sp in rrs: res.append(r['sample'].replace('../Samples/','Samples/'))
    return res
VELS={'g':50,'n':105,'a':127}
# id: (articulation, kind, rrs, layers)
KIT={
 'kick':('kick_snon','kit',[1,2],'gna'),
 'snare':('snare_center','kit',[1,2],'gna'),
 'snareFlam':('snare_flam','kit',[1],'n'),
 'rim':('snare_crossstick','kit',[1,2],'gna'),
 'hhc':('hh_closed','kit',[1,2],'gna'),
 'hho':('hh_open','kit',[1],'gna'),
 'hhp':('hh_pedal','kit',[1,2],'gna'),
 'ride':('ride_ride','kit',[1,2],'gna'),
 'rideBell':('ride_bell','kit',[1],'gna'),
 'crash':('crash_crash','kit',[1],'gna'),
 'tomH':('htom_center','kit',[1],'gna'),
 'tomF':('ltom_center','kit',[1],'gna'),
 'cowbell':('cowbell','perc',[1,2],'gna'),
 'clave':('claves','perc',[1,2],'gna'),
 'congaH':('conga_open','perc',[1,2],'gna'),
 'congaL':('tumba','perc',[1,2],'gna'),
 'shaker':('shaker_down','perc',[1,2],'gna'),
}
plan={}
for sid,(art,kind,rrs,lay) in KIT.items():
    plan[sid]={}
    for L in lay:
        v=VELS[L]
        if kind=='kit':
            mics=[pick(f'{M}/{m}/{art}_map.sfz',v,rrs) for m in ('kickmic','snaremic','oh')]
        else:
            mics=[pick(f'{M}/perc/{m}/{art}_map.sfz',v,rrs) for m in ('close','oh')]
        n=min(len(x) for x in mics)
        if n==0: print('FALTA',sid,L,[len(x) for x in mics]); continue
        plan[sid][L]=[[x[i] for x in mics] for i in range(n)]
json.dump(plan,open('kit-plan.json','w'),indent=1)
files=sorted({f for s in plan.values() for l in s.values() for rr in l for f in rr})
open('kit-files.txt','w').write('\n'.join(files))
print(len(files),'archivos'); print(json.dumps(plan['ride'],indent=0)[:600]); print(plan['cowbell']['n'])
