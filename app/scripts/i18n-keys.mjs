// Every interface string that needs translating: the English text passed to t(), tn() and tk() in src/ and shared/.
// `node scripts/i18n-keys.mjs` prints them as JSON; `--missing <lang>` prints only those missing from a language.
import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []));

export function i18nKeys() {
  const keys = new Set();
  for (const f of [...walk(path.join(root, 'src')), ...walk(path.join(root, 'shared'))]) {
    const src = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const name = n.expression.text;
        const lit = (a) => a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) ? a.text : null;
        if (name === 't' || name === 'tk') { const k = lit(n.arguments[0]); if (k) keys.add(k); }
        if (name === 'tn') for (const a of n.arguments.slice(1, 3)) { const k = lit(a); if (k) keys.add(k); }
      }
      ts.forEachChild(n, visit);
    };
    visit(src);
  }
  return [...keys].sort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const keys = i18nKeys();
  const i = process.argv.indexOf('--missing');
  if (i > 0) {
    const file = path.join(root, 'src', 'locales', `${process.argv[i + 1]}.json`);
    const have = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    console.log(JSON.stringify(keys.filter((k) => !have[k]), null, 1));
  } else console.log(JSON.stringify(keys, null, 1));
}
