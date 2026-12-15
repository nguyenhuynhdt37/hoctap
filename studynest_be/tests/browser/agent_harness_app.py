"""Explicit isolated browser fixture: real auth/domain/runtime, scripted text stream."""
import json
import os
from urllib.parse import urlsplit
from app.core.settings import settings
if os.getenv('AGENT_BROWSER_SCRIPTED_MODEL') != '1' or 'maymay_agent_verify_' not in urlsplit(settings.DATABASE_ASYNC_URL).path:
    raise RuntimeError('Browser verification requires an explicit isolated database and scripted model opt-in')
from app.main import app
from app.core.llm import LLMService

async def scripted_stream(self, prompt, **kwargs):
    data = json.loads(prompt[prompt.index('{"question":'):])
    yield 'Đây là câu trả lời kiểm thử giao diện. '
    if '[E2E_STOP]' in data['question']:
        import asyncio
        await asyncio.sleep(8)
    yield 'Mây Mây giải thích phép cộng bằng cách gộp các số.'

LLMService.stream_model = scripted_stream
