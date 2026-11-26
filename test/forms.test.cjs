const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const {harness}=require('./main-harness.cjs');
test('Codex forms are isolated by provider and thread; failed sends remain pending',async()=>{
 const h=harness(),cwd=fs.mkdtempSync(path.join(os.tmpdir(),'pets-form-')),dir=path.join(cwd,'.session-pets/forms');fs.mkdirSync(dir,{recursive:true});const sid='11111111-1111-1111-1111-111111111111';
 h.codex.rows=[{sessionId:sid,cwd}];const form={provider:'codex',sessionId:sid,cwd,title:'Test',items:[{id:'choice',kind:'question',heading:'Choice',input:{type:'radio',options:['Yes','No']}}]};
 fs.writeFileSync(path.join(dir,'test.json'),JSON.stringify(form));fs.writeFileSync(path.join(dir,'other.json'),JSON.stringify({...form,sessionId:'another'}));
 const rows=await h.handlers.get('list-forms')({},sid,'codex');assert.equal(rows.length,1);const id=rows[0].id;
 assert.equal((await h.handlers.get('open-form')({},{id})).ok,true);
 h.codex.send=async()=>{throw Error('timeout')};assert.equal((await h.handlers.get('submit-form')({},{id,answers:{choice:'Yes'}})).ok,false);assert.ok(fs.existsSync(path.join(dir,'test.json')));
 let delivered;h.codex.send=async(...args)=>{delivered=args;return{ok:true,mode:'test'}};
 assert.equal((await h.handlers.get('submit-form')({},{id,answers:{choice:'Yes'}})).ok,true);assert.equal(delivered[0],sid);assert.match(delivered[1],/Yes/);assert.ok(fs.existsSync(path.join(dir,'done/test.answer.json')));assert.ok(!fs.existsSync(path.join(dir,'test.json')));assert.ok(fs.existsSync(path.join(dir,'other.json')));
 assert.equal((await h.handlers.get('open-form')({},{id:'../../etc/passwd'})).ok,false);h.codex.close();
});
test('폼 본문 서식: escape 유지 + 식별자 자동 코드·긴 문단 문장 분리·선택지 부연', () => {
 const h = harness();
 const html = h.context.renderFormHtml({ title: 't', items: [{ id: 'a', kind: 'issue', heading: 'h',
  detail: '<img src=x onerror=alert(1)> `a<b>` 는 fetchWithAuth 과 retry=false 를 씁니다. 두 번째 문장은 v1.2.3 버전 얘기입니다. 세 번째 문장도 충분히 길게 써서 문단 길이를 넘깁니다. 네 번째 문장입니다.',
  input: { type: 'radio', options: ['지금 수정 (화면 공통 처리)', '나중에'] } }] }, { id: 'x' });
 const body = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
 assert.ok(!/<img/.test(body), 'raw HTML must be escaped');
 assert.match(body, /<code>a&lt;b&gt;<\/code>/);
 assert.match(body, /<code>fetchWithAuth<\/code>/);
 assert.match(body, /<code>retry=false<\/code>/);
 assert.ok(!/<code>v1\.2\.3<\/code>/.test(body) && /v1\.2\.3/.test(body), 'version numbers stay plain and unsplit');
 assert.match(body, /<ul class="sents">/);
 assert.match(body, /value="지금 수정 \(화면 공통 처리\)"/);
 assert.match(body, /<span class="osub">화면 공통 처리<\/span>/);
});
test('폼 요약·흐름도·비교표 렌더 + escape', () => {
 const h = harness();
 const html = h.context.renderFormHtml({ title: 't', items: [{ id: 'a', kind: 'issue', heading: 'h', summary: '<b>x</b> 결론',
  diagram: [{ label: '현재', steps: ['A', { text: '<script>1</script>', tone: 'bad', note: 'n' }] }, { label: '후', steps: [{ text: 'C', tone: 'nope' }] }],
  table: { columns: ['c1'], rows: [['<i>r</i>']] }, input: { type: 'approve' } }, { id: 'b', heading: 'h2', diagram: ['X', 'Y'], input: { type: 'text' } }] }, { id: 'x' });
 const body = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
 assert.ok(!/<script>|<i>r<\/i>|<b>x<\/b>/.test(body), 'user text must be escaped');
 assert.match(body, /<p class="summary">&lt;b&gt;x&lt;\/b&gt; 결론<\/p>/);
 assert.match(body, /class="step t-bad"/);
 assert.ok(!/t-nope/.test(body), 'unknown tone ignored');
 assert.equal((body.match(/<div class="flow">/g) || []).length, 3, 'two rows + one plain-array diagram');
 assert.match(body, /<table class="tbl">/);
});
test('폼 맨 끝 추가 요청 칸: 렌더되고, 적으면 답변 끝에 붙고, 비우면 안 붙는다', () => {
 const h = harness();
 const form = { title: 't', items: [{ id: 'a', heading: '질문 A', input: { type: 'approve' } }] };
 const html = h.context.renderFormHtml(form, { id: 'x' });
 assert.match(html, /<textarea id="extra"/);
 const withExtra = h.context.formatAnswers(form, { a: '승인', __extra: '테스트도 돌려 주세요\n그리고 README도' });
 assert.match(withExtra, /■ 추가 요청/);
 assert.match(withExtra, /테스트도 돌려 주세요\n    그리고 README도/);
 assert.ok(!/추가 요청/.test(h.context.formatAnswers(form, { a: '승인' })));
 // 추가 요청 칸 첨부: 글 없이 파일만 있어도 절을 만들고 경로 목록을 붙인다
 assert.match(html, /<div class="atts" id="atts" hidden>/);
 const onlyFiles = h.context.formatAnswers(form, { a: '승인', __extraFiles: ['/x/attachments/2026-11-09/1-a-shot.png'] });
 assert.match(onlyFiles, /■ 추가 요청[^\n]*\n\n\[첨부 파일 1개[^\]]*\]\n- \/x\/attachments\/2026-11-09\/1-a-shot\.png/);
});
test('폼 본문의 http(s) 링크는 <a>로(코드 글꼴로 바뀌지 않음), 마크다운 [글](url)도, javascript:는 글자로', () => {
 const h = harness();
 const html = h.context.renderFormHtml({ title: 't', intro: '목업: https://example.com/mock 확인', items: [{ id: 'a', kind: 'question', heading: 'h',
  detail: '[시안](https://e.com/p?q=1) 그리고 (https://e.com/b). 나쁜 [x](javascript:alert(1))', input: { type: 'radio', options: ['a'] } }] }, { id: 'x' });
 assert.match(html, /<a href="https:\/\/example\.com\/mock">https:\/\/example\.com\/mock<\/a> 확인/);
 assert.match(html, /<a href="https:\/\/e\.com\/p\?q=1">시안<\/a>/);
 assert.match(html, /<a href="https:\/\/e\.com\/b">https:\/\/e\.com\/b<\/a>\)/);
 assert.ok(!/href="javascript/.test(html));
});
test('폼 화면도 고른 글 우클릭 메뉴(복사·새 메모로 추가), 화면 스크립트 문법 정상', () => {
 const h = harness();
 const html = h.context.renderFormHtml({ title: 't', items: [{ id: 'a', kind: 'issue', heading: 'h', detail: '```sh\nls\n```' }] }, { id: 'x' });
 assert.match(html, /id="ctx"[^>]*hidden/); assert.match(html, /data-act="memo"/);
 const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
 for (const s of scripts) new Function(s); // 템플릿 문자열 안이라 백틱·\n 이스케이프가 깨지면 여기서 걸린다
 assert.ok(scripts.some(s => s.includes("window.sessionForm.addMemo(code ? FENCE + '\\n'")));
});
test('보낸 폼 읽기 전용: 답을 채우고 입력을 막는 스크립트·돌아가기 버튼, 폼 응답 턴에 formId(같은 세션·가까운 시각만)', () => {
 const h = harness();
 const form = { sessionId: 'S1', title: 't', items: [{ id: 'a', heading: 'h', input: { type: 'radio', options: ['x', 'y'] } }] };
 const html = h.context.renderFormHtml(form, { id: 'f1', readonly: true, answers: { a: { choice: 'y', note: '참고' }, __extra: '더' }, answeredAt: Date.UTC(2026, 10, 1) });
 assert.match(html, /보낸 응답 · 읽기 전용/); assert.match(html, /id="roback"/); assert.match(html, /<footer class="ro">/);
 for (const m of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new Function(m[1]);
 assert.ok(!/id="roback"/.test(h.context.renderFormHtml(form, { id: 'f1' })), '평소 폼엔 없음');
 // formId 달기: 임시 HOME의 공용 폴더 done/
 const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-ro-')), done = path.join(home, 'Library/claude-session-pets-forms/done'); fs.mkdirSync(done, { recursive: true });
 const old = process.env.HOME; process.env.HOME = home;
 try {
  const put = (id, sid, at) => { fs.writeFileSync(path.join(done, id + '.json'), JSON.stringify({ ...form, sessionId: sid })); const f = path.join(done, id + '.answer.json'); fs.writeFileSync(f, '{}'); fs.utimesSync(f, at / 1000, at / 1000); };
  const T = Date.UTC(2026, 10, 2, 3, 0);
  put('mine', 'S1', T + 2000); put('other', 'S2', T + 500); put('old', 'S1', T - 3600e3);
  const turns = [{ prompt: '아래는 사용자가 입력 폼에 채워 보낸 응답입니다. 이 결정에 따라…\n■ h', askMs: T }, { prompt: '그냥 요청', askMs: T }];
  h.context.annotateFormTurns(turns, 'S1');
  assert.equal(turns[0].formId, 'mine'); assert.equal(turns[1].formId, undefined);
  fs.mkdirSync('/tmp/session-pets-test-data', { recursive: true }); assert.equal(h.context.answeredFormHtmlFile('mine').ok, true);
  assert.equal(h.context.answeredFormHtmlFile('../x').ok, false);
 } finally { process.env.HOME = old; }
});
