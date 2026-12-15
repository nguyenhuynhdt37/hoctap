const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('../node_modules/typescript');
function load(relative) {
  const file = path.resolve(__dirname, '../src/components/user/assistant', relative);
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020}}).outputText;
  const mod = {exports: {}};
  new Function('module', 'exports', 'require', code)(mod, mod.exports, id => require(require.resolve(id, {paths: [path.dirname(file)]})));
  return mod.exports;
}

test('two chat surfaces share draft and messages while another account is isolated', () => {
  const {createConversationStore} = load('conversation-store.ts');
  const shared = createConversationStore(), other = createConversationStore();
  const updates = [];
  const stop = shared.subscribe(state => updates.push(state.draft));
  shared.getState().setDraft('Bản nháp');
  assert.equal(shared.getState().draft, 'Bản nháp');
  shared.getState().setMessages([{id: 'u1', role: 'user', content: 'Chào', timestamp: new Date()}]);
  shared.getState().setMessages(old => [...old, {id: 'a1', role: 'assistant', content: 'Chào bạn', timestamp: new Date()}]);
  assert.equal(shared.getState().messages.length, 2);
  assert.equal(other.getState().messages.length, 0);
  assert.equal(other.getState().draft, '');
  assert.ok(updates.includes('Bản nháp'));
  stop();
});

test('new conversation clears its messages and preserves an in-flight draft explicitly', () => {
  const {createConversationStore} = load('conversation-store.ts');
  const store = createConversationStore();
  store.getState().setDraft('Hỏi tiếp sau khi dừng');
  store.getState().setThreadId('thread-a');
  store.getState().setMessages([{id: '1', role: 'user', content: 'Câu cũ'}]);
  store.getState().setSending(true);
  assert.equal(store.getState().draft, 'Hỏi tiếp sau khi dừng');
  assert.equal(store.getState().sending, true);
  store.getState().setSending(false);
  store.getState().resetThread('thread-b');
  assert.deepEqual(store.getState().messages, []);
  assert.equal(store.getState().threadId, 'thread-b');
});

test('source navigation retains only valid lesson timestamps, internal paths, and safe resource URLs', () => {
  const {sourceDestination} = load('source-navigation.ts');
  assert.deepEqual(sourceDestination({lesson_id:'lesson-1',timestamp_seconds:32}), {lessonId:'lesson-1',seconds:32});
  assert.deepEqual(sourceDestination({lesson_id:'lesson-1',timestamp_seconds:-1}), {lessonId:'lesson-1'});
  assert.deepEqual(sourceDestination({lesson_id:'lesson-1',timestamp_seconds:NaN}), {lessonId:'lesson-1'});
  assert.deepEqual(sourceDestination({url_path:'/course/toan-12'}), {path:'/course/toan-12'});
  assert.deepEqual(sourceDestination({url_path:'/learning/toan-12?lesson_id=1'}), {path:'/learning/toan-12?lesson_id=1'});
  assert.equal(sourceDestination({url_path:'//evil.com/phish'}), null);
  assert.equal(sourceDestination({resource_url:'javascript:alert(1)'}), null);
  assert.deepEqual(sourceDestination({resource_url:'https://example.com/lesson'}), {url:'https://example.com/lesson'});
});

test('conversation history drawer uses opaque Cloudy Blue surface and close button', () => {
  const historySrc = fs.readFileSync(path.resolve(__dirname, '../src/components/user/assistant/conversation-history.tsx'), 'utf8');
  const panelSrc = fs.readFileSync(path.resolve(__dirname, '../src/components/user/assistant/account-panel.tsx'), 'utf8');
  assert.ok(historySrc.includes('flex h-full flex-col bg-surface'));
  assert.ok(!historySrc.includes('bg-primary-light/40'));
  assert.ok(historySrc.includes('aria-label="Đóng lịch sử"'));
  assert.ok(panelSrc.includes('LiveContextBar'));
  assert.ok(panelSrc.includes('onActionPrompt'));
});

test('rich cards render course thumbnails, video moments with struggle hints, and quick actions', () => {
  const React = require('../node_modules/react');
  const {renderToStaticMarkup} = require('../node_modules/react-dom/server');
  const file = path.resolve(__dirname, '../src/components/user/learning_detail/chat/rich-cards.tsx');
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX}}).outputText;
  const mod = {exports: {}};
  function resolve(id) {
    if (id === 'react' || id === 'react/jsx-runtime') return require(require.resolve(id, {paths: [path.dirname(file)]}));
    if (id === 'pulsoicon-react') return new Proxy({}, {get: () => () => null});
    if (id === '@/components/ui/button') return {Button: ({children, leftIcon, ...props}) => React.createElement('button', props, leftIcon, children)};
    if (id === '@/lib/utils/helpers/image') return {getImageUrl: url => url};
    return require(require.resolve(id, {paths: [path.dirname(file)]}));
  }
  new Function('module', 'exports', 'require', code)(mod, mod.exports, resolve);
  const {CourseRichCards, VideoMomentCards, AssistantActionBar} = mod.exports;
  const html = renderToStaticMarkup(React.createElement(React.Fragment, null,
    React.createElement(CourseRichCards, {
      courses: [{source_type: 'course', course_id: 'c1', course_title: 'Toán 12 Chuyên đề', thumbnail_url: 'https://cdn.test/toan.jpg', url_path: '/course/toan-12', price: '0', level: 'THPT'}],
      onSourceClick: () => {},
    }),
    React.createElement(VideoMomentCards, {
      videos: [{source_type: 'video', lesson_id: 'l1', lesson_title: 'Đạo hàm cơ bản', thumbnail_url: 'https://img.youtube.com/vi/abc/hqdefault.jpg', timestamp_seconds: 95, duration_seconds: 600, difficulty_hint: 'Bạn vừa tua lại 3 lần quanh mốc 01:30'}],
      currentLessonId: 'l1',
      onSourceClick: () => {},
    }),
    React.createElement(AssistantActionBar, {
      actions: [{source_type: 'action', action_kind: 'seek', action_label: 'Tua lại 15 giây (01:20)', lesson_id: 'l1', timestamp_seconds: 80}],
      onSourceClick: () => {},
      onActionPrompt: () => {},
    }),
  ));
  assert.ok(html.includes('Toán 12 Chuyên đề'));
  assert.ok(html.includes('https://cdn.test/toan.jpg'));
  assert.ok(html.includes('Xem khóa học'));
  assert.ok(html.includes('Đạo hàm cơ bản'));
  assert.ok(html.includes('Tua tới 01:35'));
  assert.ok(html.includes('tua lại 3 lần'));
  assert.ok(html.includes('Tua lại 15 giây (01:20)'));
});

test('the chat page hides the floating assistant and preserves the page content', () => {
  const React = require('../node_modules/react');
  const {renderToStaticMarkup} = require('../node_modules/react-dom/server');
  const file = path.resolve(__dirname, '../src/components/user/assistant/assistant-root.tsx');
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX}}).outputText;
  let route = '/chat-sql';
  const passthrough = ({children}) => children;
  const mod = {exports: {}};
  function resolve(id) {
    if (id === 'next/navigation') return {usePathname: () => route};
    if (id === 'pulsoicon-react') return new Proxy({}, {get: () => () => null});
    if (id === 'next/dynamic') return {__esModule:true, default:() => () => null};
    if (id === '@/stores/user') return {useUserStore: selector => selector({user:{id:'owner',roles:['USER']}})};
    if (id === '../learning_detail/agent/agent-context') return {LearningAgentProvider:passthrough,useLearningAgent:()=>({busy:false})};
    if (id === './conversation-context') return {AssistantConversationProvider:passthrough};
    if (id === './voice-provider') return {AssistantVoiceProvider:passthrough,useAssistantVoice:()=>({active:false})};
    if (id === '@/components/ui/button') return {Button:props=>React.createElement('button',props,props.children)};
    return require(require.resolve(id,{paths:[path.dirname(file)]}));
  }
  new Function('module','exports','require',code)(mod,mod.exports,resolve);
  const render = () => renderToStaticMarkup(React.createElement(mod.exports.default,null,React.createElement('main',null,'Existing page')));
  const chat = render();
  assert.ok(chat.includes('Existing page'));
  assert.ok(!chat.includes('Mở Trợ lý Mây Mây'));
  route = '/my-learning';
  assert.ok(render().includes('Mở Trợ lý Mây Mây'));
});

test('a forged action cannot invoke a retired browser or code writer', async () => {
  const React = require('../node_modules/react');
  const file = path.resolve(__dirname,'../src/components/user/learning_detail/agent/action-registry.ts');
  const code = ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
  const mod={exports:{}};
  new Function('module','exports','require',code)(mod,mod.exports,require);
  const snapshot={schema_version:1,page_instance_id:'page-123456',revision:1,route:'/learning/python',lesson_id:'lesson-1'};
  const registry=new mod.exports.ActionRegistry(()=>snapshot);
  let writes=0;
  registry.register('editor.apply_patch',{execute:async()=>{writes++;return {applied:true};},verify:()=>true});
  const result=await registry.dispatch({action_id:'action-1',name:'editor.apply_patch',arguments:{},page_instance_id:snapshot.page_instance_id,context_revision:1,lesson_id:'lesson-1',expires_at:new Date(Date.now()+10000).toISOString(),approval_id:'forged'});
  assert.equal(result.verified,false);
  assert.equal(writes,0);
});

test('chat prerender waits for account hydration without mounting its conversation', () => {
  const React = require('../node_modules/react');
  const {renderToStaticMarkup} = require('../node_modules/react-dom/server');
  const file = path.resolve(__dirname, '../src/components/user/assistant/account-panel.tsx');
  const code = ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const mod={exports:{}};
  function resolve(id) {
    if (id==='react'||id==='react/jsx-runtime') return require(require.resolve(id,{paths:[path.dirname(file)]}));
    if (id==='@/stores/user') return {useUserStore: selector=>selector({user:null})};
    if (id==='./conversation-context') return {useAssistantConversation:()=>{throw new Error('No signed-in conversation');}};
    if (id==='next/navigation') return {useRouter:()=>({})};
    if (id.includes('agent-context')) return {useLearningAgent:()=>null};
    if (id==='./voice-provider') return {useAssistantVoice:()=>null};
    return new Proxy({__esModule:true, default:()=>null},{get:(obj,key)=>key in obj?obj[key]:()=>null});
  }
  new Function('module','exports','require',code)(mod,mod.exports,resolve);
  const html=renderToStaticMarkup(React.createElement(mod.exports.default));
  assert.ok(html.includes('Đang tải tài khoản'));
});


test('stop during run admission cancels the admitted run before observing events', async () => {
  const {admitRun} = load('run-admission.ts');
  const abort = new AbortController();
  let resolveAdmission;
  const cancelled = [];
  const result = admitRun(() => new Promise(resolve => { resolveAdmission = resolve; }), async id => { cancelled.push(id); }, abort.signal);
  abort.abort();
  resolveAdmission({id:'run-admitted'});
  await assert.rejects(result, error => error.name === 'AbortError');
  assert.deepEqual(cancelled, ['run-admitted']);
  let created = false;
  await assert.rejects(admitRun(async () => { created = true; return {id:'unexpected'}; }, async () => {}, abort.signal), error => error.name === 'AbortError');
  assert.equal(created, false);
});
