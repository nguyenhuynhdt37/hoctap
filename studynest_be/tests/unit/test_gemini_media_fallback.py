import json
import unittest
from unittest.mock import patch

import httpx
from fastapi import HTTPException

from app.core.embedding import EmbeddingService
from app.core.settings import settings

BASE = "https://generativelanguage.googleapis.com/v1beta/models/"


def ok(text_parts):
    return httpx.Response(200, json={"candidates": [{"content": {"parts": text_parts}}]})


class GeminiMediaFallbackTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.service = EmbeddingService.__new__(EmbeddingService)
        self.service.API_KEY = "test-google"
        config = patch.multiple(settings, GOOGLE_API_KEY="test-google",
                                GEMINI_MEDIA_MODELS="model-a, models/model-b")
        config.start()
        self.addCleanup(config.stop)
        self.calls = []
        previous = EmbeddingService._shared_client
        self.addCleanup(setattr, EmbeddingService, "_shared_client", previous)

    def use(self, handler):
        def record(request):
            self.calls.append(str(request.url).removeprefix(BASE))
            self.assertEqual(request.headers["x-goog-api-key"], "test-google")
            self.assertNotIn("key=", str(request.url))
            return handler(request)
        EmbeddingService._shared_client = httpx.AsyncClient(transport=httpx.MockTransport(record))

    async def test_falls_back_on_retired_model_and_quota(self):
        for status in (404, 429, 503):
            self.calls.clear()
            self.use(lambda r, status=status: httpx.Response(status, json={"error": {}})
                     if "model-a" in str(r.url) else ok([{"text": "bài giảng"}]))
            text = await self.service._generate_media_async([{"text": "x"}], timeout=5)
            self.assertEqual(text, "bài giảng")
            self.assertEqual(self.calls, ["model-a:generateContent", "model-b:generateContent"])

    async def test_falls_back_on_network_error(self):
        def handler(request):
            if "model-a" in str(request.url):
                raise httpx.ConnectTimeout("slow", request=request)
            return ok([{"text": "ok"}])
        self.use(handler)
        self.assertEqual(await self.service._generate_media_async([{"text": "x"}], timeout=5), "ok")

    async def test_bad_request_is_not_hidden_by_fallback(self):
        self.use(lambda r: httpx.Response(400, json={"error": {"message": "bad file_uri"}}))
        with self.assertRaises(RuntimeError):
            await self.service._generate_media_async([{"text": "x"}], timeout=5)
        self.assertEqual(self.calls, ["model-a:generateContent"])

    async def test_all_models_failing_raises(self):
        self.use(lambda r: httpx.Response(429, json={}))
        with self.assertRaises(RuntimeError):
            await self.service._generate_media_async([{"text": "x"}], timeout=5)
        self.assertEqual(len(self.calls), 2)

    async def test_joins_text_parts_and_skips_thoughts(self):
        self.use(lambda r: ok([{"text": "suy nghĩ", "thought": True}, {"text": "## A"}, {"text": "\n- B"}]))
        self.assertEqual(await self.service._generate_media_async([{"text": "x"}], timeout=5), "## A\n- B")

    async def test_video_url_sends_file_uri(self):
        def handler(request):
            parts = json.loads(request.content)["contents"][0]["parts"]
            self.assertEqual(parts[1], {"file_data": {"file_uri": "https://www.youtube.com/watch?v=abc"}})
            return ok([{"text": "tóm tắt"}])
        self.use(handler)
        self.assertEqual(await self.service.extract_video_context_from_url('"https://www.youtube.com/watch?v=abc"'), "tóm tắt")

    async def test_video_failure_surfaces_http_exception(self):
        self.use(lambda r: httpx.Response(404, json={}))
        with self.assertRaises(HTTPException):
            await self.service.extract_video_context_from_url("https://www.youtube.com/watch?v=abc")


if __name__ == "__main__":
    unittest.main()
