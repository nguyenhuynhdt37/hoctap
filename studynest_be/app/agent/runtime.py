"""Durable bounded runs with application-owned state, policy and verification.

PostgreSQL is authoritative; SSE is an observation transport. In-process tasks do
not replay mutations after a worker loss. Deadlines reconcile abandoned runs.
"""
import asyncio
import hashlib
import json
import logging
import re
import time
from contextlib import suppress
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError
from sqlalchemy import func, or_, select, text, update
from sqlalchemy.exc import DBAPIError, IntegrityError

from app.agent.contracts import (
    ACTIVE_STATES,
    TERMINAL_STATES,
    ActionReceipt,
    ApprovalDecision,
    CreateRun,
    CreateSession,
    RunState,
    ScreenSnapshot,
    check_transition,
)
from app.agent.tools import REGISTRY, available, result_model
from app.core.settings import settings
from app.db.models.agent import (
    AgentApproval,
    AgentEvent,
    AgentRun,
    AgentSession,
    AgentToolCall,
)
from app.db.models.database import (
    Courses,
    Role,
    Sessions,
    TutorChatMessages,
    TutorChatThreads,
    User,
    UserRoles,
)
from app.db.sesson import AsyncSessionLocal
from app.services.user.tutor_chat import TutorChatService

logger = logging.getLogger(__name__)
TASKS: dict[UUID, asyncio.Task] = {}


def now():
    return datetime.now(timezone.utc)


def aware(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def encoded(value):
    return jsonable_encoder(value)


def digest(value):
    return hashlib.sha256(json.dumps(encoded(value), ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def bounded_json(value, limit=100_000):
    data = encoded(value)
    if len(json.dumps(data, ensure_ascii=False).encode()) > limit:
        raise HTTPException(413, "Kết quả công cụ vượt giới hạn")
    return data


def durable_tool_data(name,value):
    """Memory content has one deletion authority; telemetry carries identifiers only."""
    if not name.startswith('memory.'):
        return value
    if not isinstance(value,dict):
        return {'count':len(value)} if isinstance(value,list) else {}
    allowed={'id','memory_id','scope','status','course_id','lesson_id','count','verified','evidence_kind'}
    result={key:item for key,item in value.items() if key in allowed}
    if isinstance(value.get('proposal'),dict):
        result['proposal']=durable_tool_data(name,value['proposal'])
    if isinstance(value.get('items'),list):
        result['items']=[durable_tool_data(name,item) for item in value['items'] if isinstance(item,dict)]
        result['count']=len(value['items'])
    return result


class AgentService:
    def __init__(self, db, user, auth_sid):
        self.db, self.user, self.auth_sid = db, SimpleNamespace(id=user.id), str(auth_sid)
        self.tutor = TutorChatService(db)
        self.sources = []
        self.session = None
        self.run = None

    async def principal_async(self):
        user = await self.db.scalar(select(User).where(User.id == self.user.id))
        auth = await self.db.scalar(select(Sessions).where(Sessions.id == UUID(self.auth_sid), Sessions.user_id == self.user.id, Sessions.is_revoked.is_(False)))
        if not user or user.is_banned or user.deleted_at or not auth or aware(auth.expired_at) <= now():
            raise HTTPException(401, "Phiên đăng nhập không còn hợp lệ")
        roles = set((await self.db.scalars(select(Role.role_name).join(UserRoles, UserRoles.role_id == Role.id)
            .where(UserRoles.user_id == user.id))).all())
        if not roles & {'USER', 'LECTURER'}:
            raise HTTPException(403, "Mây Mây Co-Pilot chỉ dành cho học viên và giảng viên")
        self.roles = sorted(roles)
        self.user = SimpleNamespace(id=user.id, fullname=user.fullname, learning_goals=user.learning_goals, daily_goal_minutes=user.daily_goal_minutes)
        return user

    async def get_session_async(self, session_id, lock=False):
        stmt = select(AgentSession).where(AgentSession.id == session_id, AgentSession.user_id == self.user.id, AgentSession.auth_session_id == self.auth_sid)
        if lock:
            stmt = stmt.with_for_update()
        session = await self.db.scalar(stmt)
        if not session:
            raise HTTPException(404, "Không tìm thấy phiên agent")
        if aware(session.expires_at) <= now():
            raise HTTPException(410, "Phiên agent đã hết hạn")
        self.session = session
        return session

    async def validate_lesson_async(self, lesson_id=None):
        lesson_id = lesson_id or self.session.lesson_id
        if not lesson_id:
            raise HTTPException(409, "Chưa có bài học hiện tại")
        info = await self.tutor.validate_lesson_access(self.user.id, lesson_id)
        if info['course'].deleted_at or getattr(info['lesson'], 'deleted_at', None):
            raise HTTPException(404, "Bài học không khả dụng")
        if self.session and self.session.course_id and info['course'].id != self.session.course_id:
            raise HTTPException(403, "Bài học không thuộc khóa trong phiên")
        return info

    async def _validate_target_async(self, course_id, lesson_id):
        if lesson_id:
            info = await self.tutor.validate_lesson_access(self.user.id, lesson_id)
            if course_id and info['course'].id != course_id:
                raise HTTPException(403, "Bài học không thuộc khóa đã chọn")
            return info['course'].id
        if course_id:
            from app.services.catalog import public_course
            public = await self.db.scalar(select(Courses.id).where(Courses.id == course_id, public_course()))
            if not public:
                await self.tutor.validate_enrollment(self.user.id, course_id)
        return course_id

    @staticmethod
    def _refuse_admin_area(route):
        if re.match(r'^/admin(?:/|$|\?)', route or ''):
            raise HTTPException(403, "Mây Mây Co-Pilot không hoạt động trong khu vực quản trị")

    async def create_session_async(self, body: CreateSession):
        await self.principal_async()
        self._refuse_admin_area(body.route)
        count=await self.db.scalar(select(func.count(AgentSession.id)).where(AgentSession.user_id==self.user.id,AgentSession.created_at>=now()-timedelta(hours=1)))
        if count >= getattr(settings,'AGENT_MAX_SESSIONS_PER_HOUR',60):
            raise HTTPException(429,'Đã vượt giới hạn tạo phiên agent; hãy thử lại sau')
        course_id = await self._validate_target_async(body.course_id, body.lesson_id)
        known = [name for name in dict.fromkeys(body.capabilities) if name in REGISTRY and REGISTRY[name].client]
        session = AgentSession(id=uuid4(), user_id=self.user.id, auth_session_id=self.auth_sid,
                               page_instance_id=body.page_instance_id, route=body.route, course_id=course_id,
                               lesson_id=body.lesson_id, capabilities=known, snapshot={}, context_revision=0,
                               expires_at=now() + timedelta(hours=8))
        self.db.add(session)
        await self.db.commit()
        return self.session_data(session)

    @staticmethod
    def session_data(session):
        return encoded({"id": session.id, "page_instance_id": session.page_instance_id, "route": session.route,
                        "course_id": session.course_id, "lesson_id": session.lesson_id,
                        "capabilities": session.capabilities, "context_revision": session.context_revision,
                        "expires_at": session.expires_at})

    async def context_async(self, session_id, body: ScreenSnapshot):
        await self.principal_async()
        self._refuse_admin_area(body.route)
        session = await self.get_session_async(session_id, lock=True)
        if session.page_instance_id != body.page_instance_id:
            raise HTTPException(409, "Trang không khớp phiên agent")
        if body.revision < session.context_revision:
            raise HTTPException(409, "Context revision cũ")
        data = body.model_dump(mode="json")
        if body.revision == session.context_revision and session.snapshot and digest({k:v for k,v in session.snapshot.items() if k != 'captured_at'}) != digest({k:v for k,v in data.items() if k != 'captured_at'}):
            raise HTTPException(409, "Cùng revision nhưng context khác")
        course_id = await self._validate_target_async(body.course_id, body.lesson_id)
        lesson_changed = session.lesson_id != body.lesson_id
        if lesson_changed:
            runs = (await self.db.scalars(select(AgentRun).where(AgentRun.session_id == session.id, AgentRun.state.in_([x.value for x in ACTIVE_STATES])).with_for_update())).all()
            for run in runs:
                # An authorized navigation owns its expected transition; other changes cancel.
                pending = await self.db.scalar(select(AgentToolCall).where(AgentToolCall.run_id == run.id, AgentToolCall.status == "awaiting_receipt", AgentToolCall.expected_lesson_id == body.lesson_id))
                if pending is None:
                    await self._transition_async(run, RunState.CANCELLED, error="context_changed")
                    await self._close_pending_async(run.id,'cancelled')
                    run.cancelled_at = now()
                    await self._emit_async(run, "run.cancelled", {"reason": "lesson_changed"})
        if body.capabilities is not None:
            session.capabilities = [name for name in dict.fromkeys(body.capabilities) if name in REGISTRY and REGISTRY[name].client]
        session.route, session.course_id, session.lesson_id = body.route, course_id, body.lesson_id
        session.context_revision, session.snapshot, session.updated_at = body.revision, data, now()
        await self.db.commit()
        return self.session_data(session)

    async def get_run_async(self, run_id, lock=False):
        stmt = select(AgentRun).join(AgentSession, AgentSession.id == AgentRun.session_id).where(AgentRun.id == run_id, AgentRun.user_id == self.user.id, AgentSession.auth_session_id == self.auth_sid)
        if lock:
            stmt = stmt.with_for_update(of=AgentRun)
        run = await self.db.scalar(stmt)
        if not run:
            raise HTTPException(404, "Không tìm thấy tác vụ agent")
        self.run = run
        return run

    async def _emit_async(self, run, kind, payload):
        # Allocate in PostgreSQL so a domain service's internal commit cannot
        # permit duplicate or lost sequence numbers across competing workers.
        sequence = await self.db.scalar(update(AgentRun).where(AgentRun.id==run.id)
            .values(next_sequence=AgentRun.next_sequence+1).returning(AgentRun.next_sequence))
        event = AgentEvent(id=uuid4(), run_id=run.id, sequence=sequence, type=kind, payload=bounded_json(payload), created_at=now())
        self.db.add(event)
        run.updated_at = now()
        return event

    async def _transition_async(self, run, state, error=None):
        check_transition(run.state, state)
        run.state, run.updated_at = str(state), now()
        if error:
            run.last_error = error[:500]

    async def _close_pending_async(self,run_id,status):
        await self.db.execute(update(AgentToolCall).where(AgentToolCall.run_id==run_id,
            AgentToolCall.status.in_(['proposed','started','awaiting_receipt']))
            .values(status=status,error='Run ended; action may have committed. Verify actual state before retry.',completed_at=now()))
        await self.db.execute(update(AgentApproval).where(AgentApproval.run_id==run_id,AgentApproval.status=='pending')
            .values(status=status,decided_at=now()))

    async def reconcile_async(self, *, commit=True):
        expired = (await self.db.scalars(select(AgentRun).where(AgentRun.user_id == self.user.id, AgentRun.state.in_([s.value for s in ACTIVE_STATES]), AgentRun.deadline <= now()).with_for_update())).all()
        for run in expired:
            await self._transition_async(run, RunState.EXPIRED, error="deadline_exceeded")
            await self._close_pending_async(run.id,'expired')
            await self._emit_async(run, "run.failed", {"state": "expired", "error": "Đã hết thời gian xử lý; các thay đổi đã thực hiện không tự hoàn tác."})
        if expired and commit:
            await self.db.commit()

    async def create_run_async(self, body: CreateRun, *, launch=True, persist_message=True):
        try:
            return await self._create_run_async(body, launch=launch, persist_message=persist_message)
        except DBAPIError as exc:
            await self.db.rollback()
            code = getattr(exc.orig, "sqlstate", None) or getattr(exc.orig, "pgcode", None)
            constraint = getattr(getattr(exc.orig, "__cause__", None), "constraint_name", None)
            if code in {"40P01", "40001", "55P03"} or (
                isinstance(exc, IntegrityError) and constraint in {
                    "uq_agent_run_active_owner", "uq_agent_run_owner_key",
                }
            ):
                raise HTTPException(409, "Tác vụ đang được xử lý; hãy thử lại sau.") from None
            raise
        except HTTPException:
            await self.db.rollback()
            raise

    async def _create_run_async(self, body: CreateRun, *, launch=True, persist_message=True):
        await self.principal_async()
        # Serialize admission across sessions/channels/workers before taking row
        # locks. All helpers below participate in this transaction.
        await self.db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:key,0))"),
                              {"key": f"agent-admission:{self.user.id}"})
        await self.reconcile_async(commit=False)
        request_hash = digest(body.model_dump(mode="json", exclude={"idempotency_key"}))
        existing = await self.db.scalar(select(AgentRun).where(AgentRun.user_id == self.user.id, AgentRun.idempotency_key == body.idempotency_key))
        if existing:
            await self.get_session_async(existing.session_id)
            if existing.request_hash != request_hash:
                raise HTTPException(409, "Idempotency key đã dùng cho yêu cầu khác")
            result = self.run_data(existing)
            await self.db.commit()
            return result
        count=await self.db.scalar(select(func.count(AgentRun.id)).where(AgentRun.user_id==self.user.id,AgentRun.created_at>=now()-timedelta(minutes=1)))
        if count >= getattr(settings,'AGENT_MAX_RUNS_PER_MINUTE',20):
            raise HTTPException(429,'Bạn đang gửi yêu cầu quá nhanh; hãy thử lại sau')
        session = await self.get_session_async(body.session_id, lock=True)
        active = await self.db.scalar(select(AgentRun.id).where(
            AgentRun.user_id == self.user.id, AgentRun.state.in_([s.value for s in ACTIVE_STATES])))
        if active:
            raise HTTPException(409, "Bạn đang có một tác vụ agent khác. Hãy dừng hoặc chờ tác vụ đó.")
        if session.lesson_id:
            await self.validate_lesson_async()
        # Một agent duy nhất, một cuộc hội thoại theo tài khoản ở mọi trang (kể cả trong khóa học);
        # bài/khóa đang mở đi vào qua snapshot màn hình, không tách thread theo bài.
        thread_id = body.thread_id
        if thread_id:
            thread = await self.tutor.get_thread_by_id(self.user.id, thread_id)
            if not thread or thread['scope'] != 'account':
                raise HTTPException(403, "Thread không thuộc tài khoản hiện tại")
        else:
            result = await self.tutor.get_or_create_account_thread(self.user.id, commit=False)
            thread_id = UUID(result['thread']['id'])
        from app.agent.vision import validate_attachments
        attachments = await validate_attachments(self.user.id, body.images)
        input_message_id = uuid4() if persist_message else None
        run = AgentRun(id=uuid4(), user_id=self.user.id, session_id=session.id, thread_id=thread_id,
                       state="created", channel=body.channel, idempotency_key=body.idempotency_key,
                       request_hash=request_hash, message=body.message, response="", plan=[], plan_version=0,
                       current_step=0, next_sequence=0, usage={}, context_revision=session.context_revision,
                       deadline=now() + timedelta(seconds=min(90 if body.images else 60, max(1, settings.AGENT_RUN_MAX_SECONDS))))
        self.db.add(run)
        await self.db.flush()
        await self._emit_async(run, "run.started", {"session_id": str(session.id), "thread_id": str(thread_id) if thread_id else None, "channel": body.channel})
        if thread_id and persist_message:
            user_message = TutorChatMessages(id=input_message_id, thread_id=thread_id, user_id=self.user.id, role="user", content=body.message, sources=[])
            self.db.add(user_message)
            await self.db.flush()
            run.input_message_id = input_message_id
            from app.db.models.database import TutorChatImages
            for image in attachments:
                self.db.add(TutorChatImages(message_id=input_message_id, user_id=self.user.id, **image))
        await self.db.commit()
        if launch:
            start_run(run.id, self.user.id, self.auth_sid)
        return self.run_data(run)

    @staticmethod
    def run_data(run):
        return encoded({"id": run.id, "run_id": run.id, "session_id": run.session_id, "thread_id": run.thread_id,
                        "state": run.state, "plan": run.plan, "plan_version": run.plan_version,
                        "current_step": run.current_step, "response": run.response, "usage": run.usage,
                        "deadline": run.deadline, "last_error": run.last_error, "updated_at": run.updated_at})

    async def cancel_async(self, run_id):
        run = await self.get_run_async(run_id, lock=True)
        if run.state not in TERMINAL_STATES:
            await self._transition_async(run, RunState.CANCELLED)
            await self._close_pending_async(run.id,"cancelled")
            run.cancelled_at = now()
            await self._emit_async(run, "run.cancelled", {"reason": "user_stopped", "committed_actions_rolled_back": False})
            await self.db.commit()
        task = TASKS.get(run_id)
        if task:
            task.cancel()
        return self.run_data(run)

    async def approval_async(self, run_id, approval_id, body: ApprovalDecision):
        await self.principal_async()
        run = await self.get_run_async(run_id, lock=True)
        session = await self.get_session_async(run.session_id)
        approval = await self.db.scalar(select(AgentApproval).where(AgentApproval.id == approval_id, AgentApproval.run_id == run.id, AgentApproval.user_id == self.user.id).with_for_update())
        if not approval:
            raise HTTPException(404, "Không tìm thấy yêu cầu xác nhận")
        if run.state in TERMINAL_STATES or aware(approval.expires_at) <= now():
            raise HTTPException(410, "Yêu cầu xác nhận hết hiệu lực")
        if body.page_instance_id != approval.page_instance_id or body.context_revision != approval.context_revision or session.context_revision != approval.context_revision:
            raise HTTPException(409, "Context đã thay đổi; cần tạo đề xuất mới")
        if approval.status != "pending":
            if approval.status != body.decision:
                raise HTTPException(409, "Xác nhận đã được xử lý")
        else:
            approval.status, approval.decided_at = body.decision, now()
            await self.db.commit()
        return {"approval_id": str(approval.id), "status": approval.status}

    async def receipt_async(self, run_id, action_id, body: ActionReceipt):
        await self.principal_async()
        run = await self.get_run_async(run_id, lock=True)
        call = await self.db.scalar(select(AgentToolCall).where(AgentToolCall.run_id == run.id, AgentToolCall.action_id == action_id).with_for_update())
        if not call:
            raise HTTPException(404, "Không tìm thấy action")
        data = bounded_json(body.model_dump(mode="json"))
        if call.receipt is not None:
            if digest(call.receipt) != digest(data):
                raise HTTPException(409, "Action đã có receipt khác")
            return {"accepted": True, "duplicate": True}
        if run.state in TERMINAL_STATES or not call.expires_at or aware(call.expires_at) <= now():
            raise HTTPException(410, "Action hết hiệu lực")
        if body.page_instance_id != call.expected_page_instance_id or body.context_revision != call.expected_context_revision:
            raise HTTPException(409, "Receipt không khớp trang/revision yêu cầu")
        if body.status == "completed" and body.lesson_id != call.expected_lesson_id:
            raise HTTPException(409, "Receipt không khớp bài đích")
        call.receipt = data
        await self._emit_async(run, "ui.action_receipt", {"action_id": str(action_id), **data})
        await self.db.commit()
        return {"accepted": True, "duplicate": False}

    async def _assert_running_async(self, run_id):
        await self.db.rollback()  # Poll fresh committed state from any worker.
        self.db.expire_all()
        run = await self.get_run_async(run_id, lock=True)
        if run.state in TERMINAL_STATES:
            raise asyncio.CancelledError()
        if aware(run.deadline) <= now():
            raise TimeoutError("run deadline")
        await self.principal_async()
        await self.get_session_async(run.session_id)
        return run

    async def _wait_async(self, run_id, check, timeout):
        limit = time.monotonic() + timeout
        while time.monotonic() < limit:
            await self._assert_running_async(run_id)
            value = await check()
            await self.db.commit()
            if value is not None:
                return value
            await asyncio.sleep(.2)
        raise TimeoutError("tool deadline")

    async def _client_async(self, run_id, call_id, tool, arguments, retry=0):
        run = await self.get_run_async(run_id, lock=True)
        session = await self.get_session_async(run.session_id)
        call = await self.db.get(AgentToolCall, call_id)
        args = dict(arguments)
        target_lesson = session.lesson_id
        origin_lesson = session.lesson_id
        action_id = uuid4()
        call.action_id, call.status = action_id, "awaiting_receipt"
        call.expected_page_instance_id = session.page_instance_id
        call.expected_context_revision = session.context_revision
        call.expected_lesson_id = target_lesson
        call.expires_at = min(aware(run.deadline), now() + timedelta(seconds=tool.timeout_seconds))
        await self._emit_async(run, "ui.action_requested", {"action_id": str(action_id), "name": tool.name,
            "arguments": args, "page_instance_id": session.page_instance_id,
            "context_revision": session.context_revision, "lesson_id": str(session.lesson_id) if session.lesson_id else None,
            "target_lesson_id": str(target_lesson) if target_lesson else None,
            "approval_id": str(call.approval_id) if call.approval_id else None, "expires_at": call.expires_at.isoformat()})
        await self.db.commit()
        async def check():
            value = await self.db.get(AgentToolCall, call_id)
            return value.receipt
        receipt = await self._wait_async(run_id, check, tool.timeout_seconds)
        if receipt['status']=='stale_context' and retry==0 and tool.idempotent and tool.risk == 'read':
            refreshed=await self.get_session_async(self.run.session_id)
            call=await self.db.get(AgentToolCall,call_id)
            if refreshed.page_instance_id==call.expected_page_instance_id and refreshed.lesson_id==origin_lesson and tool.name in available(refreshed):
                call.receipt=None
                await self._emit_async(self.run,'tool.retry',{'tool_call_id':str(call_id),'name':tool.name,'reason':'stale_context','attempt':1})
                await self.db.commit()
                return await self._client_async(run_id,call_id,tool,arguments,retry=1)
        if receipt['status'] != 'completed' or not receipt['verified']:
            raise HTTPException(409, "Không xác minh được thao tác: " + (receipt.get('error') or receipt['status']))
        return {**(receipt.get('result') or {}), "verified": True, "evidence_kind": "client_ui_receipt", "action_id": str(action_id)}

    async def _execute_tool_async(self, run_id, name, arguments):
        run = await self._assert_running_async(run_id)
        session = self.session
        tool = available(session).get(name)
        if tool is None:
            raise HTTPException(403, "Công cụ không khả dụng trong phiên này")
        args = tool.input_model.model_validate(arguments)
        if not name.startswith(("catalog.", "memory.", "data.")):
            await self.validate_lesson_async()
        if name.startswith(('editor.','code.')):
            from app.db.models.database import LessonCodes
            snapshot_exercise = (session.snapshot or {}).get('exercise_id')
            argument_exercise = getattr(args,'exercise_id',None)
            if argument_exercise and str(argument_exercise) != str(snapshot_exercise):
                raise HTTPException(409,'Bài tập đã thay đổi')
            if snapshot_exercise:
                exercise = await self.db.scalar(select(LessonCodes.id).where(LessonCodes.id==UUID(str(snapshot_exercise)),LessonCodes.lesson_id==session.lesson_id))
                if not exercise:
                    raise HTTPException(403,'Bài tập không thuộc bài đang mở')
            elif name.startswith('editor.') or name == 'code.run_sample_tests':
                raise HTTPException(409,'Chưa có editor bài tập hiện tại')
        retrieval_key = (str(run.id), str(session.lesson_id), session.context_revision, digest(args.model_dump(mode='json'))) if name == 'knowledge.search_lesson' else None
        cached = getattr(self, '_retrieval_results', {}).get(retrieval_key) if retrieval_key else None
        if cached is not None:
            return cached
        usage = dict(run.usage or {})
        tool_limit = min(8, max(6, settings.AGENT_MAX_TOOL_CALLS or 6))
        if usage.get('tool_calls', 0) >= tool_limit:
            raise HTTPException(429, 'Đã đạt giới hạn đọc dữ liệu của lượt hỏi đáp.')
        usage['tool_calls'] = usage.get('tool_calls', 0) + 1
        run.usage = usage
        if run.state != RunState.EXECUTING:
            await self._transition_async(run, RunState.EXECUTING)
        call = AgentToolCall(id=uuid4(), run_id=run.id, name=name, arguments=durable_tool_data(name,args.model_dump(mode="json")), arguments_hash=digest(args.model_dump(mode="json")), status="proposed", risk=tool.risk)
        self.db.add(call)
        await self.db.flush()
        await self._emit_async(run, "tool.proposed", {"tool_call_id": str(call.id), "name": name, "risk": tool.risk})
        call_id = call.id
        await self.db.commit()
        call = await self.db.get(AgentToolCall, call_id)
        call.status = 'started'
        from app.agent.activity import safe
        await self._emit_async(run, "tool.started", {"tool_call_id": str(call_id), "name": name, "arguments": safe(durable_tool_data(name,args.model_dump(mode="json")))})
        await self.db.commit()
        started = time.monotonic()
        try:
            if tool.client:
                result = await self._client_async(run_id, call_id, tool, args.model_dump(mode='json'))
            else:
                self.run = run
                result = await asyncio.wait_for(tool.handler(self, args), tool.timeout_seconds)
            if not tool.client:
                result = {**result, 'verified':True, 'evidence_kind':result.get('evidence_kind','authorized_domain')}
            result = bounded_json(result_model(name).model_validate(result).model_dump(mode='json'))
            result['tool_call_id'] = str(call_id)
            await self.db.commit()
            run = await self._assert_running_async(run_id)
            call = await self.db.get(AgentToolCall, call_id)
            call.status, call.result, call.completed_at = 'completed', durable_tool_data(name,result), now()
            run.current_step += 1
            await self._emit_async(run, 'tool.completed', {'tool_call_id':str(call_id), 'name':name, 'result':durable_tool_data(name,result),
                'latency_ms':round((time.monotonic()-started)*1000)})
            if name=='memory.propose':
                await self._emit_async(run,'memory.proposed',durable_tool_data(name,result.get('proposal') or {}))
            await self.db.commit()
            logger.info('Agent tool completed run=%s tool=%s duration_ms=%s', run_id, name, round((time.monotonic()-started)*1000))
            if retrieval_key:
                if not hasattr(self, '_retrieval_results'):
                    self._retrieval_results = {}
                self._retrieval_results[retrieval_key] = result
            return result
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            await self.db.rollback()
            run = await self.get_run_async(run_id, lock=True)
            call = await self.db.get(AgentToolCall, call_id)
            call.status, call.error, call.completed_at = 'failed', type(exc).__name__, now()
            if run.state not in TERMINAL_STATES:
                await self._emit_async(run, 'tool.failed', {'tool_call_id':str(call_id), 'name':name, 'error': getattr(exc, 'detail', 'Công cụ không hoàn tất')})
                if run.state == RunState.AWAITING_APPROVAL:
                    await self._transition_async(run, RunState.EXECUTING)
            await self.db.commit()
            raise

    async def execute_tool_async(self, run_id, name, arguments):
        try:
            return await self._execute_tool_async(run_id, name, arguments)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            await self.db.rollback()
            self.db.expire_all()
            run = await self.get_run_async(run_id, lock=True)
            pending = (await self.db.scalars(select(AgentToolCall).where(AgentToolCall.run_id == run_id,
                AgentToolCall.name == name, AgentToolCall.status.in_(['proposed','started','awaiting_receipt'])))).all()
            for call in pending:
                call.status, call.error, call.completed_at = 'failed', type(exc).__name__, now()
                if run.state not in TERMINAL_STATES:
                    await self._emit_async(run, 'tool.failed', {'name': name, 'tool_call_id': str(call.id),
                        'error': getattr(exc,'detail','Công cụ không hoàn tất')})
            if run.state == RunState.AWAITING_APPROVAL:
                await self._transition_async(run,RunState.EXECUTING)
            if not pending and run.state not in TERMINAL_STATES:
                kind='tool.denied' if isinstance(exc,HTTPException) and exc.status_code==403 else 'tool.failed'
                await self._emit_async(run,kind,{'name':name[:100],'error_code':'permission_denied' if kind=='tool.denied' else 'invalid_tool_request'})
            await self.db.commit()
            raise


    async def _context_async(self):
        from app.agent.memory import MemoryService
        from app.agent.vision import thread_images
        run = self.run
        result = {'account': {'display_name': getattr(self.user, 'fullname', None)}}
        snapshot = getattr(self.session, 'snapshot', None) or {}
        if snapshot or getattr(self.session, 'route', None) or getattr(self.session, 'lesson_id', None):
            video = snapshot.get('video') if isinstance(snapshot.get('video'), dict) else None
            live_screen = {
                key: snapshot.get(key)
                for key in ('route', 'course_title', 'lesson_title', 'lesson_type', 'page_title', 'active_tab', 'quiz')
                if snapshot.get(key) is not None
            }
            if 'route' not in live_screen and getattr(self.session, 'route', None):
                live_screen['route'] = self.session.route
            if video:
                cur = video.get('current_time')
                dur = video.get('duration')
                fmt = lambda s: f"{max(0, int(s)) // 60:02d}:{max(0, int(s)) % 60:02d}" if isinstance(s, (int, float)) else None
                live_screen['video'] = {
                    'current_time': cur,
                    'time_label': fmt(cur),
                    'duration': dur,
                    'duration_label': fmt(dur),
                    'is_playing': bool(video.get('is_playing')),
                    **({'playback_rate': video.get('playback_rate')} if video.get('playback_rate') else {}),
                    **({'watch_coverage_percent': video.get('watch_coverage_percent')} if video.get('watch_coverage_percent') is not None else {}),
                    **({'replayed_seconds': video.get('replayed_seconds')[:8]} if video.get('replayed_seconds') else {}),
                    **({'rewind_count': video.get('rewind_count')} if video.get('rewind_count') else {}),
                    **({'pause_duration_seconds': video.get('pause_duration_seconds')} if video.get('pause_duration_seconds') else {}),
                    **({'quiz_best_percent': video.get('quiz_best_percent')} if video.get('quiz_best_percent') is not None else {}),
                    **({'recent_wrong_questions': video.get('recent_wrong_questions')[:5]} if video.get('recent_wrong_questions') else {}),
                    **({'struggle_summary': video.get('struggle_summary')} if video.get('struggle_summary') else {}),
                }
            if live_screen:
                result['live_screen'] = live_screen
        self.vision_images = []
        if run.thread_id:
            memory = MemoryService(self.db, self.user.id)
            from app.agent.semantic_compaction import conversation_context
            result['conversation'] = await conversation_context(self.db, self.user.id,
                run.thread_id, recent_limit=12, current_message_id=run.input_message_id, unprocessed_limit=6)
            result['memory'] = await memory.context_async(self.session.course_id, self.session.lesson_id, max_chars=1200)
            image_followup = bool(re.search(r'ảnh|hình|image|photo', run.message, re.I))
            self.vision_images = await thread_images(self.db, self.user.id, run.thread_id,
                message_id=run.input_message_id, before=run.created_at, include_history=image_followup)
        return result

    async def run_async(self, run_id):
        from app.agent.answering import answer_run
        async with asyncio.timeout(min(90, max(1, settings.AGENT_RUN_MAX_SECONDS))):
            await answer_run(self, run_id)

    async def finish_async(self, run_id, message, partial=False, persist_message=True, *, emit_content=True):
        run = await self._assert_running_async(run_id)
        if run.state == RunState.AWAITING_APPROVAL:
            await self._transition_async(run,RunState.EXECUTING)
        if run.state != RunState.VERIFYING:
            await self._transition_async(run,RunState.VERIFYING)
        # An affirmative UI result requires a verified receipt; server tools use server results.
        claim=re.search(r'(?:mình|tôi|mây mây) đã (?:tua|mở|đóng|sửa|lưu|áp dụng|hoàn tác|chạy test|kiểm tra code|hoàn thành bài)',message,re.I)
        if claim:
            evidence=await self.db.scalar(select(AgentToolCall.id).where(AgentToolCall.run_id==run_id,
                AgentToolCall.status=='completed',or_(AgentToolCall.risk.in_(['navigation','write']),AgentToolCall.name=='code.run_sample_tests')).limit(1))
            if evidence is None and all(verb.casefold() == 'lưu' for verb in re.findall(r'(?:mình|tôi|mây mây) đã (tua|mở|đóng|sửa|lưu|áp dụng|hoàn tác|chạy test|kiểm tra code|hoàn thành bài)',message,re.I)):
                evidence = await self.db.scalar(select(AgentEvent.id).where(AgentEvent.run_id==run_id,AgentEvent.type=='memory.saved').limit(1))
            if evidence is None:
                message='Mình chưa có bằng chứng xác nhận thao tác đã hoàn tất. Bạn hãy kiểm tra trạng thái ứng dụng trước khi thử lại.'
                partial=True
        pending = await self.db.scalar(select(AgentToolCall.id).where(AgentToolCall.run_id==run_id,AgentToolCall.status.in_(['started','proposed','awaiting_receipt'])).limit(1))
        partial = partial or pending is not None
        indices={int(source['index']) for source in self.sources if isinstance(source.get('index'),int)}
        referenced={int(value) for value in re.findall(r'\[(\d+)\]',message)}
        invalid=referenced-indices
        if invalid:
            message=re.sub(r'\[(\d+)\]',lambda match:match.group(0) if int(match.group(1)) in indices else '[nguồn chưa xác minh]',message)
            await self._emit_async(run,'citation.validation',{'valid':False,'invalid_indices':sorted(invalid)})
        run.response = message[:20000]
        citations = list({
            f"{s.get('source_type')}:{s.get('chunk_id') or s.get('course_id') or s.get('action_label') or s.get('index')}": s
            for s in self.sources
        }.values())
        msg_id = uuid4()
        if run.thread_id and persist_message:
            self.db.add(TutorChatMessages(id=msg_id,thread_id=run.thread_id,user_id=self.user.id,role='assistant',content=run.response,sources=citations))
            thread=await self.db.get(TutorChatThreads,run.thread_id)
            if thread:
                thread.updated_at=now()
        if persist_message and emit_content:
            await self._emit_async(run,'message.delta',{'delta':run.response})
        state = RunState.PARTIAL if partial else RunState.COMPLETED
        await self._transition_async(run,state)
        await self._emit_async(run,'run.partially_completed' if partial else 'run.completed',{'state':str(state),'message':{'id':str(msg_id),'thread_id':str(run.thread_id) if run.thread_id else None,'role':'assistant','content':run.response,'sources':citations,'created_at':now().isoformat()} if persist_message else None})
        await self.db.commit()






def strip_fence(raw):
    """Normalize structured model output used by memory extraction and summaries."""
    raw = raw.strip()
    if raw.startswith('```') and raw.endswith('```'):
        return raw.split('\n', 1)[1].rsplit('```', 1)[0].strip()
    return raw


def start_run(run_id,user_id,auth_sid):
    task=asyncio.create_task(_worker(run_id,user_id,auth_sid),name=f'agent:{run_id}')
    TASKS[run_id]=task
    task.add_done_callback(lambda _:TASKS.pop(run_id,None))


async def _heartbeat_async(run_id,worker_id):
    while True:
        await asyncio.sleep(10)
        async with AsyncSessionLocal() as db:
            result=await db.execute(update(AgentRun).where(AgentRun.id==run_id,AgentRun.worker_id==worker_id,
                AgentRun.state.in_([s.value for s in ACTIVE_STATES])).values(heartbeat_at=now()))
            await db.commit()
            if not result.rowcount:
                return


async def _worker(run_id,user_id,auth_sid):
    async with AsyncSessionLocal() as db:
        user=await db.get(User,user_id)
        if user is None:
            return
        service=AgentService(db,user,auth_sid)
        worker_id=uuid4().hex
        claimed=await db.scalar(update(AgentRun).where(AgentRun.id==run_id,AgentRun.user_id==user_id,
            AgentRun.state==RunState.CREATED,AgentRun.worker_id.is_(None))
            .values(worker_id=worker_id,heartbeat_at=now()).returning(AgentRun.id))
        await db.commit()
        if not claimed:
            return
        heartbeat=asyncio.create_task(_heartbeat_async(run_id,worker_id))
        try:
            async with asyncio.timeout(getattr(settings,'AGENT_RUN_MAX_SECONDS',240)):
                await service.run_async(run_id)
        except asyncio.CancelledError:
            await db.rollback()
            with suppress(Exception):
                run=await service.get_run_async(run_id,lock=True)
                if run.state not in TERMINAL_STATES:
                    await service._transition_async(run,RunState.CANCELLED,error='worker_shutdown')
                    await service._close_pending_async(run_id,'cancelled')
                    run.cancelled_at=now()
                    await service._emit_async(run,'run.cancelled',{'reason':'worker_shutdown','committed_actions_rolled_back':False})
                    await db.commit()
        except Exception as exc:
            logger.warning('Agent failed run=%s error=%s',run_id,type(exc).__name__)
            await db.rollback()
            with suppress(Exception):
                run=await service.get_run_async(run_id,lock=True)
                if run.state not in TERMINAL_STATES:
                    if isinstance(exc,HTTPException) and exc.status_code==429 and run.state in {RunState.PLANNING,RunState.EXECUTING,RunState.VERIFYING}:
                        await service._close_pending_async(run_id,'cancelled')
                        await db.commit()
                        await service.finish_async(run_id,'Mình đã dừng vì hết ngân sách xử lý. Các bước có kết quả đã được giữ lại; những bước còn lại chưa hoàn tất.',partial=True)
                        return
                    state=RunState.EXPIRED if isinstance(exc,TimeoutError) else RunState.FAILED
                    await service._transition_async(run,state,error=type(exc).__name__)
                    await service._close_pending_async(run_id,'expired' if state==RunState.EXPIRED else 'failed')
                    await service._emit_async(run,'run.failed',{'state':str(state),'error':getattr(exc,'detail', 'Dịch vụ AI chưa phản hồi kịp. Vui lòng thử lại.' if isinstance(exc, TimeoutError) else 'Kết nối dịch vụ AI bị gián đoạn. Vui lòng thử lại.')})
                    await db.commit()
        finally:
            heartbeat.cancel()
            await asyncio.gather(heartbeat,return_exceptions=True)


async def shutdown_async():
    tasks=list(TASKS.values())
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks,return_exceptions=True)
    from app.agent.semantic_compaction import shutdown as shutdown_context
    await shutdown_context()




def _to_spoken_summary(text: str, max_chars: int = 650) -> str:
    """Rút gọn câu trả lời Markdown thành văn nói ngắn gọn để model live đọc không đốt token."""
    cleaned = (text or "").strip()
    if not cleaned:
        return ""
    cleaned = re.sub(r"```[\s\S]*?```", " (mã nguồn đã hiển thị trong khung chat) ", cleaned)
    cleaned = re.sub(r"`([^`]+)`", r"\1", cleaned)
    cleaned = re.sub(r"\[([^\]]+)\]\((https?://[^)]+|/[^)]+)\)", r"\1", cleaned)
    cleaned = re.sub(r"https?://\S+", "", cleaned)
    cleaned = re.sub(r"[#*_~>]+", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) <= max_chars:
        return cleaned
    cut = cleaned[:max_chars].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return f"{cut}. Chi tiết đầy đủ mình đã ghi trong khung chat nhé."


async def delegate_voice_turn_async(
    user,
    auth_sid,
    session_id,
    message: str,
    *,
    idempotency_key: str | None = None,
    on_run_created=None,
) -> dict:
    """Điều phối toàn bộ yêu cầu từ Voice Live sang Chat Agent text model để tránh đốt token audio live."""
    if not settings.AGENT_ENABLED:
        raise HTTPException(503, "Agent chưa được bật")
    clean_message = (message or "").strip()[:4000]
    if not clean_message:
        return {
            "verified": False,
            "persisted": False,
            "spoken_reply": "Mình chưa nghe rõ câu hỏi, bạn nói lại giúp mình nhé.",
        }

    async with AsyncSessionLocal() as db:
        service = AgentService(db, user, auth_sid)
        body = CreateRun(
            session_id=session_id,
            message=clean_message,
            idempotency_key=idempotency_key or f"voice-chat:{uuid4()}",
            channel="voice",
        )
        data = await service.create_run_async(body, launch=False, persist_message=True)
        run_id = UUID(data["id"])
        if on_run_created:
            await on_run_created(run_id)

        run = await service.get_run_async(run_id, lock=True)
        if run.state == RunState.CREATED and not run.worker_id:
            worker_id = uuid4().hex
            run.worker_id, run.heartbeat_at = worker_id, now()
            await db.commit()
            heartbeat = asyncio.create_task(_heartbeat_async(run_id, worker_id))
            try:
                async with asyncio.timeout(min(90, getattr(settings, "AGENT_RUN_MAX_SECONDS", 240))):
                    await service.run_async(run_id)
            except asyncio.CancelledError:
                await db.rollback()
                with suppress(Exception):
                    await service.cancel_async(run_id)
                raise
            except Exception as exc:
                logger.warning("Voice delegated chat failed run=%s error=%s", run_id, type(exc).__name__)
                await db.rollback()
                with suppress(Exception):
                    r = await service.get_run_async(run_id, lock=True)
                    if r.state not in TERMINAL_STATES:
                        state = RunState.EXPIRED if isinstance(exc, TimeoutError) else RunState.FAILED
                        await service._transition_async(r, state, error=type(exc).__name__)
                        await service._close_pending_async(run_id, "expired" if state == RunState.EXPIRED else "failed")
                        await service._emit_async(
                            r,
                            "run.failed",
                            {"state": str(state), "error": getattr(exc, "detail", "Không thể hoàn tất yêu cầu.")},
                        )
                        await db.commit()
            finally:
                heartbeat.cancel()
                await asyncio.gather(heartbeat, return_exceptions=True)

        run = await service.get_run_async(run_id)
        reply_text = (run.response or "").strip()
        sources = list(service.sources or [])

        if run.state == RunState.AWAITING_APPROVAL:
            return {
                "verified": True,
                "persisted": True,
                "state": str(run.state),
                "awaiting_approval": True,
                "sources": sources,
                "reply": reply_text,
                "spoken_reply": _to_spoken_summary(reply_text)
                or "Mình đã chuẩn bị xong thao tác trên màn hình, bạn bấm xác nhận giúp mình nhé.",
            }

        if run.state == RunState.COMPLETED:
            return {
                "verified": True,
                "persisted": True,
                "state": str(run.state),
                "awaiting_approval": False,
                "sources": sources,
                "reply": reply_text,
                "spoken_reply": _to_spoken_summary(reply_text) or "Mình đã xử lý xong yêu cầu của bạn.",
            }

        return {
            "verified": False,
            "persisted": True,
            "state": str(run.state),
            "awaiting_approval": False,
            "sources": sources,
            "reply": reply_text,
            "spoken_reply": _to_spoken_summary(reply_text)
            or "Trợ lý chat gặp sự cố tạm thời khi xử lý yêu cầu này. Bạn thử nói lại nhé.",
        }
