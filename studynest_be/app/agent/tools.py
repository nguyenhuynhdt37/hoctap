"""Native application tools. Models choose names; code owns permissions and effects."""
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.agent.contracts import Contract
from app.db.models.database import Courses, LessonCodes, LessonProgress, Lessons


class Empty(Contract):
    pass


class Search(Contract):
    query: str = Field(min_length=1, max_length=1500)


class LessonTarget(Contract):
    lesson_id: UUID










class FileTarget(Contract):
    file_id: str = Field(min_length=1, max_length=100)








class CourseTarget(Contract):
    course_id: UUID


class CatalogSearch(Contract):
    query: str = Field(default="", max_length=1500)
    grade: int | None = Field(default=None, ge=1, le=12)
    subject: str | None = Field(default=None, max_length=100)
    max_price: float | None = Field(default=None, ge=0)


class ToolResult(BaseModel):
    """Common authoritative envelope; domain fields remain tool-specific data."""
    model_config = ConfigDict(extra='allow')
    verified: Literal[True]
    evidence_kind: Literal['authorized_domain','client_ui_receipt','server_code_attempt','external_mcp']


class EditorReadResult(ToolResult):
    file_id: str = Field(min_length=1,max_length=100)
    exercise_id: UUID
    content: str = Field(max_length=100000)
    revision: int = Field(ge=0)
    is_dirty: bool




def result_model(name):
    if name in {'editor.read_file','editor.read_selection'}:
        return EditorReadResult
    return ToolResult


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    input_model: type[Contract]
    risk: Literal["read", "navigation", "write"] = "read"
    timeout_seconds: int = 20
    idempotent: bool = True
    requires_approval: bool = False
    client: bool = False
    handler: Callable[[Any, Contract], Awaitable[dict]] | None = None

    def metadata(self):
        return {"name": self.name, "description": self.description,
                "input_schema": self.input_model.model_json_schema(),
                "output_schema": result_model(self.name).model_json_schema(), "risk_level": self.risk,
                "timeout_seconds": self.timeout_seconds, "idempotent": self.idempotent,
                "requires_approval": self.requires_approval,
                "required_permissions": ["learning.access"] if not self.name.startswith("catalog.") else ["catalog.public"]}


REGISTRY: dict[str, ToolDefinition] = {}


def register(tool: ToolDefinition):
    if tool.name in REGISTRY:
        raise ValueError(f"Duplicate tool: {tool.name}")
    REGISTRY[tool.name] = tool


async def lesson_info(ctx, args):
    import re
    from app.db.models.database import LessonVideos

    info = await ctx.validate_lesson_async()
    lesson, course = info["lesson"], info["course"]
    completed = await ctx.db.scalar(select(LessonProgress.is_completed).where(
        LessonProgress.user_id == ctx.user.id, LessonProgress.lesson_id == lesson.id))
    video = await ctx.db.get(LessonVideos, lesson.id) if lesson.lesson_type == "video" else None
    youtube_id = (
        video.file_id
        if video and re.fullmatch(r"[A-Za-z0-9_-]{11}", video.file_id or "")
        else None
    )
    thumbnail_url = (
        f"https://i.ytimg.com/vi/{youtube_id}/hqdefault.jpg"
        if youtube_id
        else course.thumbnail_url
    )
    return {"lesson_id": str(lesson.id), "course_id": str(course.id), "course_slug": course.slug,
            "title": lesson.title, "course_title": course.title, "lesson_type": lesson.lesson_type,
            "thumbnail_url": thumbnail_url, "youtube_id": youtube_id,
            "duration_seconds": int(video.duration) if video and video.duration else None,
            "description": (lesson.description or "")[:6000], "outcomes": lesson.outcomes or [],
            "is_completed": bool(completed), "progress_evidence": "stored_progress_not_mastery"}


async def curriculum(ctx, args):
    info = await ctx.validate_lesson_async()
    await ctx.tutor.validate_enrollment(ctx.user.id, info["course"].id)
    rows = (await ctx.db.execute(select(Lessons).where(Lessons.course_id == info["course"].id).order_by(Lessons.position, Lessons.id).limit(200))).scalars().all()
    return {"course_id": str(info["course"].id), "lessons": [{"id": str(x.id), "section_id": str(x.section_id) if x.section_id else None, "title": x.title, "lesson_type": x.lesson_type} for x in rows]}


async def progress(ctx, args):
    info = await ctx.validate_lesson_async()
    await ctx.tutor.validate_enrollment(ctx.user.id, info["course"].id)
    rows = (await ctx.db.execute(select(LessonProgress).where(LessonProgress.user_id == ctx.user.id, LessonProgress.course_id == info["course"].id).limit(500))).scalars().all()
    return {"course_id": str(info["course"].id), "evidence_kind": "stored_progress_not_mastery",
            "lessons": [{"lesson_id": str(x.lesson_id), "is_completed": bool(x.is_completed)} for x in rows]}


async def knowledge(ctx, args):
    from app.core.embedding import EmbeddingService
    from app.services.user.tutor_chat_message import TutorChatMessageService
    await ctx.validate_lesson_async()
    service = TutorChatMessageService(db=ctx.db, thread_service=ctx.tutor, embedding_service=EmbeddingService())
    passages = await service._rag_search(args.query, ctx.session.lesson_id, scope="lesson", user_id=ctx.user.id)
    # The domain retrieval policy excludes hidden tests and instructor solutions.
    bounded = [dict(p, content=(p.get("content") or "")[:6500]) for p in passages[:5]]
    grounded=service._ground_sources([{"index": i + 1, "summary": p.get("content", "")[:240]} for i, p in enumerate(bounded)], bounded)
    for source in grounded:
        existing=next((s for s in ctx.sources if s.get('chunk_id')==source.get('chunk_id')),None)
        if existing is None:
            source['index']=len(ctx.sources)+1
            ctx.sources.append(source)
    for passage in bounded:
        passage['index']=next((s['index'] for s in ctx.sources if s.get('chunk_id')==passage.get('chunk_id')),None)
    return {"sources": bounded, "notice": "" if bounded else "Chưa có nguồn bài học để kiểm chứng."}


async def course(ctx, args):
    from app.db.models.database import CourseEnrollments
    from app.services.catalog import CatalogService, public_course
    value = await ctx.db.scalar(select(Courses).where(Courses.id == args.course_id, public_course()))
    if value is None:
        raise HTTPException(404, "Không tìm thấy khóa học công khai")
    enrolled = bool(
        await ctx.db.scalar(
            select(CourseEnrollments.id).where(
                CourseEnrollments.user_id == ctx.user.id,
                CourseEnrollments.course_id == value.id,
                CourseEnrollments.status == "active",
            ).limit(1)
        )
    )
    return {"id": str(value.id), "slug": value.slug, "is_enrolled": enrolled,
            "thumbnail_url": value.thumbnail_url, "level": value.level,
            "url_path": f"/course/{value.slug}", "learning_path": f"/learning/{value.slug}",
            "recommended_path": f"/learning/{value.slug}" if enrolled else f"/course/{value.slug}",
            "title": value.title, "description": (value.description or "")[:7000],
            "outcomes": value.outcomes or [], "requirements": value.requirements or [],
            "target_audience": value.target_audience or [], "price": str(value.base_price),
            "currency": value.currency, "taxonomy": await CatalogService(ctx.db).course_taxonomy(value.id)}


async def courses(ctx, args):
    from app.db.models.database import CourseEnrollments
    from app.schemas.catalog import CatalogFilters
    from app.services.catalog import CatalogService
    filters = CatalogFilters(keyword=args.query, grade=args.grade, subject=args.subject, max_price=args.max_price, limit=8)
    res = await CatalogService(ctx.db).courses(filters)
    if isinstance(res, dict) and isinstance(res.get("items"), list):
        enrolled_ids = {
            str(cid)
            for cid in (
                await ctx.db.scalars(
                    select(CourseEnrollments.course_id).where(
                        CourseEnrollments.user_id == ctx.user.id,
                        CourseEnrollments.status == "active",
                    )
                )
            ).all()
        }
        for item in res["items"]:
            if isinstance(item, dict) and item.get("slug"):
                is_enrolled = str(item.get("id") or "") in enrolled_ids
                item["is_enrolled"] = is_enrolled
                item["url_path"] = f"/course/{item['slug']}"
                item["learning_path"] = f"/learning/{item['slug']}"
                item["recommended_path"] = (
                    f"/learning/{item['slug']}" if is_enrolled else f"/course/{item['slug']}"
                )
    return res


async def exercise(ctx, args):
    await ctx.validate_lesson_async()
    snapshot = ctx.session.snapshot or {}
    exercise_id = snapshot.get("exercise_id")
    if not exercise_id:
        raise HTTPException(409, "Chưa chọn bài tập lập trình")
    value = await ctx.db.scalar(select(LessonCodes).where(LessonCodes.id == UUID(exercise_id), LessonCodes.lesson_id == ctx.session.lesson_id))
    if value is None:
        raise HTTPException(404, "Bài tập không thuộc bài đang mở")
    return {"exercise_id": str(value.id), "title": value.title, "description": value.description,
            "language_id": str(value.language_id), "time_limit": value.time_limit, "memory_limit": value.memory_limit}


def available(session):
    capabilities = set(session.capabilities or [])
    return {name: tool for name, tool in REGISTRY.items()
            if (not tool.client or name in capabilities)
            and (session.lesson_id is not None or name.startswith(("catalog.", "memory.", "data.", "tools.")))}


for tool in [
    ToolDefinition("learning.get_current_lesson", "Đọc bài học và khóa học hiện tại đã kiểm tra quyền.", Empty, handler=lesson_info),
    ToolDefinition("learning.get_curriculum", "Đọc danh sách bài trong khóa đã đăng ký.", Empty, handler=curriculum),
    ToolDefinition("learning.get_progress", "Đọc tiến độ đã lưu của chính học sinh; không suy diễn mastery.", Empty, handler=progress),
    ToolDefinition("knowledge.search_lesson", "Chỉ tìm bằng chứng khi người dùng hỏi nội dung bài đang mở; không dùng cho hồ sơ, bộ nhớ, ảnh, GitHub hoặc kiến thức chung.", Search, timeout_seconds=15, handler=knowledge),
    ToolDefinition("catalog.get_course", "Đọc metadata/học phí công khai của khóa học. Chỉ đọc dữ liệu; người học tự mở đường dẫn khóa học.", CourseTarget, handler=course),
    ToolDefinition("catalog.search_courses", "Tìm khóa học công khai theo từ khóa/lớp/môn/ngân sách.", CatalogSearch, handler=courses),
    ToolDefinition("code.get_exercise", "Đọc yêu cầu bài code đang mở, không có lời giải/hidden tests.", Empty, handler=exercise),
    ToolDefinition("ui.get_state", "Đọc snapshot trạng thái màn hình hiện tại.", Empty, client=True),
    ToolDefinition("video.get_state", "Đọc timestamp/playback thật từ player.", Empty, client=True),
    ToolDefinition("editor.get_state", "Đọc metadata editor và revision thật, không tự tải code.", Empty, client=True),
    ToolDefinition("editor.read_file", "Đọc buffer chưa lưu của file học sinh chọn, kèm revision.", FileTarget, client=True),
    ToolDefinition("editor.read_selection", "Đọc đoạn code đang chọn từ buffer chưa lưu, kèm revision.", Empty, client=True),
]:
    register(tool)


from app.agent.learning_context import (
    ContentPage,
    CoursePage,
    content,
    course_context,
    notes,
    struggle_context,
    video_transcript,
)

for tool in [
    ToolDefinition('learning.get_course_context', 'Đọc mục tiêu và mục lục theo thứ tự, chỉ rõ bài đang kích hoạt. Có next_offset thì dùng offset đọc tiếp toàn bộ khóa.', CoursePage, handler=course_context),
    ToolDefinition('learning.get_lesson_content', 'Đọc đủ nội dung bài được phép trong khóa: overview/transcript/resources/notes/exercises/quiz. Có next_offset thì đọc tiếp; không có đáp án/hidden tests.', ContentPage, handler=content),
    ToolDefinition('learning.get_notes', 'Đọc ghi chú riêng của học viên trong bài đang kích hoạt, gồm mốc giây; không tự ghi nhớ dài hạn.', Empty, handler=notes),
    ToolDefinition('learning.get_struggle_context', 'Đọc tổng hợp ngữ cảnh khó khăn học viên đang gặp trong bài: mốc giây video, đoạn tua lại, ghi chú gần giây hiện tại và kết quả quiz gần đây.', Empty, handler=struggle_context),
    ToolDefinition('learning.fetch_video_transcript', 'Khi nội dung video chưa có trong bài: đọc phụ đề YouTube thật của bài được phép; dùng offset đọc đủ. Không tự sinh transcript.', ContentPage, timeout_seconds=20, handler=video_transcript),
]:
    register(tool)


class AttemptTarget(Contract):
    attempt_id: UUID


class CompareCourses(Contract):
    course_ids: list[UUID] = Field(min_length=2, max_length=4)


async def code_result(ctx,args):
    from app.services.user.learning import LearningService
    result=await LearningService(db=ctx.db).get_code_test_result_async(args.attempt_id,ctx.user)
    value=await ctx.db.scalar(select(LessonCodes.lesson_id).where(LessonCodes.id==UUID(result['exercise_id'])))
    if value != ctx.session.lesson_id:
        raise HTTPException(403,'Kết quả không thuộc bài đang mở')
    return {**result,'evidence_kind':'server_code_attempt'}


async def quiz_result(ctx,args):
    from app.services.user.quiz_attempts import QuizAttemptService
    if args.attempt_id:
        result=await QuizAttemptService(ctx.db).get_async(ctx.user.id,args.attempt_id)
        if result['lesson_id'] != str(ctx.session.lesson_id):
            raise HTTPException(403,'Kết quả không thuộc bài đang mở')
        return result
    return await QuizAttemptService(ctx.db).list_async(ctx.user.id,ctx.session.lesson_id,limit=3)


class QuizResultInput(Contract):
    attempt_id: UUID | None = None





async def compare_courses(ctx,args):
    from app.agent.advisor import CourseAdvisorService
    values=[]
    for course_id in dict.fromkeys(args.course_ids):
        values.append(await CourseAdvisorService(ctx.db).course_context_async(course_id))
    return {'courses':values,'method':'metadata_criteria_without_fit_percentage'}


async def memory_read(ctx,args):
    from app.agent.memory import MemoryService
    return {'items':await MemoryService(ctx.db,ctx.user.id).context_async(ctx.session.course_id,ctx.session.lesson_id)}


async def memory_propose(ctx,args):
    from app.agent.memory import MemoryService
    result=await MemoryService(ctx.db,ctx.user.id).propose_async(args,from_agent=True)
    return {'proposal':result,'notice':'Đây là đề xuất; học viên cần xác nhận riêng trước khi dùng làm bộ nhớ.'}


from app.agent.memory import MemoryProposal

for tool in [
    ToolDefinition('code.get_test_result','Đọc bằng chứng test server đã lưu của chính học sinh trong bài hiện tại.',AttemptTarget,handler=code_result),
    ToolDefinition('learning.get_quiz_result','Đọc kết quả và giải thích từ lần nộp quiz thật của học sinh.',QuizResultInput,handler=quiz_result),
    ToolDefinition('catalog.compare_courses','So sánh metadata công khai thật của các khóa học, không bịa phần trăm phù hợp.',CompareCourses,handler=compare_courses),
    ToolDefinition('memory.read','Đọc bộ nhớ đã xác nhận trong phạm vi được phép.',Empty,handler=memory_read),
    ToolDefinition('memory.propose','Đề xuất ghi nhớ với bằng chứng tin nhắn; không tự xác nhận. Sở thích, cách giải thích và mục tiêu dài hạn dùng scope profile để theo tài khoản ở mọi trang; lesson/course chỉ cho nội dung riêng của bài/khóa.',MemoryProposal,risk='write',requires_approval=False,handler=memory_propose),
]:
    register(tool)








async def view_images(ctx, args):
    from app.agent.vision import thread_images
    ctx._view_history_images = True
    ctx.vision_images = await thread_images(ctx.db, ctx.user.id, ctx.run.thread_id,
        message_id=ctx.run.input_message_id, before=ctx.run.created_at) if ctx.run.thread_id else []
    return {'images': [{'message_id': image['message_id'], 'width': image['width'],
                        'height': image['height']} for image in ctx.vision_images],
            'notice': 'Pixel ảnh đã nạp cho lượt model tiếp theo; chỉ dùng nếu liên quan câu hỏi hiện tại.'}



from app.agent.account_data import account_overview
register(ToolDefinition('data.get_account_overview', 'Đọc danh sách khóa học và tiến độ thật của chính tài khoản, không nhận SQL hoặc user ID.', Empty, handler=account_overview))

register(ToolDefinition('memory.view_images', 'Xem ảnh trong đúng hội thoại khi người học hỏi tiếp về ảnh.', Empty, handler=view_images))

register(ToolDefinition('quiz.get_state', 'Đọc câu hỏi và lựa chọn đang hiển thị; không có đáp án ẩn.', Empty, client=True))
