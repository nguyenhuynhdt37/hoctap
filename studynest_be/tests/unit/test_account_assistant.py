"""OAuth identity binding and lifetime memory contracts."""
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4
from urllib.parse import urlparse, parse_qs
import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from app.agent.memory import MemoryConsentInput
from app.agent import github_connection as gh
from app.agent.tools import Empty

DATA = {'my_courses': [('course-one', 'Python', 25, '2026-01-01')], 'my_progress': [('course-one', 'lesson-one', 'Intro', 1)]}






def test_caller_cannot_inject_another_account_or_unbounded_memory_policy():
    with pytest.raises(ValidationError): Empty(user_id=str(uuid4()))
    assert MemoryConsentInput(enabled=True).retention_days is None
    with pytest.raises(ValidationError): MemoryConsentInput(enabled=True, retention_days=10000)


@pytest.fixture
def oauth(monkeypatch):
    monkeypatch.setattr(gh.settings, 'GITHUB_OAUTH_CLIENT_ID', 'test-client')
    monkeypatch.setattr(gh.settings, 'GITHUB_OAUTH_CLIENT_SECRET', 'test-secret')
    monkeypatch.setattr(gh.settings, 'SECRET_KEY', 'test-encryption-key')
    redis = SimpleNamespace(set=AsyncMock(return_value=True), getdel=AsyncMock())
    monkeypatch.setattr(gh, 'get_redis', lambda: redis)
    return redis


@pytest.mark.asyncio
async def test_oauth_uses_pkce_and_one_use_state_bound_to_owner_and_login(oauth):
    owner, sid = uuid4(), uuid4()
    response = await gh.begin(None, owner, sid)
    params = parse_qs(urlparse(response['authorize_url']).query)
    assert params['code_challenge_method'] == ['S256']
    assert len(params['code_challenge'][0]) == 43
    stored = json.loads(oauth.set.call_args.args[1])
    assert stored['user_id'] == str(owner) and stored['sid'] == str(sid)
    assert oauth.set.call_args.kwargs['ex'] == 600
    oauth.getdel.return_value = json.dumps(stored)
    with pytest.raises(HTTPException) as exc:
        await gh.complete(None, uuid4(), sid, params['state'][0], 'unused-code')
    assert exc.value.status_code == 403
    oauth.getdel.return_value = None
    with pytest.raises(HTTPException) as exc:
        await gh.complete(None, owner, sid, params['state'][0], 'unused-code')
    assert exc.value.status_code == 400


@pytest.mark.asyncio
async def test_github_tokens_stay_encrypted_and_owner_scoped(oauth):
    user_id = uuid4()
    token = 'test-not-a-real-token'
    encrypted = gh.cipher().encrypt(token.encode()).decode()
    assert token not in encrypted
    row = SimpleNamespace(login='learner', encrypted_token=encrypted, token_expires_at=None)
    db = SimpleNamespace(get=AsyncMock(return_value=row), scalar=AsyncMock(return_value=row), commit=AsyncMock(), rollback=AsyncMock())
    assert await gh.token_for(db, user_id) == token
    assert user_id in db.scalar.call_args.args[0].compile().params.values()
    status = await gh.connection_status(db, user_id)
    assert 'token' not in json.dumps(status)
    db.scalar.return_value = None
    with pytest.raises(HTTPException) as exc: await gh.token_for(db, uuid4())
    assert exc.value.status_code == 409
