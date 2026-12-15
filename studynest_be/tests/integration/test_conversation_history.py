"""Account history can be reopened and continued without losing old messages."""
import os
from types import SimpleNamespace
from uuid import UUID, uuid4
from unittest.mock import AsyncMock
import pytest
from fastapi import HTTPException
from tests.integration.test_agent_runtime import isolated_engine, principal, create
from app.agent import runtime
from app.agent.contracts import CreateRun
from app.api.v1.user.agent import account_conversation, conversation_history, new_account_conversation, select_conversation

pytestmark = [pytest.mark.asyncio, pytest.mark.skipif(not os.getenv('TEST_DATABASE_ASYNC_URL'), reason='Explicit scratch DB required')]

async def test_old_chat_reopens_and_continues_with_owner_isolation(principal):
    p=principal
    session=await create(p)
    async with runtime.AsyncSessionLocal() as db:
        svc=runtime.AgentService(db,SimpleNamespace(id=p.user_id),p.sid)
        first=await svc.create_run_async(CreateRun(session_id=UUID(session['id']),message='Câu hỏi cũ của tôi',idempotency_key=uuid4().hex),launch=False)
        await svc.cancel_async(UUID(first['id']))
        old_id=UUID(first['thread_id'])
        new=await new_account_conversation(service=svc)
        assert new['thread']['id']!=str(old_id)
        history=await conversation_history(service=svc)
        assert any(item['id']==str(old_id) and item['title']=='Câu hỏi cũ của tôi' for item in history['items'])
        reopened=await select_conversation(old_id,service=svc)
        assert reopened['thread']['id']==str(old_id)
        assert reopened['messages'][0]['content']=='Câu hỏi cũ của tôi'
        continued=await svc.create_run_async(CreateRun(session_id=UUID(session['id']),thread_id=old_id,message='Hỏi tiếp',idempotency_key=uuid4().hex),launch=False)
        await svc.cancel_async(UUID(continued['id']))
        loaded=await account_conversation(thread_id=old_id,service=svc)
        assert [item['content'] for item in loaded['messages']]==['Câu hỏi cũ của tôi','Hỏi tiếp']
        # An unauthorized owner must not read or select a known thread ID.
        svc.user=SimpleNamespace(id=uuid4())
        svc.principal_async=AsyncMock()
        for action in [account_conversation, select_conversation]:
            with pytest.raises(HTTPException) as error:
                await action(thread_id=old_id,service=svc)
            assert error.value.status_code==404
            await db.rollback()
