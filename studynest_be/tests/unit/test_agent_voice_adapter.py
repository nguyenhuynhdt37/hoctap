"""Voice delegates to the same bounded answer path; no provider network."""
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4
import pytest
from fastapi import HTTPException
from app.agent import voice


def adapter():
    relay = SimpleNamespace(user=SimpleNamespace(id=uuid4()), user_text='', sources=[], emit=AsyncMock())
    return voice.VoiceAgentAdapter(relay, uuid4(), uuid4())


@pytest.mark.asyncio
async def test_voice_declares_only_answer_delegate():
    declarations = await adapter().declarations_async()
    assert [tool['name'] for tool in declarations] == ['delegate_chat']


@pytest.mark.asyncio
async def test_voice_retired_actions_never_dispatch(monkeypatch):
    delegate = AsyncMock()
    monkeypatch.setattr(voice, 'delegate_voice_turn_async', delegate)
    for name in ['video__seek', 'editor.apply_patch', 'mcp.browser_click', 'api.request', 'data.query_account']:
        result = await adapter().call_async(name, {}, 'forged')
        assert not result['verified'] and not result['persisted']
    delegate.assert_not_awaited()


@pytest.mark.asyncio
async def test_voice_captured_request_uses_stable_owner_session_and_idempotency(monkeypatch):
    current = adapter()
    delegate = AsyncMock(return_value={'verified':True, 'persisted':True, 'spoken_reply':'Giải thích'})
    monkeypatch.setattr(voice, 'delegate_voice_turn_async', delegate)
    for _ in range(2):
        result = await current.call_async('delegate_chat', {}, 'same-call', user_message='Giải thích bài này')
        assert result['verified'] and result['persisted']
    first, second = delegate.await_args_list
    assert first.args == (current.relay.user, current.auth_sid, current.session_id, 'Giải thích bài này')
    assert first.kwargs['idempotency_key'] == second.kwargs['idempotency_key']
    assert first.kwargs['idempotency_key'].endswith(':same-call')


@pytest.mark.asyncio
async def test_voice_failed_or_empty_request_never_reports_saved(monkeypatch):
    current = adapter()
    delegate = AsyncMock(side_effect=HTTPException(403, 'Không có quyền'))
    monkeypatch.setattr(voice, 'delegate_voice_turn_async', delegate)
    assert not (await current.call_async('delegate_chat', {}, 'empty'))['persisted']
    delegate.assert_not_awaited()
    result = await current.call_async('delegate_chat', {'request':'Hỏi bài'}, 'denied')
    assert result == {'verified':False, 'persisted':False, 'spoken_reply':'Không có quyền'}
