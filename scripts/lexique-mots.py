# Liste des mots courants employés par l’utilisateur (Suivi/lexique-dictee-mots.txt), tirée de ses messages archivés. Lecture seule.
# Usage (sur le NAS) : python3 -I scripts/lexique-mots.py <Brut/conversations> <sortie.txt>
import json, re, sys, collections
B = sys.argv[1]
TOK = re.compile(r"[a-zà-öø-ÿœ]+(?:-[a-zà-öø-ÿœ]+)*", re.I)
low = collections.Counter(); cap = collections.Counter()
for l in open(f"{B}/_index/conversations.jsonl", encoding='utf8'):
    d = json.loads(l)
    if not d.get('nb_messages_proprio'): continue
    try: f = open(f"{B}/{d['chemin']}", encoding='utf8')
    except Exception: continue
    for ln in f:
        try: m = json.loads(ln)
        except Exception: continue
        if m.get('auteur') != 'proprio' or m.get('role') != 'user': continue
        t = (m.get('texte') or '')[:4000]
        t = re.sub(r"```.*?```|https?://\S+|\S*[/\x5c]\S*|\S+@\S+", " ", t, flags=re.S)
        for w in TOK.findall(t):
            if w.islower(): low[w] += 1
            else: cap[w.lower()] += 1
mots = sorted(w for w, n in low.items() if n >= 2 and len(w) >= 2 and n >= cap[w])
open(sys.argv[2], "w", encoding='utf8').write("# Mots courants employés par l’utilisateur (en minuscules, au moins 2 fois), tirés de ses messages de juillet à novembre 2026.\n# Sert à la dictée : un mot connu ici n'est jamais « corrigé » vers un terme du lexique. Pas de noms propres. Régénéré par scripts/lexique-mots.py.\n" + "\n".join(mots) + "\n")
print(len(mots))
