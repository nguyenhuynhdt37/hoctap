from types import SimpleNamespace
from unittest.mock import MagicMock
import json
import pytest
from fastapi import HTTPException
from app.agent.contracts import CreateSession
from app.agent.tools import CatalogSearch
from app.core.settings import settings






def test_catalog_can_browse_without_inventing_search_keywords():
    assert CatalogSearch().query == ''
    assert CatalogSearch(query='').query == ''
