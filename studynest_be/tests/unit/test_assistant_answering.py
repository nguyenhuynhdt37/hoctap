"""Direct Q&A must stream before completion and never execute planner actions."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.agent import runtime


@pytest.mark.asyncio
async def test_answer_stream_reaches_client_before_provider_finishes(monkeypatch):
    started, release = asyncio.Event(), asyncio.Event()
    calls = []
    class Provider:
        provider = '9router'
        primary_model = 'fixture-model'
        last_model = 'fixture-model'
        last_usage = {}
        def __init__(self, **kwargs):
            self.model_override = kwargs.get('model_override')
        async def stream_model(self, prompt, **kwargs):
            calls.append(prompt)
            yield 'Xin chào '
            started.set()
            await release.wait()
            yield 'bạn.'
        async def call_model(self, *args, **kwargs):
            pytest.fail('Text chat must stream without a planner JSON call')
    monkeypatch.setattr('app.core.llm.LLMService', Provider)
    monkeypatch.setattr('app.services.admin.ai_settings.get_chat_model', AsyncMock(return_value='fixture-model'))
    monkeypatch.setattr('app.agent.semantic_memory.schedule_extraction', lambda *args, **kwargs: None)
    service = runtime.AgentService(SimpleNamespace(commit=AsyncMock()), SimpleNamespace(id=uuid4()), uuid4())
    run = SimpleNamespace(id=uuid4(), message='Xin chào', state='created', thread_id=None,
                          input_message_id=None, usage={}, channel='text')
    service._assert_running_async = AsyncMock(return_value=run)
    service._transition_async = AsyncMock()
    service._context_async = AsyncMock(return_value={'conversation': {}, 'memory': []})
    service.session = SimpleNamespace(lesson_id=None, snapshot={}, context_revision=0)
    events = []
    async def emit(row, name, payload):
        events.append((name, payload))
    service._emit_async = emit
    service.finish_async = AsyncMock()
    task = asyncio.create_task(service.run_async(run.id))
    try:
        await asyncio.wait_for(started.wait(), timeout=1)
        assert ('message.delta', {'delta': 'Xin chào '}) in events
        assert not task.done()
        release.set()
        await task
    finally:
        release.set()
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
    assert len(calls) == 1
    service.finish_async.assert_awaited_once_with(run.id, 'Xin chào bạn.', emit_content=False)


def test_question_scope_does_not_treat_open_lesson_as_every_question():
    from app.agent.answering import question_scope
    assert question_scope('Thủ đô Nhật Bản là gì?', has_lesson=True) == 'general'
    assert question_scope('Giải thích đoạn video này', has_lesson=True) == 'lesson'
    assert question_scope('Xem tiến độ các khóa học của tôi', has_lesson=True) == 'account'
    assert question_scope('Tìm khóa học Python', has_lesson=False) == 'catalog'
    assert question_scope('Giải thích kỹ hơn', has_lesson=True, previous='Tôi tên An') == 'general'
    assert question_scope('Giải thích kỹ hơn', has_lesson=True, previous='Tóm tắt bài này') == 'lesson'


def test_citations_are_validated_across_stream_boundaries():
    from app.agent.answering import CitationStream
    stream = CitationStream({1})
    assert stream.feed('Giải thích [') == 'Giải thích '
    assert stream.feed('1] và [9') == '[1] và '
    assert stream.feed('9].') == '[nguồn chưa xác minh].'
    assert stream.finish() == ''


@pytest.mark.asyncio
async def test_streaming_preserves_role_separated_history(monkeypatch):
    import httpx
    from app.core.llm import LLMService
    from app.core.settings import settings
    monkeypatch.setattr(settings, 'NINEROUTER_API_KEY', 'fixture-key')
    monkeypatch.setattr(settings, 'NINEROUTER_BASE_URL', 'https://provider.invalid/v1')
    messages = [{'role': 'system', 'content': 'Instructions'}, {'role': 'user', 'content': 'Old question'},
                {'role': 'assistant', 'content': 'Old answer'}, {'role': 'user', 'content': 'New question'}]
    async def handler(request):
        import json
        assert json.loads(request.content)['messages'] == messages
        return httpx.Response(200, text='data: {"choices":[{"delta":{"content":"OK"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    monkeypatch.setattr('app.core.llm.httpx.AsyncClient', lambda **kwargs: client)
    llm = LLMService(provider_override='9router', model_override='fixture-model', stream_override=True,
                     messages_override=messages)
    assert ''.join([chunk async for chunk in llm.stream_model('fallback prompt', retries=1)]) == 'OK'


@pytest.mark.asyncio
async def test_interrupted_provider_does_not_store_or_announce_completed_answer(monkeypatch):
    class Provider:
        provider, primary_model, last_model, last_usage = '9router', 'fixture', 'fixture', {}
        def __init__(self, **kwargs): self.model_override = 'fixture'
        async def stream_model(self, *args, **kwargs):
            yield 'Phần trả lời đang viết'
            raise RuntimeError('Interrupted provider')
    monkeypatch.setattr('app.core.llm.LLMService', Provider)
    service = runtime.AgentService(SimpleNamespace(commit=AsyncMock()), SimpleNamespace(id=uuid4()), uuid4())
    run = SimpleNamespace(id=uuid4(), message='Chào bạn', usage={}, state='created', input_message_id=None)
    service.session = SimpleNamespace(lesson_id=None)
    service._assert_running_async = AsyncMock(return_value=run)
    service._transition_async = AsyncMock()
    service._context_async = AsyncMock(return_value={})
    service._emit_async = AsyncMock()
    service.finish_async = AsyncMock()
    with pytest.raises(RuntimeError, match='Interrupted provider'):
        await service.run_async(run.id)
    service.finish_async.assert_not_awaited()
    assert any(call.args[1] == 'message.delta' for call in service._emit_async.await_args_list)
    assert not any(call.args[1] == 'run.completed' for call in service._emit_async.await_args_list)


def test_prompt_projection_keeps_recent_turns_without_mutating_history():
    from app.agent.answering import focused_context
    rows = [{'id': str(i), 'role': 'user', 'content': 'x' * 8000} for i in range(12)]
    source = {'conversation': {'uncompacted': rows[:6], 'recent': rows[6:]}, 'navigation': {'huge': True}}
    result = focused_context(source)
    assert 'navigation' not in result
    assert sum(len(row['content']) for row in result['conversation']['recent']) <= 12000
    assert result['conversation']['recent'][-1]['id'] == '11'
    assert result['conversation']['truncated']
    assert all(len(row['content']) == 8000 for row in rows)


def test_catalog_followups_use_real_filters_and_inventory_scope():
    from app.agent.answering import resolve_question
    history = [{'role':'user','content':'Xem tiến độ các khóa học của tôi'},
               {'role':'assistant','content':'Bạn có muốn tìm hiểu khóa học để bắt đầu không?'}]
    for text in ['có', 'toán đi tới 12', '12 ạ', 'bạn có những khóa học nào']:
        scope, args = resolve_question(text, history)
        assert scope == 'catalog', text
        if text in ['12 ạ', 'bạn có những khóa học nào']:
            assert args['grade'] == 12 and args['subject'] == 'toan'
            assert args['query'] == ''
        history += [{'role':'user','content':text}, {'role':'assistant','content':'Các khóa học tìm được.'}]
    assert resolve_question('Giải phương trình x + 2 = 4', history)[0] == 'general'
    assert resolve_question('hi', history)[0] == 'general'
    assert resolve_question('Bạn có những khóa học nào', [])[0] == 'catalog'


@pytest.mark.asyncio
async def test_catalog_followup_actually_reads_catalog_before_answering(monkeypatch):
    class Provider:
        provider, primary_model, last_model, last_usage = 'fixture', 'fixture', 'fixture', {}
        def __init__(self, **kwargs): self.model_override='fixture'
        async def stream_model(self, prompt, **kwargs):
            assert 'Khóa Toán thật' in prompt
            yield 'Khóa Toán thật'
    monkeypatch.setattr('app.core.llm.LLMService', Provider)
    service=runtime.AgentService(SimpleNamespace(commit=AsyncMock()),SimpleNamespace(id=uuid4()),uuid4())
    run=SimpleNamespace(id=uuid4(),message='12 ạ',usage={},state='created',input_message_id=None)
    service.session=SimpleNamespace(lesson_id=None,capabilities=[])
    service._assert_running_async=AsyncMock(return_value=run)
    service._transition_async=AsyncMock()
    service._context_async=AsyncMock(return_value={'conversation':{'recent':[
        {'role':'user','content':'Tìm khóa học Toán'}, {'role':'assistant','content':'Bạn học lớp mấy?'}]}})
    service.execute_tool_async=AsyncMock(return_value={'items':[{'title':'Khóa Toán thật'}]})
    service._emit_async=AsyncMock();service.finish_async=AsyncMock()
    await service.run_async(run.id)
    service.execute_tool_async.assert_awaited_once_with(run.id,'catalog.search_courses',{'query':'','subject':'toan','grade':12})
