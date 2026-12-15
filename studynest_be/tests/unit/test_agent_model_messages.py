import json
from unittest.mock import patch
import httpx
import pytest
from app.core.llm import LLMService
from app.core.settings import settings










@pytest.mark.asyncio
@pytest.mark.parametrize('content', [
    'Bạn tên là Huỳnh.',
    '```json\n{"message":"Bạn tên là Huỳnh.","done":true}\n```',
    '{"message":"Bạn tên là Huỳnh.","done":true,"reason":"DO_NOT_PERSIST_REASONING"}',
])
async def test_native_mode_normalizes_final_text_without_leaking_reasoning(monkeypatch, content):
    monkeypatch.setattr(settings,'LLM_PROVIDER','9router')
    monkeypatch.setattr(settings,'NINEROUTER_API_KEY','fixture')
    def response(request):
        return httpx.Response(200,json={'choices':[{'message':{'content':content},'finish_reason':'stop'}]})
    client=httpx.AsyncClient(transport=httpx.MockTransport(response))
    with patch('app.core.llm.httpx.AsyncClient',return_value=client):
        result=await LLMService(model_override='fixture',native_tools=[],stream_override=False).call_model('fixture')
    data=json.loads(result)
    assert data['message'] == 'Bạn tên là Huỳnh.' and data['done']
    assert 'reason' not in data and 'DO_NOT_PERSIST_REASONING' not in result
