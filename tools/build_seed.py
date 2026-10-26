"""Собирает начальные данные (Seed.gs и seed.json) из CSV-истории и текстовых заметок.

Запуск:  python3 tools/build_seed.py Тренировки.csv tools/history/*.txt
"""
import csv, json, sys, re, os, subprocess
sys.path.insert(0, os.path.dirname(__file__))
from parse_text import parse as parse_text

src = sys.argv[1]
text_files = [f for f in sys.argv[2:] if not f.endswith('body.txt')]
YEAR = 2026
NAME_FIX = {
    'Бабочка': 'Сведение рук в тренажёре «бабочка»',
    'Сведение рук в тренажёре "бабочка"': 'Сведение рук в тренажёре «бабочка»',
}
def num(s):
    s = (s or '').strip().replace(',', '.')
    if not s: return None
    v = float(s)
    return int(v) if v == int(v) else v

sessions, sets = {}, []
with open(src, encoding='utf-8') as f:
    for r in csv.DictReader(f):
        d, m = r['Дата'].split('.')
        date = f'{YEAR}-{int(m):02d}-{int(d):02d}'
        sid = 's' + date.replace('-', '')
        plan = r['Тренировка'].strip()
        if sid not in sessions:
            sessions[sid] = dict(id=sid, date=date, plan=plan, started='', finished='',
                                 rating='', comment='', source='import')
        ex = NAME_FIX.get(r['Упражнение'].strip(), r['Упражнение'].strip())
        note = (r['Комментарий'] or '').strip()
        for i in range(1, 7):
            reps = num(r[f'П{i}'])
            if reps is None: continue
            w = num(r[f'В{i}'])
            warm = 1 if (i == 1 and 'разминоч' in note.lower()) else 0
            sets.append(dict(sid=sid, date=date, plan=plan, order=int(r['№']), ex=ex,
                             group=r['Группа'].strip(), set=i, w=w, reps=reps, target='',
                             warm=warm, note='', exnote=note if i == 1 else ''))

def E(name, group, sets_, reps, step, rest, kind='weight'):
    return dict(ex=name, group=group, sets=sets_, reps=reps, step=step, rest=rest, kind=kind, note='')
# Текущая программа (по тренировкам 22–25.10.2026). Подходы считаются вместе с разминочными.
plans = [
    dict(id='p1', order=1, name='Тренировка №1', active=1, items=[
        E('Жим лёжа', 'Грудь', 7, 6, 2.5, 150),
        E('Жим гантелей под наклоном', 'Грудь', 4, 8, 2, 120),
        E('Сведение рук в тренажёре «бабочка»', 'Грудь', 3, 8, 4.5, 90),
        E('Тяга каната в блоке', 'Трицепс', 3, 8, 4.5, 90),
        E('Жим гантелей сидя вверх', 'Плечи', 3, 8, 2, 90),
        E('Пресс на наклонной скамье', 'Пресс', 3, 15, 0, 60, 'bodyweight')]),
    dict(id='p2', order=2, name='Тренировка №2', active=1, items=[
        E('Тяга вертикального блока', 'Спина', 6, 8, 10, 120),
        E('Тяга горизонтального блока', 'Спина', 6, 8, 10, 120),
        E('Тяга каната ко лбу', 'Плечи', 4, 10, 4.5, 90),
        E('Подъём штанги стоя (EZ)', 'Бицепс', 4, 10, 2.5, 90),
        E('Гиперэкстензия', 'Спина', 3, 15, 5, 60)]),
    dict(id='p3', order=3, name='Тренировка №3', active=1, items=[
        E('Жим ногами', 'Ноги', 9, 6, 10, 150),
        E('Разгибания ног сидя', 'Ноги', 3, 15, 5, 90),
        E('Сгибания ног лёжа', 'Ноги', 3, 8, 2.5, 90),
        E('Махи гантелями стоя', 'Плечи', 4, 10, 1, 60),
        E('Пресс на наклонной скамье', 'Пресс', 3, 15, 0, 60, 'bodyweight')]),
]

SESS_COLS = ['id','date','plan','started','finished','duration_min','rating','comment','source','updated']
SET_COLS = ['session_id','date','plan','ex_order','exercise','group','set_no','weight','reps','target_reps','warmup','set_note','ex_note']
PLAN_COLS = ['plan_id','order','name','active']
ITEM_COLS = ['plan_id','order','exercise','group','sets','reps','step','rest_sec','kind','note']
def blank(v): return '' if v is None else v
seed = dict(
  sessions=[[s['id'],s['date'],s['plan'],'','','','','','import',''] for s in sessions.values()],
  sets=[[x['sid'],x['date'],x['plan'],x['order'],x['ex'],x['group'],x['set'],blank(x['w']),x['reps'],'',x['warm'],'',x['exnote']] for x in sets],
  plans=[[p['id'],p['order'],p['name'],p['active']] for p in plans],
  items=[[p['id'],i+1,it['ex'],it['group'],it['sets'],it['reps'],it['step'],it['rest'],it['kind'],''] for p in plans for i,it in enumerate(p['items'])],
)
extra_s, extra_x = [], []
for tf in text_files:
    a, b = parse_text(open(tf, encoding='utf-8').read())
    extra_s += a; extra_x += b
known = {r[0] for r in seed['sessions']}
dup = [r[1] for r in extra_s if r[0] in known]
if dup: sys.exit(f'Даты уже есть в CSV: {dup}')
seed['sessions'] += extra_s
seed['sets'] += extra_x
seed['sessions'].sort(key=lambda r: r[1])
seed['sets'].sort(key=lambda r: (r[1], r[3], r[6]))

# замеры тела: tools/history/body.txt разбирается тем же кодом, что и импорт в приложении
here = os.path.dirname(__file__)
body_txt = os.path.join(here, 'history', 'body.txt')
seed['body'] = json.loads(subprocess.check_output(['node', os.path.join(here, 'body_to_json.mjs'), body_txt])) if os.path.exists(body_txt) else []

js = json.dumps(seed, ensure_ascii=False, separators=(',',':'))
open('tools/seed.json','w',encoding='utf-8').write(js)
with open('apps-script/Seed.gs','w',encoding='utf-8') as f:
    f.write('// Автосгенерировано tools/build_seed.py из CSV и текстовых заметок. Используется функциями setup() и importSeed().\n')
    f.write('var SEED = ' + js + ';\n')
print(len(seed['sessions']),'sessions',len(seed['sets']),'sets',len(seed['body']),'body', len(js)//1024,'KB')
