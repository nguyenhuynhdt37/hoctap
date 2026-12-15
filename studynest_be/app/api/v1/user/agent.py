"""Authenticated agent lifecycle; replayable SSE never retriggers execution."""
import asyncio
import json
from uuid import UUID

from fastapi import WebSocket, APIRouter, Depends, Header, HTTPException, Query, Request, Response, UploadFile, File
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.contracts import (
    TERMINAL_STATES,
    ActionReceipt,
    ApprovalDecision,
    CreateRun,
    CreateSession,
    ScreenSnapshot,
)
from app.agent.runtime import AgentService
from app.core.deps import AuthorizationService
from app.core.security import AuthError
from app.core.settings import settings
from app.services.shares.auth import AuthService
from app.db.models.agent import AgentEvent
from app.db.sesson import AsyncSessionLocal, get_session

router = APIRouter(prefix="/agent", tags=["USER AGENT"])


async def agent_service(auth: AuthorizationService = Depends(AuthorizationService), db: AsyncSession = Depends(get_session)):
    if not settings.AGENT_ENABLED:
        raise HTTPException(503, "Agent đang được chuẩn bị. Tutor Chat hiện tại vẫn khả dụng.")
    user = await auth.get_current_user()
    sid = await auth.get_current_sid()
    service = AgentService(db, user, sid)
    await service.principal_async()  # học viên/giảng viên hợp lệ; quản trị viên bị từ chối
    return service


@router.post("/sessions", status_code=201)
async def create_session(body: CreateSession, service: AgentService = Depends(agent_service)):
    return await service.create_session_async(body)


@router.get('/tools')
async def tool_status(service: AgentService = Depends(agent_service)):
    await service.principal_async()
    from app.agent.tools import REGISTRY
    mcp = {'connected': False, 'tools': []}
    return {'mcp': mcp, 'internal_tools': [name for name in REGISTRY if not name.startswith('mcp.')]}


@router.put("/sessions/{session_id}/context")
async def update_context(session_id: UUID, body: ScreenSnapshot, service: AgentService = Depends(agent_service)):
    return await service.context_async(session_id, body)


@router.post("/runs", status_code=201)
async def create_run(body: CreateRun, service: AgentService = Depends(agent_service)):
    return await service.create_run_async(body)


@router.get("/runs/{run_id}")
async def read_run(run_id: UUID, service: AgentService = Depends(agent_service)):
    await service.reconcile_async()
    data = service.run_data(await service.get_run_async(run_id))
    final = await service.db.scalar(select(AgentEvent).where(AgentEvent.run_id == run_id, AgentEvent.type.in_(['run.completed', 'run.partially_completed'])).order_by(AgentEvent.sequence.desc()).limit(1))
    data['message'] = final.payload.get('message') if final else None
    return data


@router.post("/runs/{run_id}/cancel")
async def cancel_run(run_id: UUID, service: AgentService = Depends(agent_service)):
    return await service.cancel_async(run_id)


@router.post("/runs/{run_id}/approvals/{approval_id}")
async def approve(run_id: UUID, approval_id: UUID, body: ApprovalDecision, service: AgentService = Depends(agent_service)):
    return await service.approval_async(run_id, approval_id, body)


@router.post("/runs/{run_id}/actions/{action_id}/receipt")
async def receive_receipt(run_id: UUID, action_id: UUID, body: ActionReceipt, service: AgentService = Depends(agent_service)):
    return await service.receipt_async(run_id, action_id, body)


@router.get("/runs/{run_id}/events")
async def events(run_id: UUID, after: int = Query(0, ge=0), last_event_id: str | None = Header(None), service: AgentService = Depends(agent_service)):
    await service.get_run_async(run_id)
    owner, sid = service.user.id, service.auth_sid
    if last_event_id:
        try:
            after = max(after, int(last_event_id))
        except ValueError:
            raise HTTPException(422, "Last-Event-ID phải là event sequence") from None

    async def stream():
        sequence = after
        empty_polls = 0
        yield ": connected\n\n"
        while True:
            async with AsyncSessionLocal() as db:
                from app.db.models.database import User
                user = await db.get(User, owner)
                if user is None:
                    return
                current = AgentService(db, user, sid)
                try:
                    await current.principal_async()
                    await current.reconcile_async()
                    run = await current.get_run_async(run_id)
                except HTTPException:
                    yield 'event: error\ndata: {"error":"Phiên không còn hợp lệ"}\n\n'
                    return
                rows = (await db.scalars(select(AgentEvent).where(AgentEvent.run_id == run_id, AgentEvent.sequence > sequence).order_by(AgentEvent.sequence).limit(100))).all()
                terminal = run.state in TERMINAL_STATES
                for row in rows:
                    sequence = row.sequence
                    event = {"schema_version":1,"id":str(row.id),"run_id":str(run_id),"sequence":row.sequence,
                             "type":row.type,"timestamp":row.created_at.isoformat(),"payload":row.payload}
                    yield f"id: {row.sequence}\ndata: {json.dumps(event,ensure_ascii=False)}\n\n"
                await db.rollback()
            if terminal and len(rows) < 100:
                return
            if rows:
                empty_polls = 0
            else:
                empty_polls += 1
                if empty_polls % 20 == 0:
                    yield ': keepalive\n\n'
            await asyncio.sleep(.5)
    return StreamingResponse(stream(),media_type='text/event-stream',headers={'Cache-Control':'no-cache, no-transform','X-Accel-Buffering':'no'})


@router.get('/metrics')
async def metrics(service: AgentService = Depends(agent_service)):
    from app.agent.maintenance import metrics_async
    return await metrics_async(service.db,service.user.id)


@router.get('/conversation')
async def account_conversation(before: UUID | None = None, thread_id: UUID | None = None, service: AgentService = Depends(agent_service)):
    from app.db.models.database import TutorChatMessages
    from sqlalchemy.orm import selectinload
    await service.principal_async()
    if thread_id:
        from app.db.models.database import TutorChatThreads
        owned = await service.db.scalar(select(TutorChatThreads.id).where(
            TutorChatThreads.id == thread_id, TutorChatThreads.user_id == service.user.id,
            TutorChatThreads.scope == 'account', TutorChatThreads.is_deleted.is_(False)))
        if not owned:
            raise HTTPException(404, 'Không tìm thấy đoạn chat')
        thread = await service.tutor.get_thread_by_id(service.user.id, thread_id)
    else:
        thread = (await service.tutor.get_or_create_account_thread(service.user.id))['thread']
    query = select(TutorChatMessages).where(TutorChatMessages.thread_id == UUID(thread['id']), TutorChatMessages.user_id == service.user.id)
    if before:
        cursor = await service.db.scalar(select(TutorChatMessages).where(TutorChatMessages.id == before,
            TutorChatMessages.thread_id == UUID(thread['id']), TutorChatMessages.user_id == service.user.id))
        if not cursor:
            raise HTTPException(404, 'Không tìm thấy tin nhắn')
        from sqlalchemy import tuple_
        query = query.where(tuple_(TutorChatMessages.created_at, TutorChatMessages.id) < (cursor.created_at, cursor.id))
    rows = (await service.db.scalars(query.options(selectinload(TutorChatMessages.tutor_chat_images)).order_by(TutorChatMessages.created_at.desc(), TutorChatMessages.id.desc()).limit(51))).all()
    selected = rows[:50]
    return {'thread': thread, 'messages': [{'id':str(row.id),'role':row.role,'content':row.content,'sources':row.sources or [],'created_at':row.created_at.isoformat(),'activity':[],'images':[{'id':str(image.id),'url':image.url,'file_size':image.file_size,'mime_type':image.mime_type,'ocr_text':''} for image in row.tutor_chat_images]} for row in reversed(selected)],
            'before': str(selected[-1].id) if len(rows)>50 else None}


@router.get('/conversations')
async def conversation_history(before: UUID | None = None, service: AgentService = Depends(agent_service)):
    from app.db.models.database import TutorChatThreads, TutorChatMessages
    from sqlalchemy import tuple_
    await service.principal_async()
    query = select(TutorChatThreads).where(TutorChatThreads.user_id == service.user.id,
        TutorChatThreads.scope == 'account', TutorChatThreads.is_deleted.is_(False))
    if before:
        cursor = await service.db.scalar(query.where(TutorChatThreads.id == before))
        if not cursor:
            raise HTTPException(404, 'Không tìm thấy đoạn chat')
        query = query.where(tuple_(TutorChatThreads.updated_at, TutorChatThreads.id) < (cursor.updated_at, cursor.id))
    rows = (await service.db.scalars(query.order_by(TutorChatThreads.updated_at.desc(), TutorChatThreads.id.desc()).limit(51))).all()
    ids = [row.id for row in rows[:50]]
    first = select(TutorChatMessages.thread_id, TutorChatMessages.content).where(
        TutorChatMessages.thread_id.in_(ids), TutorChatMessages.user_id == service.user.id,
        TutorChatMessages.role == 'user').distinct(TutorChatMessages.thread_id).order_by(
            TutorChatMessages.thread_id, TutorChatMessages.created_at, TutorChatMessages.id)
    titles = {row[0]: row[1] for row in (await service.db.execute(first)).all()} if ids else {}
    return {'items': [{'id': str(row.id), 'title': (titles.get(row.id) or 'Đoạn chat mới')[:100],
        'updated_at': row.updated_at.isoformat()} for row in rows[:50]],
        'before': str(rows[49].id) if len(rows) > 50 else None}


@router.post('/conversation/{thread_id}/select')
async def select_conversation(thread_id: UUID, service: AgentService = Depends(agent_service)):
    from app.db.models.database import TutorChatThreads
    from sqlalchemy import text, update
    await service.principal_async()
    await service.db.execute(text('SELECT pg_advisory_xact_lock(hashtextextended(:key,0))'),
        {'key': f'account-thread:{service.user.id}'})
    owned = await service.db.scalar(select(TutorChatThreads).where(TutorChatThreads.id == thread_id,
        TutorChatThreads.user_id == service.user.id, TutorChatThreads.scope == 'account', TutorChatThreads.is_deleted.is_(False)))
    if not owned:
        raise HTTPException(404, 'Không tìm thấy đoạn chat')
    await service.db.execute(update(TutorChatThreads).where(TutorChatThreads.user_id == service.user.id,
        TutorChatThreads.scope == 'account', TutorChatThreads.is_active.is_(True)).values(is_active=False))
    await service.db.flush()
    owned.is_active = True
    await service.db.commit()
    return await account_conversation(thread_id=thread_id, service=service)


@router.post('/conversation/new', status_code=201)
async def new_account_conversation(service: AgentService = Depends(agent_service)):
    """Đóng đoạn chat hiện tại và mở đoạn chat mới (đoạn cũ vẫn được giữ nguyên trong DB)."""
    from sqlalchemy import func, update
    from app.db.models.database import TutorChatMessages, TutorChatThreads
    await service.principal_async()
    current = (await service.tutor.get_or_create_account_thread(service.user.id))['thread']
    current_id = UUID(current['id'])
    count = await service.db.scalar(select(func.count(TutorChatMessages.id)).where(
        TutorChatMessages.thread_id == current_id, TutorChatMessages.user_id == service.user.id))
    if not count:
        return {'thread': current, 'messages': [], 'before': None}
    await service.db.execute(update(TutorChatThreads).where(TutorChatThreads.id == current_id).values(is_active=False))
    await service.db.flush()
    thread = (await service.tutor.get_or_create_account_thread(service.user.id))['thread']
    return {'thread': thread, 'messages': [], 'before': None}


@router.get('/github/callback')
async def github_callback_async(
    request: Request,
    state: str = Query(min_length=20, max_length=150),
    code: str | None = Query(default=None, min_length=1, max_length=500),
    error: str | None = Query(default=None, max_length=200),
    auth_service: AuthService = Depends(AuthService),
    authorization: AuthorizationService = Depends(AuthorizationService),
):
    from app.services.shares.github_auth import callback_response_async
    return await callback_response_async(request, state, code, error, auth_service, authorization)


@router.api_route('/github', methods=['GET', 'POST', 'DELETE'])
@router.api_route('/github/{path:path}', methods=['GET', 'POST', 'DELETE'])
async def retired_repo_connection(path: str = '', service: AgentService = Depends(agent_service)):
    await service.principal_async()
    raise HTTPException(410, 'Kết nối repo GitHub của chatbot đã được gỡ.')


from pydantic import BaseModel, Field, ConfigDict, field_validator
from app.core.qwen_voice import VoiceName, normalize_voice


class VoicePreferences(BaseModel):
    model_config = ConfigDict(extra='forbid')
    voice: VoiceName = 'Tina'
    speed: float = Field(default=1, ge=.75, le=1.25)
    mic_threshold: float = Field(default=.012, ge=.008, le=.045)

    @field_validator('voice', mode='before')
    @classmethod
    def migrate_voice(cls, value):
        return normalize_voice(value) if isinstance(value, str) else value


@router.get('/voice-settings')
async def voice_settings(service: AgentService = Depends(agent_service)):
    from app.db.models.learning_memory import LearningMemoryConsent
    await service.principal_async()
    row = await service.db.get(LearningMemoryConsent, service.user.id)
    return VoicePreferences.model_validate((row.voice_settings or {}) if row else {})


@router.put('/voice-settings')
async def save_voice_settings(body: VoicePreferences, service: AgentService = Depends(agent_service)):
    from app.agent.memory import MemoryService
    from app.db.models.learning_memory import LearningMemoryConsent
    await service.principal_async()
    await MemoryService(service.db, service.user.id)._lock_async()
    row = await service.db.get(LearningMemoryConsent, service.user.id)
    if not row:
        row = LearningMemoryConsent(user_id=service.user.id, enabled=True, retention_days=None)
        service.db.add(row)
    row.voice_settings = body.model_dump()
    await service.db.commit()
    return body


@router.get('/lessons/{lesson_id}/destination')
async def lesson_destination(lesson_id: UUID, service: AgentService = Depends(agent_service)):
    await service.principal_async()
    info = await service.tutor.validate_lesson_access(service.user.id, lesson_id)
    return {'course_id': str(info['course'].id), 'course_slug': info['course'].slug, 'lesson_id': str(info['lesson'].id)}


@router.post('/attachments/image')
async def upload_assistant_image(file: UploadFile = File(...), service: AgentService = Depends(agent_service)):
    await service.principal_async()
    from app.agent.multimodal import upload
    return await upload(service.user.id, file)


@router.post('/transcribe')
async def transcribe_assistant_audio(file: UploadFile = File(...), service: AgentService = Depends(agent_service)):
    await service.principal_async()
    from app.agent.multimodal import transcribe
    return await transcribe(service.user.id, file)


@router.post('/dictation-ticket')
async def dictation_ticket(
    response: Response, service: AgentService = Depends(agent_service),
    auth: AuthorizationService = Depends(AuthorizationService),
):
    from app.agent.dictation import ticket

    if (await auth.get_current_identity()).jkt is not None:
        raise AuthError("invalid_dpop_proof", use_dpop_proof=True)
    response.headers["Cache-Control"] = "no-store"
    return await ticket(service)


@router.websocket('/dictation')
async def dictation_stream(websocket: WebSocket):
    from app.agent.dictation import run
    await run(websocket)
