"""Every test starts with an empty robots cache and, unless its module sets REAL_ROBOTS, with
robots.txt allowing everything, so a test that fakes `_download` never reaches the network."""

import fulltext
import pytest


@pytest.fixture(autouse=True)
def _robots(request, monkeypatch):
    fulltext._ROBOTS.clear()
    if not getattr(request.module, "REAL_ROBOTS", False):
        monkeypatch.setattr(fulltext, "_robots_allowed", lambda url, allow=frozenset(): True)
    yield
    fulltext._ROBOTS.clear()
