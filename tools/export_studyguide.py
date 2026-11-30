"""Export the Study Guide Q&A pages (data-qa/modN.html) to data/studyguide.json.

Used by the Micro Recall iOS app. Re-run after editing any data-qa page:
    python3 tools/export_studyguide.py
"""
import json, re, pathlib
from bs4 import BeautifulSoup, NavigableString

ROOT = pathlib.Path(__file__).resolve().parent.parent

def text_of(node):
    """Inline text of a node, skipping nested lists."""
    parts = []
    for c in node.children:
        if isinstance(c, NavigableString):
            parts.append(str(c))
        elif c.name in ('ul', 'ol'):
            continue
        elif c.name == 'br':
            parts.append(' ')
        else:
            parts.append(text_of(c))
    return re.sub(r'\s+', ' ', ''.join(parts)).strip()

def lines_of(lst, depth=0):
    out = []
    num = int(lst.get('start', 1))
    for li in lst.find_all('li', recursive=False):
        t = text_of(li)
        prefix = f'{num}. ' if lst.name == 'ol' else '• '
        if t:
            out.append('  ' * depth + prefix + t)
        num += 1
        for sub in li.find_all(['ul', 'ol'], recursive=False):
            out += lines_of(sub, depth + 1)
    return out

def p_lines(p, skip=None):
    """Lines of a <p>, splitting on <br>; `skip` is a child (the question) to leave out."""
    buf, out = [], []
    for c in p.children:
        if c is skip: continue
        if getattr(c, 'name', None) == 'br':
            out.append(''.join(buf)); buf = []
        else:
            buf.append(str(c) if isinstance(c, NavigableString) else c.get_text(' '))
    out.append(''.join(buf))
    return [l for l in (re.sub(r'\s+', ' ', x).strip() for x in out) if l]

def answer_of(li):
    lines = []
    first = li.find('p')
    if first is not None:
        lines += p_lines(first, skip=first.find('strong'))
    for el in li.children:
        if getattr(el, 'name', None) in ('ul', 'ol'):
            lines += lines_of(el)
        elif getattr(el, 'name', None) == 'p' and el is not first:
            lines += p_lines(el)
        elif getattr(el, 'name', None) == 'table':
            for tr in el.find_all('tr'):
                cells = [re.sub(r'\s+', ' ', td.get_text(' ')).strip() for td in tr.find_all(['td', 'th'])]
                lines.append(' | '.join(c for c in cells if c))
    return '\n'.join(lines)

items = []
for m in range(1, 25):
    p = ROOT / f'data-qa/mod{m}.html'
    s = BeautifulSoup(p.read_text(encoding='utf-8'), 'html.parser')
    title = re.sub(r'\s*—\s*Study Guide Q&A\s*$', '', re.sub(r'\s+', ' ', s.find('h1').get_text(' ')).strip()) if s.find('h1') else f'Module {m}'
    stop = s.find('h2', id=re.compile('additional')) or s.find('h2', string=re.compile('Additional'))
    n = 0
    for ol in s.find_all('ol'):
        if ol.find_parent(['ol', 'ul']) is not None: continue
        if stop is not None and ol.sourceline > stop.sourceline: continue
        if ol.get('start'): n = int(ol['start']) - 1
        for li in ol.find_all('li', recursive=False):
            n = int(li.get('value', n + 1))
            first = li.find('p')
            q = text_of(first.find('strong') or first) if first else text_of(li)
            a = answer_of(li)
            if not a and li is ol.find_all('li', recursive=False)[-1]:
                tbl = ol.find_next_sibling()
                if tbl is not None and tbl.name == 'table':  # answer table sits between two <ol>s (Mod 9)
                    rows = [' | '.join(re.sub(r'\s+', ' ', td.get_text(' ')).strip() for td in tr.find_all(['td', 'th'])) for tr in tbl.find_all('tr')]
                    a = '\n'.join(rows)
            if q and a:
                items.append({'id': f'SG{m}-{n}', 'm': m, 'n': n, 'module': title, 'q': q, 'answer': a})

out = ROOT / 'data/studyguide.json'
out.write_text(json.dumps({'version': 1, 'items': items}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
print(f'{len(items)} study-guide questions -> {out.relative_to(ROOT)}')
