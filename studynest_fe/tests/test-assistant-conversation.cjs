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

test('source navigation retains only valid lesson timestamps and safe resource URLs', () => {
  const {sourceDestination} = load('source-navigation.ts');
  assert.deepEqual(sourceDestination({lesson_id:'lesson-1',timestamp_seconds:32}), {lessonId:'lesson-1',seconds:32});
  assert.deepEqual(sourceDestination({lesson_id:'lesson-1',timestamp_seconds:-1}), {lessonId:'lesson-1'});
  assert.deepEqual(sourceDestination({lesson_id:'lesson-1',timestamp_seconds:NaN}), {lessonId:'lesson-1'});
  assert.equal(sourceDestination({resource_url:'javascript:alert(1)'}), null);
  assert.deepEqual(sourceDestination({resource_url:'https://example.com/lesson'}), {url:'https://example.com/lesson'});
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
