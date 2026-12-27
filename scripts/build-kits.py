"""Genera public/kits/: baterías grabadas (todas CC0) y cajas de ritmos sintetizadas.

Uso:  python3 scripts/build-kits.py CARPETA_DE_CLONES     (numpy, scipy, soundfile)

En la carpeta deben estar clonados, tal cual, estos repositorios de github.com/sfzinstruments:
  virtuosity_drums (como «vd»), karoryfer.big-rusty-drums, karoryfer.gogodze-phu-vol-ii,
  karoryfer.swirly-drums
Los archivos se leen con «git cat-file», así basta un clon parcial (--filter=blob:none).
"""
import io, json, os, re, shutil, subprocess, sys
from math import gcd
import numpy as np
import soundfile as sf
from scipy.signal import butter, lfilter, resample_poly, sosfilt

SR = 44100
SRC = sys.argv[1]
OUT = 'public/kits'
rng = np.random.default_rng(7)

MAXLEN = {'kick': .7, 'snare': .6, 'rim': .35, 'hhc': .3, 'hho': 1.1, 'hhp': .3, 'ride': 1.9, 'rideBell': 1.9, 'crash': 2.4,
          'tomH': .9, 'tomM': 1.0, 'tomF': 1.1, 'cowbell': .45, 'clave': .25, 'congaH': .6, 'congaL': .7, 'shaker': .3, 'clap': .4}
# RMS objetivo del golpe normal (dBFS, primeros 250 ms): equilibrio de la mezcla
TARGET = {'kick': -17, 'snare': -18, 'snareFlam': -18, 'rim': -23, 'hhc': -26, 'hho': -25, 'hhp': -27, 'ride': -27, 'rideBell': -25,
          'crash': -21, 'tomH': -18, 'tomM': -18, 'tomF': -18, 'cowbell': -24, 'clave': -27, 'congaH': -21, 'congaL': -21,
          'shaker': -27, 'clap': -20}
REL = {'g': -11, 'n': 0, 'a': 5}     # dB respecto al golpe normal
WHERE = {'g': .25, 'n': .65, 'a': 1.0}  # capa de velocidad que se toma de las grabadas
HARD = {'g': .35, 'n': .85, 'a': 1.0}   # bombo: las capas suaves apenas tienen ataque
COUNT = {'g': 1, 'n': 2, 'a': 2}     # variantes por dinámica
LONG = {'crash', 'ride', 'rideBell', 'hho'}

trees = {}
def tree(repo):
    if repo not in trees:
        trees[repo] = subprocess.run(['git', '-C', f'{SRC}/{repo}', 'ls-tree', '-r', '--name-only', 'HEAD'], capture_output=True, text=True, check=True).stdout.splitlines()
    return trees[repo]

def load(repo, path):
    raw = subprocess.run(['git', '-C', f'{SRC}/{repo}', 'cat-file', 'blob', f'HEAD:{path}'], capture_output=True, check=True).stdout
    x, r = sf.read(io.BytesIO(raw), always_2d=True)
    x = x.mean(1)
    return resample_poly(x, SR // gcd(r, SR), r // gcd(r, SR)) if r != SR else x

LOW = butter(2, 250, 'lowpass', fs=SR, output='sos')
def mix(parts):
    """Suma micrófonos; invierte la fase de uno si cancela los graves del resto."""
    n = max(len(p) for p, _ in parts)
    out = np.zeros(n)
    for p, w in parts:
        q = np.zeros(n); q[:len(p)] = p * w
        if np.any(out):
            a, b = sosfilt(LOW, out[:SR // 4]), sosfilt(LOW, q[:SR // 4])
            if np.sum((a - b) ** 2) > np.sum((a + b) ** 2) * 1.15: q = -q
        out += q
    return out

def layers_of(repo, mics, art):
    """{nº de capa: [rutas por variante, una por micrófono]} de una articulación."""
    first = mics[0][0]
    found = {}
    pat = re.compile('^' + first + art + r'(?:_vl(\d+))?(?:_rr(\d+))?(?:_top|_beater)?\.(?:wav|flac)$')
    files = tree(repo); known = set(files)
    for f in files:
        m = pat.match(f)
        if not m or not m[1]: continue
        rest = f[re.match('^' + first, f).end():]
        paths = [(pre.replace('\\', '') + rest if i else f, w) for i, (pre, w) in enumerate(mics)]
        if f.endswith('_top.wav'): paths.append((f.replace('_top.wav', '_btm.wav'), .5))
        paths = [(p, w) for p, w in paths if p in known]
        found.setdefault(int(m[1]), []).append((int(m[2] or 0), paths))
    return {k: [p for _, p in sorted(v)] for k, v in sorted(found.items())}

def choose(layers, L, where=WHERE):
    keys = sorted(layers)
    k = min(len(keys) - 1, max(0, round(where[L] * len(keys)) - 1))
    takes = list(layers[keys[k]])
    j = 1
    while len(takes) < COUNT[L] and j < 3:      # sin variantes: capas vecinas
        for q in (k - j, k + j):
            if 0 <= q < len(keys): takes += layers[keys[q]]
        j += 1
    return takes[:1 if L == 'g' else COUNT[L]]

# Nivel percibido: sin contar los subgraves, que un altavoz de móvil no da
AUD = butter(1, 90, 'highpass', fs=SR, output='sos')
def rms(m): return np.sqrt(np.mean(sosfilt(AUD, m)[:SR // 4] ** 2)) + 1e-12
CUT = {'kick': 36, 'tomH': 60, 'tomM': 55, 'tomF': 45, 'snare': 75, 'snareFlam': 75, 'congaH': 80, 'congaL': 70}  # resto: 160 Hz
def shape(sid, m):
    """Quita retumbe y, en el bombo, da pegada audible en altavoces pequeños."""
    m = sosfilt(butter(2, CUT.get(sid, 160), 'highpass', fs=SR, output='sos'), m)
    if sid == 'kick':
        m = m / np.abs(m).max()
        body = np.tanh(2.2 * sosfilt(LOW, m)) / np.tanh(2.2)      # armónicos del grave
        attack = sosfilt(butter(1, [1500, 6000], 'bandpass', fs=SR, output='sos'), m)
        on = int(np.argmax(np.abs(m) > .05))
        fade = np.exp(-np.maximum(np.arange(len(m)) - on, 0) / (.02 * SR))   # solo el golpe de la maza
        attack *= fade
        attack *= min(8, .3 / (np.abs(attack).max() + 1e-9))
        m = .5 * m + .5 * body + attack
    return m
def trim(m):
    a = np.abs(m); on = int(np.argmax(a > a.max() * .05))
    return m[max(0, on - int(.0015 * SR)):]

def write(kit, sid, takes, manifest, drive=0.0):
    """takes: {dinámica: [señales]}"""
    os.makedirs(f'{OUT}/{kit}', exist_ok=True)
    takes = {L: [trim(shape(sid, m)) for m in v] for L, v in takes.items()}
    if drive:   # saturación suave, como una cinta: más cuerpo y picos menos afilados
        for L, v in takes.items():
            pk = max(np.abs(m).max() for m in v)
            takes[L] = [np.tanh(m / pk * drive) / np.tanh(drive) * pk for m in v]
    ref = np.mean([rms(m) for m in takes['n']])
    base = 10 ** (TARGET[sid] / 20)
    manifest[sid] = {}
    i = 0
    for L, v in takes.items():
        manifest[sid][L] = []
        for m in v:
            i += 1
            want = base * 10 ** (REL[L] / 20)
            y = m * (want / rms(m))
            y *= min(1, 1.35 / np.abs(y).max())          # sin picos que aplaste el limitador
            stored = min(1.0, .97 / np.abs(y).max())     # el archivo no puede pasar de 1
            # Los flojos se guardan más altos para no perder resolución
            if np.abs(y).max() < .25: stored = .25 / np.abs(y).max()
            y = y * stored
            idx = np.where(np.abs(y) > np.abs(y).max() * 10 ** (-54 / 20))[0]
            end = min(len(y), idx[-1] + int(.02 * SR), int(MAXLEN.get(sid, .6) * SR))
            y = y[:end].copy()
            f = min(len(y), int((.25 if sid in LONG else .04) * SR)); y[-f:] *= np.linspace(1, 0, f) ** 2
            fn = f'{sid}{i}.flac'
            sf.write(f'{OUT}/{kit}/{fn}', y.astype(np.float32), SR, subtype='PCM_16', format='FLAC')
            manifest[sid][L].append([fn, round(float(1 / stored), 3)])

def recorded(kit, repo, spec, drive=0.0, drums=('kick', 'snare', 'tomH', 'tomM', 'tomF')):
    man = {}
    for sid, d in spec.items():
        r = d.get('repo', repo)
        lay = layers_of(r, d['mics'], d['art'])
        assert lay, (kit, sid)
        acc = layers_of(r, d.get('acc_mics', d['mics']), d['acc']) if 'acc' in d else lay
        takes = {}
        for L in d.get('only', 'gna'):
            takes[L] = [mix([(load(r, p), w) for p, w in t]) for t in choose(acc if L == 'a' else lay, L, HARD if sid == 'kick' else WHERE)]
        write(kit, sid, takes, man, drive if sid in drums else 0)
        print(kit, sid, {L: len(v) for L, v in takes.items()})
    return man

def save(kit, man):
    json.dump(man, open(f'{OUT}/{kit}/kit.json', 'w'), separators=(',', ':'))

shutil.rmtree(OUT, ignore_errors=True)

# ---------- Jazz: Virtuosity Drums ----------
def vd(piece, art, w=(1, 1, 1), **k):
    return dict(mics=[(f'Samples/{m}/{piece}/{m}_', x) for m, x in zip(('oh', 'snaremic', 'kickmic'), w)], art=art, **k)
jazz = {
    'kick': vd('kick', 'kick_snon', (1, .8, 1.2)), 'snare': vd('snare', 'snare_center', (1, 1, .5)),
    'snareFlam': vd('snare', 'snare_flam', (1, 1, .5), only='n'), 'rim': vd('snare', 'snare_crossstick'),
    'hhc': vd('hh', 'hh_closed'), 'hho': vd('hh', 'hh_open'), 'hhp': vd('hh', 'hh_pedal'),
    'ride': vd('ride', 'ride_ride', (1, .5, .5)), 'rideBell': vd('ride', 'ride_bell', (1, .5, .5)), 'crash': vd('crash', 'crash_crash', (1, .5, .5)),
    'tomH': vd('htom', 'htom_center'), 'tomF': vd('ltom', 'ltom_center'),
}
jazz_man = recorded('jazz', 'vd', jazz)
save('jazz', jazz_man)

# ---------- Percusión común a las baterías acústicas ----------
P = 'Samples/perc/close/'
def pick(folder, rx):
    fs = [f for f in tree('vd') if re.match(P + folder + '/' + rx + '$', f)]
    by = {}
    for f in fs:
        m = re.search(r'_(?:v)?(\d+)(?:_\d+)?_rr(\d+)_', f)
        by.setdefault(int(m[1]) if m else 1, []).append(f)
    return {k: sorted(v) for k, v in sorted(by.items())}
perc_man = {}
for sid, folder, rx in [('cowbell', 'cowbell', r'Cowbell1_Normal_v\d+_rr\d+_Close\.wav'), ('clave', 'claves', r'Claves1_Hit_v\d+_rr\d+_Close\.wav'),
                        ('congaH', 'conga', r'Conga_22_HitN_\d+_\d+_rr\d+_Close\.wav'), ('congaL', 'tumba', r'Tumba_24_HitN_\d+_\d+_rr\d+_Close\.wav'),
                        ('shaker', 'shaker', r'LShaker_Shake1D_rr\d+_Close\.wav')]:
    by = pick(folder, rx)
    assert by, (sid, [f for f in tree('vd') if P + folder in f][:12])
    lay = {k: [[(f, 1)] for f in v] for k, v in by.items()}
    takes = {L: [load('vd', t[0][0]) for t in choose(lay, L)] for L in 'gna'}
    if sid == 'congaH': takes = {L: [resample_poly(m, 100, 118) for m in v] for L, v in takes.items()}  # más separada de la tumba
    write('perc', sid, takes, perc_man); print('perc', sid, sorted(by))

# ---------- Rock: Big Rusty Drums ----------
R = 'karoryfer.big-rusty-drums'
def br(piece, art, names, ws, pre, **k):
    return dict(mics=[(f'Samples/{piece}/{art}/{m}/', w) for m, w in zip(names, ws)], art=r'[a-z_0-9]*?', **k)
def brm(piece, art, names, ws): return [(f'Samples/{piece}/{art}/{m}/', w) for m, w in zip(names, ws)]
rock = {
    'kick': br('kick_24', 'kick', ('kick', 'oh', 'sn'), (1, .5, .3), 'k'),
    'snare': br('snare_14', 'center', ('top', 'btm', 'oh'), (1, .5, .7), 's', acc=r'[a-z_0-9]*?', acc_mics=brm('snare_14', 'rimshot', ('top', 'btm', 'oh'), (1, .5, .7))),
    'rim': br('snare_14', 'sidestick', ('top', 'oh'), (1, .7), 's'),
    'hhc': br('hihat_14', 'cl', ('cl', 'oh'), (1, .6), 'h'), 'hho': br('hihat_14', 'open', ('cl', 'oh'), (1, .8), 'h'),
    'hhp': br('hihat_14', 'chik', ('cl', 'oh'), (1, .6), 'h'),
    'ride': br('ride_22', 'rd', ('cl', 'oh'), (1, .8), 'r'), 'rideBell': br('ride_22', 'bl', ('cl', 'oh'), (1, .8), 'r'),
    'crash': br('crash_17', 'cr', ('oh', 'cl'), (1, .6), 'c'),
    'tomH': br('tom_14', 'center', ('cl', 'oh'), (1, .7), 't'), 'tomM': br('tom_15', 'center', ('cl', 'oh'), (1, .7), 't'),
    'tomF': br('tom_18', 'center', ('cl', 'oh'), (1, .7), 't'),
}
save('rock', recorded('rock', R, rock, drive=1.3))

# ---------- Años 70: Gogodze Phu Vol II ----------
G = 'karoryfer.gogodze-phu-vol-ii'
def gg(code, ws=(1, .5, .5), mics=('retro_mic', 'oh_mic', 'front_mic')):
    return dict(mics=[(f'Samples/{m}/{code}', w) for m, w in zip(mics, ws)], art='')
vint = {
    'kick': gg('ks', (.8, 1, .4), ('retro_mic', 'kick_mic', 'oh_mic')), 'snare': gg('sc', (1, .7, .4), ('retro_mic', 'snare_mic', 'oh_mic')),
    'rim': gg('ss', (1, .7, .4), ('retro_mic', 'snare_mic', 'oh_mic')), 'hhc': gg('hc'), 'hho': gg('ho'), 'hhp': gg('hf'),
    'tomH': gg('th'), 'tomM': gg('tm'), 'tomF': gg('tl'),
    'ride': dict(repo='vd', mics=[('Samples/lofi/ride/lofi_', 1), ('Samples/oh/ride/oh_', .5)], art='ride_ride'),
    'rideBell': dict(repo='vd', mics=[('Samples/lofi/ride/lofi_', 1), ('Samples/oh/ride/oh_', .5)], art='ride_bell'),
    'crash': dict(repo='vd', mics=[('Samples/lofi/crash/lofi_', 1), ('Samples/oh/crash/oh_', .5)], art='crash_sizzle'),
}
save('vintage', recorded('vintage', G, vint, drive=1.6))

# ---------- Escobillas: Swirly Drums ----------
S = 'karoryfer.swirly-drums'
def sw(folder, stem): return dict(mics=[(f'Samples/{folder}/', 1)], art=stem)
brush = {
    'kick': sw('marching_kick', 'marching_kick'), 'snare': sw('snare_main', 'snare_hit'),
    'hhc': sw('hat_closed', 'hh_closed'), 'hho': sw('hat_open', 'hh_open'), 'hhp': sw('hat_foot', 'hh_foot'),
    'ride': sw('ride', 'ride'), 'crash': sw('crash', 'crash'),
    'tomH': sw('tom_vhi', 'tom_vhi'), 'tomM': sw('tom_mhi', 'tom_mhi'), 'tomF': sw('tom_floor', 'tom_floor'),
}
man = recorded('brush', S, brush)
# Sin aro ni campana grabados con escobillas: se toman de la de jazz
for sid in ('rim', 'rideBell'): man[sid] = {L: [['../jazz/' + f, g] for f, g in v] for L, v in jazz_man[sid].items()}
save('brush', man)

# ---------- Cajas de ritmos: síntesis propia ----------
def t(d): return np.arange(int(d * SR)) / SR
def noise(d): return rng.standard_normal(int(d * SR))
def bp(x, a, b, o=2): return sosfilt(butter(o, [a, min(b, SR * .49)], 'bandpass', fs=SR, output='sos'), x)
def hp(x, f, o=2): return sosfilt(butter(o, f, 'highpass', fs=SR, output='sos'), x)
def lp(x, f, o=2): return sosfilt(butter(o, f, 'lowpass', fs=SR, output='sos'), x)
def soft(x): return sosfilt(butter(1, 7500, 'lowpass', fs=SR, output='sos'), lp(x, 13000))   # platos sin estridencia
def sweep(d, f0, f1, tau): return np.sin(2 * np.pi * np.cumsum(f1 + (f0 - f1) * np.exp(-t(d) / tau)) / SR)
def env(d, tau, att=.0005): x = t(d); return np.exp(-x / tau) * np.minimum(1, x / att)
def square(d, f, ph=0):  # onda cuadrada con armónicos limitados (sin aliasing)
    x = t(d); return sum(np.sin(2 * np.pi * f * k * x + ph * k) / k for k in range(1, int(18000 / f) + 1, 2))
def metal(d, fs): return sum(square(d, f, i) for i, f in enumerate(fs))
M8 = (205.3, 304.4, 369.6, 522.7, 540.0, 800.0)
M9 = (317.0, 423.5, 511.0, 634.2, 787.4, 1013.0)

def tr808(L):
    b = {'g': .6, 'n': 1, 'a': 1.25}[L]
    o = {}
    o['kick'] = [sweep(.7, 125, 49, .012) * env(.7, .2 * b, .001) + .25 * lp(noise(.7), 3000) * env(.7, .003)]
    o['snare'] = [sweep(.35, 200, 178, .02) * env(.35, .06) + .6 * sweep(.35, 350, 331, .02) * env(.35, .035) + .42 * b * hp(noise(.35), 1500) * env(.35, .07 * b) for _ in range(2)]
    c = sum(np.roll(bp(noise(.4), 700, 2400) * env(.4, .006), int(k * .0105 * SR)) * (np.arange(int(.4 * SR)) >= int(k * .0105 * SR)) for k in range(3))
    o['clap'] = [c + .55 * bp(noise(.4), 800, 2600) * env(.4, .075) * (t(.4) > .031)]
    o['rim'] = [np.tanh(2 * (np.sin(2 * np.pi * 1667 * t(.1)) + .7 * np.sin(2 * np.pi * 455 * t(.1))) * env(.1, .009))]
    h = lambda d, tau: soft(hp(bp(metal(d, M8), 5500, 13000), 6000)) * env(d, tau)
    o['hhc'] = [h(.2, .03 * b)]; o['hhp'] = [h(.2, .022)]; o['hho'] = [h(.9, .2)]
    o['ride'] = [(.5 * bp(metal(1.6, M8), 3000, 6000) * env(1.6, .12) + soft(hp(metal(1.6, M8), 6000)) * env(1.6, .4))]
    o['rideBell'] = [bp(square(.9, 540) + square(.9, 800, 1), 1500, 6000) * env(.9, .22)]
    o['crash'] = [(.6 * bp(metal(2.3, M8), 2500, 7000) * env(2.3, .3) + soft(hp(metal(2.3, M8) + noise(2.3), 5000)) * env(2.3, .6))]
    for s, f, tau in (('tomH', 165, .13), ('tomM', 120, .16), ('tomF', 82, .2)):
        o[s] = [sweep(.8, f * 1.35, f, .03) * env(.8, tau) + .06 * lp(noise(.8), 2500) * env(.8, .05)]
    o['cowbell'] = [bp(square(.45, 540) + square(.45, 800, 1), 700, 5000) * (.6 * env(.45, .02) + .4 * env(.45, .11))]
    o['clave'] = [np.sin(2 * np.pi * 2500 * t(.15)) * env(.15, .014)]
    for s, f, tau in (('congaH', 370, .07), ('congaL', 165, .1)): o[s] = [sweep(.5, f * 1.15, f, .015) * env(.5, tau)]
    o['shaker'] = [soft(hp(noise(.15), 4000)) * np.minimum(t(.15) / .012, 1) * np.exp(-np.maximum(t(.15) - .012, 0) / .014) for _ in range(2)]
    return o

def tr909(L):
    b = {'g': .6, 'n': 1, 'a': 1.2}[L]
    o = tr808(L)
    k = sweep(.5, 260, 51, .022) * env(.5, .12 * b, .0005) + .35 * hp(noise(.5), 1000) * env(.5, .004)
    o['kick'] = [np.tanh(2.2 * k)]
    o['snare'] = [np.tanh(1.4 * (sweep(.4, 320, 182, .012) * env(.4, .055) + .5 * sweep(.4, 520, 330, .012) * env(.4, .03)
                  + .5 * b * bp(noise(.4), 900, 9500) * env(.4, .095 * b))) for _ in range(2)]
    c = sum((np.arange(int(.4 * SR)) >= int(k * .009 * SR)) * np.roll(bp(noise(.4), 900, 3500) * env(.4, .005), int(k * .009 * SR)) for k in range(4))
    o['clap'] = [c + .6 * bp(noise(.4), 900, 4000) * env(.4, .085) * (t(.4) > .034)]
    h = lambda d, tau: soft(hp(.8 * metal(d, M9) + noise(d), 5500, 3)) * env(d, tau)
    o['hhc'] = [h(.2, .024 * b) for _ in range(2)]; o['hhp'] = [h(.2, .018)]; o['hho'] = [h(.8, .17)]
    o['ride'] = [soft(hp(metal(1.8, M9), 4000)) * env(1.8, .35) + .4 * bp(metal(1.8, M9), 2500, 5000) * env(1.8, .06)]
    o['crash'] = [soft(hp(.6 * metal(2.3, M9) + 1.4 * noise(2.3), 3200)) * env(2.3, .5)]
    for s, f, tau in (('tomH', 200, .12), ('tomM', 145, .15), ('tomF', 100, .19)):
        o[s] = [np.tanh(1.5 * (sweep(.7, f * 1.8, f, .02) * env(.7, tau) + .12 * bp(noise(.7), 500, 5000) * env(.7, .02)))]
    return o

for kit, fn in (('808', tr808), ('909', tr909)):
    by = {L: fn(L) for L in 'gna'}
    m2 = {}
    for sid in by['n']: write(kit, sid, {L: by[L][sid] for L in 'gna'}, m2)
    save(kit, m2)
write('perc', 'clap', {L: tr909(L)['clap'] for L in 'gna'}, perc_man)
save('perc', perc_man)

# Licencias junto a los sonidos
for repo, name in (('vd', 'Virtuosity-Drums'), (R, 'Big-Rusty-Drums'), (G, 'Gogodze-Phu-Vol-II'), (S, 'Swirly-Drums')):
    f = next(x for x in tree(repo) if x.lower() in ('license', 'licence'))
    txt = subprocess.run(['git', '-C', f'{SRC}/{repo}', 'cat-file', 'blob', f'HEAD:{f}'], capture_output=True, check=True).stdout
    for d in ('licenses', 'public/licenses'): open(f'{d}/CC0-1.0-{name}.txt', 'wb').write(txt)
