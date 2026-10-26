"""Парсер текстовых записей тренировок в формате заметок:

    23.09.2026. Тренировка №2
    Спина. Тяга вертикального блока — (50), (70), 90, 90 х 8
    Пресс. Подъём корпуса на наклонной скамье — 15 х 3      ← у пресса «повторы х подходы»
    *9,5 раз в отказ                                         ← сноска к подходу с меткой *

(вес) — разминочный подход. Метки сносок: *, **, ***, ^, °, ¢ и их сочетания (*^).
Если в сноске есть «N раз», в подход пишется N повторов вместо планового.
"""
import re

# Полные названия из заметок → названия в журнале (чтобы история не делилась на два упражнения)
NAME_MAP = {
    'Жим штанги лежа на горизонтальной скамье': 'Жим лёжа',
    'Жим гантелей на наклонной скамье': 'Жим гантелей под наклоном',
    'Сведение рук в тренажере «Бабочка»': 'Сведение рук в тренажёре «бабочка»',
    'Разгибание рук на верхнем блоке с канатной рукоятью': 'Тяга каната в блоке',
    'Жим гантелей сидя вверх': 'Жим гантелей сидя вверх',
    'Подъём корпуса на наклонной скамье': 'Пресс на наклонной скамье',
    'Подъем корпуса на наклонной скамье': 'Пресс на наклонной скамье',
    'Тяга вертикального блока': 'Тяга вертикального блока',
    'Тяга горизонтального блока': 'Тяга горизонтального блока',
    'Тяга каната ко лбу': 'Тяга каната ко лбу',
    'Подъем штанги на бицепс стоя (EZ-гриф)': 'Подъём штанги стоя (EZ)',
    'Подъём штанги на бицепс стоя (EZ-гриф)': 'Подъём штанги стоя (EZ)',
    'Гиперэкстензия': 'Гиперэкстензия',
    'Жим ногами в тренажере': 'Жим ногами',
    'Разгибание ног в тренажере сидя': 'Разгибания ног сидя',
    'Сгибание ног в тренажере лежа': 'Сгибания ног лёжа',
    'Махи гантелей в стороны стоя': 'Махи гантелями стоя',
}
REPS_X_SETS = {'Пресс на наклонной скамье'}   # записываются как «повторы х подходы»

HEAD = re.compile(r'^(\d{2})\.(\d{2})\.(\d{4})\.\s*(.+?)\s*$')
EX = re.compile(r'^([^.]+)\.\s*(.+?)\s+[—–]\s*(.+?)\s*[хxХX×]\s*(\d+)\s*([*^°¢]*)\s*$')
MARK_TOKENS = re.compile(r'\*+|\^+|°+|¢+')
FOOT = re.compile(r'^(\*+|\^+|°+|¢+)\s*(.+)$')


def num(s):
    v = float(s.replace(',', '.'))
    return int(v) if v == int(v) else v


def tokens(marks):
    return MARK_TOKENS.findall(marks or '')


def parse(text):
    # склеиваем строки, начинающиеся с тире, с предыдущей
    lines = []
    for raw in text.splitlines():
        s = raw.strip()
        if s.startswith('—') and lines:
            lines[-1] = lines[-1].rstrip() + ' ' + s
        else:
            lines.append(s)

    blocks, cur = [], None
    for s in lines:
        if not s or set(s) <= {'_'}:
            continue
        m = HEAD.match(s)
        if m:
            d, mo, y, plan = m.groups()
            cur = dict(date=f'{y}-{mo}-{d}', plan=plan, ex=[], notes={})
            blocks.append(cur)
            continue
        if cur is None:
            continue
        m = EX.match(s)
        if m:
            group, name, body, last, tail = m.groups()
            cur['ex'].append(dict(group=group.strip(), name=name.strip(), body=body, last=int(last), tail=tail))
            continue
        m = FOOT.match(s)
        if m:
            cur['notes'][m.group(1)] = m.group(2).strip()
            continue
        raise ValueError(f'Не понял строку: {s!r}')

    sessions, sets = [], []
    for b in blocks:
        sid = 's' + b['date'].replace('-', '')
        comments = []
        order = 0
        for e in b['ex']:
            name = NAME_MAP.get(e['name'], e['name'])
            tail_notes = [b['notes'].get(t, '') for t in tokens(e['tail'])]
            if any('НЕ РАЗРЕШИЛ' in n.upper() for n in tail_notes):
                comments.append(f'{name}: {tail_notes[0].strip().lower()}')
                continue
            order += 1
            if name in REPS_X_SETS:
                reps = int(e['body'].strip().rstrip('*^°¢'))
                for k in range(e['last']):
                    sets.append(row(sid, b, order, name, e['group'], k + 1, '', reps, reps, 0, ''))
                continue
            items = [x.strip() for x in e['body'].split(',') if x.strip()]
            target = e['last']
            for k, it in enumerate(items):
                m = re.match(r'^(\()?\s*([\d.,]+)\s*\)?\s*([*^°¢]*)$', it)
                if not m:
                    raise ValueError(f'{b["date"]} {name}: не понял подход {it!r}')
                warm = 1 if m.group(1) else 0
                w = num(m.group(2))
                reps, tgt, notes = target, target, []
                for t in tokens(m.group(3)):
                    n = b['notes'].get(t)
                    if n is None:
                        raise ValueError(f'{b["date"]}: нет сноски {t}')
                    mm = re.search(r'надо было\s+(\d+).*?сделал\D*(\d+)', n, re.I)
                    if mm:
                        tgt, reps = int(mm.group(1)), int(mm.group(2))
                    else:
                        mm = re.search(r'(\d+(?:[.,]\d+)?)\s*раз', n)
                        if mm:
                            reps = int(float(mm.group(1).replace(',', '.')))
                    pure = re.fullmatch(r'\d+(?:[.,]\d+)?\s*раз[а]?', n.strip())
                    notes.append(f'{reps} вместо {tgt}' if pure else n)
                sets.append(row(sid, b, order, name, e['group'], k + 1, w, reps, tgt, warm, '; '.join(notes)))
        sessions.append([sid, b['date'], b['plan'], '', '', '', '', '; '.join(comments), 'import', ''])
    return sessions, sets


def row(sid, b, order, name, group, set_no, w, reps, tgt, warm, note):
    return [sid, b['date'], b['plan'], order, name, group, set_no, w, reps, tgt, warm, note, '']


if __name__ == '__main__':
    import sys, json
    s, x = parse(open(sys.argv[1], encoding='utf-8').read())
    print(len(s), 'sessions', len(x), 'sets')
    for r in x:
        if r[11] or r[10]:
            print(r[1], r[4], r[6], r[7], r[8], '/', r[9], 'W' if r[10] else '', r[11])
    for r in s:
        if r[7]: print('comment', r[1], r[7])
