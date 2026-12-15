"""Durable direct-answer, cancellation and removed-capability integration."""
import asyncio
import os
from types import SimpleNamespace
from uuid import UUID, uuid4
import pytest
from sqlalchemy import select
from tests.integration.test_agent_runtime import isolated_engine, principal, create, poll
from app.agent import runtime
from app.agent.contracts import CreateRun
from app.core.llm import LLMService
from app.db.models.agent import AgentRun, AgentToolCall, AgentEvent
from app.db.models.database import TutorChatMessages

pytestmark = [pytest.mark.asyncio, pytest.mark.skipif(not os.getenv('TEST_DATABASE_ASYNC_URL'), reason='Explicit scratch DB required')]


async def admit(p, session, text):
    async with runtime.AsyncSessionLocal() as db:
        svc = runtime.AgentService(db, SimpleNamespace(id=p.user_id), p.sid)
        result = await svc.create_run_async(CreateRun(session_id=UUID(session['id']), message=text, idempotency_key=uuid4().hex), launch=False)
        return UUID(result['id'])


async def test_streamed_answer_is_saved_once_without_planner_or_browser(principal, monkeypatch):
    p=principal
    session=await create(p, ['mcp.browser_click','video.seek','editor.apply_patch'])
    assert session['capabilities']==[]
    calls=[]
    async def stream(self, prompt, **kwargs):
        calls.append(prompt)
        assert self.messages_override[-1]['content']=='Giải thích phép cộng'
        yield 'Phép cộng '
        yield 'gộp các số.'
    monkeypatch.setattr(LLMService,'stream_model',stream)
    rid=await admit(p,session,'Giải thích phép cộng')
    await runtime._worker(rid,p.user_id,str(p.sid))
    async with runtime.AsyncSessionLocal() as db:
        run=await db.get(AgentRun,rid)
        assert run.state=='completed' and run.response=='Phép cộng gộp các số.'
        assert run.usage['model_calls']==1 and len(calls)==1
        messages=(await db.scalars(select(TutorChatMessages).where(TutorChatMessages.thread_id==run.thread_id,TutorChatMessages.role=='assistant'))).all()
        assert len(messages)==1 and messages[0].content==run.response
        assert (await db.scalars(select(AgentToolCall).where(AgentToolCall.run_id==rid))).all()==[]
        events=(await db.scalars(select(AgentEvent).where(AgentEvent.run_id==rid).order_by(AgentEvent.sequence))).all()
        assert [e.sequence for e in events]==list(range(1,len(events)+1))
        assert ''.join(e.payload['delta'] for e in events if e.type=='message.delta')==run.response


async def test_stop_after_partial_stream_never_saves_a_success(principal, monkeypatch):
    p=principal; session=await create(p)
    blocked=asyncio.Event()
    async def stream(self,prompt,**kwargs):
        yield 'Phản hồi đang viết'
        await blocked.wait()
        yield ' không được lưu'
    monkeypatch.setattr(LLMService,'stream_model',stream)
    rid=await admit(p,session,'Xin chào')
    task=asyncio.create_task(runtime._worker(rid,p.user_id,str(p.sid)))
    try:
        await poll(rid,'message.delta')
        async with runtime.AsyncSessionLocal() as db:
            await runtime.AgentService(db,SimpleNamespace(id=p.user_id),p.sid).cancel_async(rid)
        blocked.set()
        await asyncio.wait_for(task,5)
        async with runtime.AsyncSessionLocal() as db:
            run=await db.get(AgentRun,rid)
            assert run.state=='cancelled' and not run.response
            assert await db.scalar(select(TutorChatMessages.id).where(TutorChatMessages.thread_id==run.thread_id,TutorChatMessages.role=='assistant')) is None
            assert await db.scalar(select(AgentEvent.id).where(AgentEvent.run_id==rid,AgentEvent.type=='run.completed')) is None
    finally:
        blocked.set(); task.cancel(); await asyncio.gather(task,return_exceptions=True)
