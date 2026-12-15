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


def test_question_scope_recognizes_natural_lesson_and_struggle_queries():
    from app.agent.answering import question_scope
    assert question_scope('Chỗ này khó hiểu quá', has_lesson=True) == 'lesson'
    assert question_scope('Thầy vừa nói gì ở giây này?', has_lesson=True) == 'lesson'
    assert question_scope('Mình hay sai phần nào trong bài?', has_lesson=True) == 'lesson'
    assert question_scope('Giảng lại bước này cho mình nhé', has_lesson=True) == 'lesson'
    assert question_scope('Chỗ này khó hiểu quá', has_lesson=False) == 'general'


def test_focused_context_preserves_live_screen_and_drops_navigation():
    from app.agent.answering import focused_context
    result = focused_context({
        'live_screen': {'lesson_title': 'Hàm số', 'video': {'current_time': 75, 'time_label': '01:15'}},
        'navigation': {'dropped': True},
        'conversation': {'recent': []},
    })
    assert 'navigation' not in result
    assert result['live_screen']['lesson_title'] == 'Hàm số'
    assert result['live_screen']['video']['time_label'] == '01:15'


@pytest.mark.asyncio
async def test_lesson_video_run_reads_deep_context_and_attaches_video_card_and_actions(monkeypatch):
    captured_prompts = []

    class Provider:
        provider, primary_model, last_model, last_usage = 'fixture', 'fixture', 'fixture', {}
        def __init__(self, **kwargs): self.model_override = 'fixture'
        async def stream_model(self, prompt, **kwargs):
            captured_prompts.append(prompt)
            yield 'Mình giải thích đoạn 01:35 cho bạn nhé.'

    monkeypatch.setattr('app.core.llm.LLMService', Provider)
    lesson_id = uuid4()
    service = runtime.AgentService(SimpleNamespace(commit=AsyncMock()), SimpleNamespace(id=uuid4()), uuid4())
    run = SimpleNamespace(id=uuid4(), message='Chỗ này khó hiểu quá', usage={}, state='created', input_message_id=None)
    snapshot = {
        'route': '/learning/toan-12',
        'lesson_title': 'Đạo hàm cơ bản',
        'lesson_type': 'video',
        'video': {
            'current_time': 95,
            'duration': 600,
            'is_playing': False,
            'rewind_count': 3,
            'replayed_seconds': [90],
            'struggle_summary': 'Đã tua lại 3 lần quanh 01:30',
        },
    }
    service.session = SimpleNamespace(lesson_id=lesson_id, capabilities=[], snapshot=snapshot)
    service._assert_running_async = AsyncMock(return_value=run)
    service._transition_async = AsyncMock()
    service._context_async = AsyncMock(return_value={
        'live_screen': {
            'lesson_title': 'Đạo hàm cơ bản',
            'video': {'current_time': 95, 'time_label': '01:35', 'struggle_summary': 'Đã tua lại 3 lần quanh 01:30'},
        },
        'conversation': {'recent': []},
    })
    tool_calls = []

    async def fake_tool(rid, name, args):
        tool_calls.append((name, args))
        if name == 'learning.get_current_lesson':
            return {
                'lesson_id': str(lesson_id),
                'title': 'Đạo hàm cơ bản',
                'lesson_type': 'video',
                'youtube_id': 'abc12345678',
                'thumbnail_url': 'https://img.youtube.com/vi/abc12345678/hqdefault.jpg',
                'duration_seconds': 600,
            }
        if name == 'learning.get_struggle_context':
            return {'difficulty_indicators': ['Bạn vừa tua lại 3 lần quanh mốc 01:30']}
        if name == 'knowledge.search_lesson':
            return {'results': []}
        if name == 'learning.get_lesson_content':
            return {'content': ''}
        if name == 'learning.fetch_video_transcript':
            return {'content': '[01:30] Ta áp dụng quy tắc đạo hàm tổng', 'source': 'youtube'}
        return {}

    service.execute_tool_async = AsyncMock(side_effect=fake_tool)
    service._emit_async = AsyncMock()
    service.finish_async = AsyncMock()
    await service.run_async(run.id)

    called_names = [name for name, _ in tool_calls]
    assert 'learning.get_current_lesson' in called_names
    assert 'learning.get_struggle_context' in called_names
    assert 'knowledge.search_lesson' in called_names
    assert ('learning.get_lesson_content', {'section': 'transcript', 'at_seconds': 95}) in tool_calls
    assert ('learning.fetch_video_transcript', {'section': 'transcript', 'at_seconds': 95}) in tool_calls
    assert captured_prompts and '01:35' in captured_prompts[0] and 'quy tắc đạo hàm tổng' in captured_prompts[0]
    video_cards = [s for s in service.sources if s.get('source_type') == 'video']
    action_cards = [s for s in service.sources if s.get('source_type') == 'action']
    assert len(video_cards) == 1
    assert video_cards[0]['timestamp_seconds'] == 95
    assert video_cards[0]['thumbnail_url'] == 'https://img.youtube.com/vi/abc12345678/hqdefault.jpg'
    assert 'tua lại 3 lần' in (video_cards[0].get('difficulty_hint') or '')
    assert any(a.get('action_kind') == 'seek' and a.get('timestamp_seconds') == 80 for a in action_cards)
    assert any(a.get('action_kind') == 'prompt' for a in action_cards)


@pytest.mark.asyncio
async def test_catalog_run_broadens_when_empty_and_attaches_course_rich_cards(monkeypatch):
    class Provider:
        provider, primary_model, last_model, last_usage = 'fixture', 'fixture', 'fixture', {}
        def __init__(self, **kwargs): self.model_override = 'fixture'
        async def stream_model(self, prompt, **kwargs):
            assert 'Toán THPT Chuyên đề' in prompt
            yield 'Mình gợi ý khóa Toán THPT Chuyên đề.'

    monkeypatch.setattr('app.core.llm.LLMService', Provider)
    service = runtime.AgentService(SimpleNamespace(commit=AsyncMock()), SimpleNamespace(id=uuid4()), uuid4())
    run = SimpleNamespace(id=uuid4(), message='Tìm khóa học Toán lớp 12', usage={}, state='created', input_message_id=None)
    service.session = SimpleNamespace(lesson_id=None, capabilities=[], snapshot={})
    service._assert_running_async = AsyncMock(return_value=run)
    service._transition_async = AsyncMock()
    service._context_async = AsyncMock(return_value={'conversation': {'recent': []}})
    responses = [
        {'items': []},
        {'items': [{
            'id': 'course-1',
            'slug': 'toan-thpt',
            'title': 'Toán THPT Chuyên đề',
            'thumbnail_url': 'https://cdn.example.test/toan.jpg',
            'base_price': 0,
            'currency': 'VND',
            'level': 'THPT',
        }]},
    ]
    service.execute_tool_async = AsyncMock(side_effect=responses)
    service._emit_async = AsyncMock()
    service.finish_async = AsyncMock()
    await service.run_async(run.id)

    assert service.execute_tool_async.await_count == 2
    course_cards = [s for s in service.sources if s.get('source_type') == 'course']
    action_cards = [s for s in service.sources if s.get('source_type') == 'action']
    assert len(course_cards) == 1
    assert course_cards[0]['thumbnail_url'] == 'https://cdn.example.test/toan.jpg'
    assert course_cards[0]['url_path'] == '/course/toan-thpt'
    assert course_cards[0]['price'] == '0'
    assert len(action_cards) >= 1
