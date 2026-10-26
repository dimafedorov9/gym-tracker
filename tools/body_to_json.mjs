// node tools/body_to_json.mjs tools/history/body.txt → JSON со строками для листа «Замеры»
import fs from 'fs';
const { parseBodyText } = await import('../js/textfmt.js');
const { entries, errors } = parseBodyText(fs.readFileSync(process.argv[2], 'utf8'));
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
const v = x => (x == null ? '' : x);
console.log(JSON.stringify(entries.map(e => ['b' + e.date.replace(/-/g, ''), e.date, v(e.weight), v(e.waist), v(e.chest), v(e.hips), v(e.arm), v(e.thigh), e.photos, e.note, ''])));
