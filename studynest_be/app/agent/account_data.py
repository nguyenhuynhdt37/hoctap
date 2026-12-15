"""Fixed owner-filtered learning queries. No SQL is accepted from a model."""
from sqlalchemy import func, select
from app.db.models.database import CourseEnrollments, Courses, LessonProgress, Lessons


async def account_overview(ctx, args):
    owned_courses = select(CourseEnrollments.course_id).join(
        Courses, Courses.id == CourseEnrollments.course_id
    ).where(CourseEnrollments.user_id == ctx.user.id,
            CourseEnrollments.status == 'active', Courses.deleted_at.is_(None))
    total = await ctx.db.scalar(select(func.count()).select_from(owned_courses.subquery()))
    courses = (await ctx.db.execute(select(Courses.id, Courses.title, Courses.slug,
        CourseEnrollments.progress, Courses.thumbnail_url, Courses.level).join(CourseEnrollments, CourseEnrollments.course_id == Courses.id)
        .where(CourseEnrollments.user_id == ctx.user.id, CourseEnrollments.status == 'active',
               Courses.deleted_at.is_(None))
        .order_by(CourseEnrollments.enrolled_at.desc(), Courses.id).limit(51))).all()
    progress = (await ctx.db.execute(select(LessonProgress.lesson_id, Lessons.title,
        LessonProgress.is_completed).join(Lessons, Lessons.id == LessonProgress.lesson_id)
        .where(LessonProgress.user_id == ctx.user.id, LessonProgress.course_id.in_(owned_courses))
        .order_by(LessonProgress.updated_at.desc(), LessonProgress.lesson_id).limit(51))).all()
    return {'course_count': int(total or 0),
        'courses': [{
            'course_id': str(row[0]), 'title': row[1], 'slug': row[2],
            'url_path': f'/learning/{row[2]}', 'progress': float(row[3] or 0),
            **({'thumbnail_url': row[4]} if len(row) > 4 and row[4] else {}),
            **({'level': row[5]} if len(row) > 5 and row[5] else {}),
        } for row in courses[:50]],
        'recent_progress': [{'lesson_id': str(row[0]), 'title': row[1],
                            'completed': bool(row[2])} for row in progress[:50]],
        'truncated': len(courses) > 50 or len(progress) > 50,
        'source': 'owned_account_records'}
