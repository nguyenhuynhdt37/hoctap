"""Regression coverage for the approved read-only learning assistant."""
from types import SimpleNamespace
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.agent.tools import REGISTRY, available


@pytest.mark.parametrize('name', [
    'mcp.browser_snapshot', 'mcp.browser_click', 'mcp.browser_fill', 'mcp.bash',
    'editor.apply_patch', 'editor.propose_patch', 'editor.undo_patch',
    'code.run_sample_tests', 'quiz.select_option', 'learning.complete_lesson',
    'video.play', 'video.seek', 'api.search', 'api.call', 'data.query_account',
    'mcp.github_read_file', 'mcp.web_search', 'data.github_connection',
])
def test_removed_actions_cannot_be_granted_by_client_capabilities(name):
    session = SimpleNamespace(lesson_id=uuid4(), capabilities=[name])
    assert name not in available(session)
    assert name not in REGISTRY


def test_readonly_context_keeps_learning_and_personal_memory():
    session = SimpleNamespace(lesson_id=uuid4(), capabilities=['editor.read_selection'])
    tools = available(session)
    assert {'knowledge.search_lesson', 'learning.get_current_lesson',
            'editor.read_selection', 'memory.read', 'memory.propose'} <= tools.keys()
    assert 'editor.read_file' not in tools
    assert all(tool.risk == 'read' or tool.name == 'memory.propose' for tool in tools.values())


def test_outside_chat_cannot_load_unscoped_private_lesson_data():
    tools = available(SimpleNamespace(lesson_id=None, capabilities=['editor.read_selection']))
    assert 'data.get_account_overview' in tools
    assert 'catalog.search_courses' in tools
    assert 'knowledge.search_lesson' not in tools
    assert 'editor.read_selection' not in tools
    with pytest.raises(ValidationError):
        REGISTRY['data.get_account_overview'].input_model(sql='SELECT * FROM users')


@pytest.mark.asyncio
async def test_account_overview_uses_fixed_owner_queries_and_marks_truncation():
    from app.agent.account_data import account_overview
    from app.agent.tools import Empty
    owner = uuid4()
    statements = []
    fixture_courses = [(uuid4(), 'Python', 'python', 25)] * 51
    fixture_progress = [(uuid4(), 'Variables', True)]

    class DB:
        async def scalar(self, statement):
            statements.append(statement)
            return 51

        async def execute(self, statement):
            statements.append(statement)
            values = fixture_courses if len(statements) == 2 else fixture_progress
            return SimpleNamespace(all=lambda: values)

    result = await account_overview(SimpleNamespace(db=DB(), user=SimpleNamespace(id=owner)), Empty())
    assert result['course_count'] == 51
    assert len(result['courses']) == 50
    assert result['courses'][0]['url_path'] == '/learning/python'
    assert result['recent_progress'] == [{'lesson_id': str(fixture_progress[0][0]), 'title': 'Variables', 'completed': True}]
    assert result['truncated'] is True
    for statement in statements:
        assert owner in statement.compile().params.values()


@pytest.mark.asyncio
async def test_retired_sql_api_requires_identity_and_never_runs_a_query():
    import httpx
    from fastapi import FastAPI
    from app.api.v1.user.chat_sql import router
    from app.core.deps import AuthorizationService
    app = FastAPI()
    app.include_router(router)
    class Identity:
        async def get_current_user(self):
            return SimpleNamespace(id=uuid4())
    app.dependency_overrides[AuthorizationService] = Identity
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
        for path in ['/chat-sql', '/chat-sql/complete', '/chat-sql/validate']:
            response = await client.post(path, json={'question': 'irrelevant'})
            assert response.status_code == 410
