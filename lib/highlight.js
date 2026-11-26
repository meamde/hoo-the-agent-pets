'use strict';
/* 코드 블록 문법 색 — 폼 창·최종 보고 창 공용 (Claude Code CLI처럼: 어두운 바탕 + 키워드·문자열·숫자·주석 색, diff는 줄 배경).
 * 외부 라이브러리 없이 정규식 한 번 훑기. 출력은 escape된 텍스트를 <span class="hl-…">로만 감싼다(XSS 안전).
 * 지원: js/ts/jsx/tsx · json · python · sh/bash/zsh/console · diff/patch · go · java/kotlin/swift · rust · c/cpp · css · html/xml · sql · yaml · ruby
 * 언어 표시가 없으면 내용으로 짐작(diff → json → sh → 일반). */

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const words = (s) => new Set(s.split(/\s+/).filter(Boolean));

const KW = {
  js: words('const let var function return if else for while do switch case break continue new delete typeof instanceof in of class extends super this import export from default async await yield try catch finally throw void static get set'),
  lit: words('true false null undefined NaN Infinity None True False nil'),
  ts: words('interface type enum implements namespace declare readonly private public protected abstract as keyof is'),
  py: words('def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield global nonlocal async await del assert self'),
  sh: words('if then else elif fi for do done while until case esac in function return local export echo cd exit set unset source sudo'),
  go: words('package import func return if else for range switch case default break continue go defer chan map struct interface type var const select fallthrough'),
  java: words('class interface enum extends implements public private protected static final abstract return if else for while do switch case break continue new this super try catch finally throw throws import package void val var fun object when is override data sealed open let guard func struct protocol extension self'),
  rust: words('fn let mut const static struct enum impl trait pub use mod crate self super match if else for while loop return break continue as ref move where async await dyn'),
  c: words('int char float double long short unsigned signed void struct union enum typedef static const extern return if else for while do switch case break continue sizeof include define ifdef ifndef endif namespace class public private template typename auto'),
  sql: words('select from where and or not insert into values update set delete create table drop alter join left right inner outer on group by order having limit as distinct union null is in like between case when then else end primary key index'),
  rb: words('def end class module return if elsif else unless for while do yield begin rescue ensure raise require self nil'),
};
const ALIAS = { javascript: 'js', jsx: 'js', mjs: 'js', cjs: 'js', typescript: 'ts', tsx: 'ts', python: 'py', bash: 'sh', zsh: 'sh', shell: 'sh', console: 'sh', patch: 'diff', golang: 'go', kotlin: 'java', kt: 'java', swift: 'java', rs: 'rust', cpp: 'c', 'c++': 'c', h: 'c', hpp: 'c', yml: 'yaml', ruby: 'rb', xml: 'html', svg: 'html', vue: 'html', jsonc: 'json' };

function guess(code) {
  const lines = code.split('\n').filter(l => l.trim());
  if (lines.length && lines.filter(l => /^(\+|-|@@|diff --git|index )/.test(l)).length >= Math.max(2, lines.length * 0.5)) return 'diff';
  if (/^\s*[{[]/.test(code) && /[}\]]\s*$/.test(code) && /"\s*:/.test(code)) return 'json';
  if (/^\s*(\$ |npm |npx |git |cd |ls |brew |pip |python3? |node |curl |echo |export )/m.test(code)) return 'sh';
  if (/^\s*<[a-zA-Z!]/.test(code)) return 'html';
  return 'code';
}

// 한 줄(또는 블록)을 토큰 정규식으로 훑어 span을 붙인다
function tokens(code, lang) {
  const kw = lang === 'ts' ? new Set([...KW.js, ...KW.ts]) : KW[lang] || (lang === 'code' ? new Set([...KW.js, ...KW.py]) : new Set());
  const hashComment = ['py', 'sh', 'yaml', 'rb'].includes(lang);
  const parts = [];
  if (lang === 'sql') parts.push('--[^\n]*');
  if (hashComment) parts.push('#[^\n]*');
  if (!['py', 'sh', 'yaml', 'rb', 'sql', 'json'].includes(lang)) parts.push('\\/\\/[^\n]*', '\\/\\*[\\s\\S]*?\\*\\/');
  if (lang === 'py') parts.push('"""[\\s\\S]*?"""', "'''[\\s\\S]*?'''");
  parts.push('"(?:\\\\.|[^"\\\\\\n])*"', "'(?:\\\\.|[^'\\\\\\n])*'");
  if (['js', 'ts', 'code', 'sh', 'go'].includes(lang)) parts.push('`(?:\\\\.|[^`\\\\])*`');
  parts.push('\\b0x[0-9a-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?\\b');
  if (lang === 'sh') parts.push('\\$\\{?[A-Za-z_][\\w]*\\}?', '(?<=\\s|^)--?[A-Za-z][\\w-]*');
  if (lang === 'py' || lang === 'java') parts.push('@[A-Za-z_][\\w.]*');
  parts.push('[A-Za-z_$][\\w$]*');
  const re = new RegExp(parts.join('|'), 'g');
  let out = '', last = 0, m;
  while ((m = re.exec(code))) {
    const t = m[0]; out += esc(code.slice(last, m.index)); last = m.index + t.length;
    let cls = null;
    if (/^(\/\/|\/\*|#|--(?!\w))/.test(t) && !(lang === 'sh' && /^--?\w/.test(t))) cls = 'cm';
    else if (/^("""|'''|["'`])/.test(t)) {
      // JSON·YAML의 키(뒤에 :)는 속성 색
      cls = (lang === 'json' || lang === 'yaml') && /^\s*:/.test(code.slice(last)) ? 'pr' : 'st';
    }
    else if (/^(0x|\d)/.test(t)) cls = 'nu';
    else if (t[0] === '$' && lang === 'sh') cls = 'va';
    else if (t[0] === '-' && lang === 'sh') cls = 'op';
    else if (t[0] === '@') cls = 'de';
    else if (KW.lit.has(t)) cls = 'li';
    else if (kw.has(lang === 'sql' ? t.toLowerCase() : t)) cls = 'kw';
    else if (/^\s*\(/.test(code.slice(last))) cls = 'fn';
    else if (/^[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*$/.test(t) && lang !== 'sh') cls = 'ty';
    else if (lang === 'yaml' && /^\s*:/.test(code.slice(last))) cls = 'pr';
    out += cls ? `<span class="hl-${cls}">${esc(t)}</span>` : esc(t);
  }
  return out + esc(code.slice(last));
}
function htmlTokens(code) {
  return esc(code).replace(/&lt;(\/?)([A-Za-z][\w:-]*)([\s\S]*?)(\/?)&gt;/g, (_, sl, tag, attrs, end) =>
    `<span class="hl-op">&lt;${sl}</span><span class="hl-kw">${tag}</span>` +
    attrs.replace(/([\w:-]+)(=)(&quot;.*?&quot;|&#39;.*?&#39;)/g, '<span class="hl-pr">$1</span>$2<span class="hl-st">$3</span>') +
    `<span class="hl-op">${end}&gt;</span>`).replace(/&lt;!--[\s\S]*?--&gt;/g, m => `<span class="hl-cm">${m}</span>`);
}
function cssTokens(code) {
  return esc(code).replace(/\/\*[\s\S]*?\*\//g, m => `<span class="hl-cm">${m}</span>`)
    .replace(/([\w-]+)(\s*:)(?=[^{}]*;|[^{}]*$)/g, '<span class="hl-pr">$1</span>$2')
    .replace(/(#[0-9a-fA-F]{3,8}\b|(?<!&#)\b\d+(?:\.\d+)?(?:px|rem|em|%|s|ms|vh|vw)?\b)/g, '<span class="hl-nu">$1</span>');
}
// diff: 줄마다 배경(+ 초록 / - 빨강 / @@ 파랑). 줄 안은 색 없이(가독성 우선, CLI도 동일)
function diffLines(code) {
  return code.split('\n').map(l => {
    const cls = /^(\+\+\+|---)\s/.test(l) ? 'dh' : l[0] === '+' ? 'da' : l[0] === '-' ? 'dd' : /^@@/.test(l) ? 'dc' : /^(diff --git|index )/.test(l) ? 'dh' : '';
    return `<span class="hl-line${cls ? ' hl-' + cls : ''}">${esc(l) || ' '}</span>`;
  }).join('');
}

// 코드 블록 하나 → <figure class="code"> (위 언어 이름 + 본문)
// 목록 안 코드 블록은 줄마다 목록 들여쓰기가 붙어 온다 → 빈 줄 빼고 공통 앞 공백을 걷어 낸다(복사하면 들여쓰기가 이상하던 원인)
function dedent(code) {
  const lines = code.split('\n');
  let min = Infinity;
  for (const l of lines) { if (!l.trim()) continue; const n = l.match(/^[ \t]*/)[0].length; if (n < min) min = n; }
  return min && min !== Infinity ? lines.map(l => l.slice(Math.min(min, l.match(/^[ \t]*/)[0].length))).join('\n') : code;
}
function codeBlock(code, langRaw) {
  code = dedent(String(code).replace(/\n$/, ''));
  let lang = String(langRaw || '').toLowerCase().trim(); lang = ALIAS[lang] || lang;
  const known = ['js', 'ts', 'py', 'sh', 'go', 'java', 'rust', 'c', 'sql', 'rb', 'json', 'diff', 'html', 'css', 'yaml'];
  if (!lang) lang = guess(code); else if (!known.includes(lang)) lang = 'code';
  const body = lang === 'diff' ? diffLines(code) : lang === 'html' ? htmlTokens(code) : lang === 'css' ? cssTokens(code) : tokens(code, lang);
  const label = String(langRaw || (lang === 'code' ? '' : lang)).trim();
  return `<figure class="code${lang === 'diff' ? ' is-diff' : ''}"><div class="code-bar">${label ? `<figcaption>${esc(label)}</figcaption>` : '<span></span>'}<span class="code-btns"><button class="code-memo" type="button" aria-label="코드를 새 메모로 추가">메모에 추가</button><button class="code-copy" type="button" aria-label="코드 복사">복사</button></span></div><pre><code>${body}</code></pre></figure>`;
}

// Claude Code CLI 느낌의 어두운 코드 테마 (밝은 문서 위에서도 코드가 또렷하게)
const HL_CSS = `
  figure.code{margin:.8em 0;border-radius:10px;overflow:hidden;background:#1f1d1b;border:1px solid #2e2a26}
  figure.code .code-bar{display:flex;align-items:center;justify-content:space-between;padding:6px 8px 0 14px;min-height:28px}
  figure.code figcaption{font:600 11.5px ui-monospace,SFMono-Regular,Menlo,monospace;color:#a59d93;letter-spacing:.02em}
  figure.code .code-btns{display:flex;gap:6px}
  figure.code .code-copy,figure.code .code-memo{font:600 11.5px -apple-system,BlinkMacSystemFont,sans-serif;color:#a59d93;background:transparent;border:1px solid #3a3530;border-radius:6px;padding:2px 9px;cursor:pointer}
  figure.code .code-copy:hover,figure.code .code-memo:hover{color:#e8e3dc;border-color:#5a534b}
  figure.code .code-copy.done,figure.code .code-memo.done{color:#a5d6a7;border-color:#4b6b4e}
  figure.code .code-memo.bad{color:#ef9a9a;border-color:#7a4b48}
  figure.code pre{margin:0;padding:10px 14px 12px;overflow:auto;background:none;border-radius:0;line-height:1.55;color:#e8e3dc}
  figure.code code{font:12.8px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;background:none;color:inherit;padding:0;white-space:pre-wrap;overflow-wrap:anywhere} /* 긴 줄은 CLI처럼 줄바꿈(가로 스크롤 없음) */
  .hl-kw{color:#c792ea}.hl-st{color:#a5d6a7}.hl-nu{color:#f78c6c}.hl-cm{color:#7f7a73;font-style:italic}
  .hl-fn{color:#82aaff}.hl-ty{color:#ffcb6b}.hl-li{color:#ff9e64}.hl-pr{color:#89ddff}.hl-va{color:#f07178}.hl-op{color:#89ddff}.hl-de{color:#ffcb6b}
  figure.is-diff pre{padding:8px 0}
  .hl-line{display:block;padding:0 14px;min-height:1.55em}
  .hl-da{background:rgba(46,160,67,.22);color:#b7f0c1}.hl-dd{background:rgba(229,83,75,.22);color:#ffc4bf}
  .hl-dc{color:#82aaff;background:rgba(130,170,255,.08)}.hl-dh{color:#a59d93;font-weight:600}
`;

// 코드 블록 '복사'·'메모에 추가' 버튼 — 폼·보고 화면 스크립트에 그대로 넣는다(화면에 보이는 그대로가 아니라 코드 글만)
// 메모는 그 세션 작업 폴더의 새 메모로, 펜스(언어 표시 포함)로 감싸 넣는다 → 메모 칸 빠른 복사에 블록 통째로 뜬다. 이 문자열도 템플릿 안이라 백틱은 fromCharCode
const COPY_JS = `
  document.addEventListener('click', async (e) => {
    const b = e.target.closest && e.target.closest('.code-memo'); if (!b || b.disabled) return;
    const fig = b.closest('figure.code'), text = fig.querySelector('code').innerText.replace(/\\n+$/, '');
    const cap = fig.querySelector('figcaption'), lang = cap ? cap.textContent.trim() : '', F = String.fromCharCode(96).repeat(3);
    const api = (window.report && window.report.addMemo) || (window.sessionForm && window.sessionForm.addMemo);
    let r = null; b.disabled = true;
    try { r = api ? await api(F + lang + '\\n' + text + '\\n' + F) : null; } catch (err) {}
    const ok = !!(r && r.ok); b.textContent = ok ? '메모에 넣음' : '메모 실패'; b.classList.add(ok ? 'done' : 'bad');
    setTimeout(() => { b.textContent = '메모에 추가'; b.classList.remove('done', 'bad'); b.disabled = false; }, 1500);
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.code-copy'); if (!b) return;
    const code = b.closest('figure.code').querySelector('code');
    const text = code.innerText.replace(/\\n$/, '');
    const ok = () => { b.textContent = '복사됨'; b.classList.add('done'); setTimeout(() => { b.textContent = '복사'; b.classList.remove('done'); }, 1500); };
    const fallback = () => { const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); ok(); } catch (err) {} t.remove(); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fallback); else fallback();
  });
`;

module.exports = { codeBlock, HL_CSS, COPY_JS, guess, dedent };
