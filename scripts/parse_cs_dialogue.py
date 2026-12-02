"""Turn the CS-Dialogue TextGrid files into one compact utterance file for the app.

Usage:  python3 scripts/parse_cs_dialogue.py <folder with ZH-CN_U*_S0.TextGrid> <Information_Index.txt> <out.json>

Data: CS-Dialogue (BAAI), CC BY-NC-SA 4.0, https://huggingface.co/datasets/BAAI/CS-Dialogue
Speakers 0001+0002, 0003+0004, ... form the 100 two-person conversations.
"""
import re, sys, json, glob, os
sd, info_path, out = sys.argv[1:4]
info = {}
for l in list(open(info_path, encoding='utf8'))[1:]:
    r = l.rstrip('\n').split('\t')
    info.setdefault(r[0], {'g': r[1], 'age': int(r[2]) if r[2].isdigit() else None, 'region': r[3], 'topic': r[5]})

def read(path):
    raw = open(path, 'rb').read()
    t = raw.decode('utf-16') if raw[:2] in (b'\xff\xfe', b'\xfe\xff') else raw.decode('utf-8-sig')
    return t.replace('\r', '')

def utterances(path):
    tier = re.split(r'\n\s*item \[\d+\]:', read(path))[1]
    out = []
    for m in re.finditer(r'intervals \[\d+\]:\s*xmin = ([\d.]+)\s*xmax = ([\d.]+)\s*text = "(.*?)"\s*(?=intervals \[|\Z)', tier, re.S):
        txt = re.sub(r'<[A-Z]+>', ' ', m[3]); txt = re.sub(r'\s+', ' ', txt).strip()
        if txt: out.append((float(m[1]), float(m[2]), txt))
    return out

ids = sorted(re.search(r'U(\d+)_S0', f)[1] for f in glob.glob(os.path.join(sd, '*.TextGrid')))
convs = []
for a, b in zip(ids[::2], ids[1::2]):
    u = []
    for k, sp in enumerate((a, b)):
        for t0, t1, txt in utterances(os.path.join(sd, f'ZH-CN_U{sp}_S0.TextGrid')): u.append([k, round(t0, 2), round(t1, 2), txt])
    u.sort(key=lambda x: (x[1], x[2]))
    convs.append({'id': f'csd-{a}-{b}', 'speakers': [info.get(a, {}), info.get(b, {})], 'topic': (info.get(a) or info.get(b) or {}).get('topic', ''), 'u': u})
json.dump({'source': 'CS-Dialogue, BAAI (CC BY-NC-SA 4.0), https://huggingface.co/datasets/BAAI/CS-Dialogue', 'convs': convs}, open(out, 'w', encoding='utf8'), ensure_ascii=False, separators=(',', ':'))
print(len(convs), 'conversations,', sum(len(c['u']) for c in convs), 'utterances')
