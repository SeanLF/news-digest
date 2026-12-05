"""robots.txt (RFC 9309) is honoured before an article page is fetched, on the URL with its tracking
parameters dropped. Every fetch is against a loopback server through the real guard."""

import socket

import fulltext
import pytest
from test_fetch_guard import PAGE, PUBLIC_V4, _serving

REAL_ROBOTS = True


@pytest.fixture
def net(monkeypatch):
    def fake_getaddrinfo(host, port, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (PUBLIC_V4, port))]

    state = {}

    def fake_connect(family, sockaddr, timeout):
        return socket.create_connection(("127.0.0.1", state["port"]), timeout=timeout)

    monkeypatch.setattr(fulltext, "_getaddrinfo", fake_getaddrinfo)
    monkeypatch.setattr(fulltext, "_connect", fake_connect)
    return state


def _robots(status, body=b""):
    return {"/robots.txt": (status, {}, body), "/story": (200, {}, PAGE)}


def test_strip_tracking_drops_traffic_source():
    url = "https://www.aljazeera.com/news/2026/12/1/story?traffic_source=rss"
    assert fulltext.strip_tracking(url) == "https://www.aljazeera.com/news/2026/12/1/story"


def test_strip_tracking_keeps_other_parameters_in_order():
    assert fulltext.strip_tracking("https://a.test/p?id=7&utm_source=x&page=2") == "https://a.test/p?id=7&page=2"


def test_strip_tracking_keeps_a_url_with_no_query_and_the_fragment():
    assert fulltext.strip_tracking("https://a.test/p") == "https://a.test/p"
    assert fulltext.strip_tracking("https://a.test/p?fbclid=1#top") == "https://a.test/p#top"


def test_a_wildcard_rule_on_a_tracking_parameter_allows_the_stripped_article_url(net):
    rules = b"User-agent: *\nDisallow: /*?traffic_source=\n"
    with _serving(_robots(200, rules)) as (port, hits):
        net["port"] = port
        url = "http://news.test/story?traffic_source=rss"
        assert fulltext._robots_allowed(url) is False
        assert fulltext._robots_allowed(fulltext.strip_tracking(url)) is True
        assert fulltext._fetch_one("A1", url, 4000)[0] == "A1"
    assert "/story" in hits


def test_disallow_everything_disallows_and_the_page_is_never_fetched(net, caplog):
    with _serving(_robots(200, b"User-agent: *\nDisallow: /\n")) as (port, hits), caplog.at_level("INFO"):
        net["port"] = port
        assert fulltext._fetch_one("A1", "http://news.test/story", 4000) == ("A1", None, {})
    assert hits == ["/robots.txt"]
    assert "robots.txt disallows news.test" in caplog.text
    assert "/story" not in caplog.text


def test_a_missing_robots_txt_allows(net):
    with _serving(_robots(404)) as (port, _hits):
        net["port"] = port
        assert fulltext._robots_allowed("http://news.test/story") is True


def test_a_server_error_on_robots_txt_disallows(net):
    with _serving(_robots(503)) as (port, _hits):
        net["port"] = port
        assert fulltext._robots_allowed("http://news.test/story") is False


def test_a_refused_robots_txt_hop_disallows(net):
    routes = {"/robots.txt": (302, {"Location": "http://127.0.0.1:9/robots.txt"}, b"")}
    with _serving(routes) as (port, _hits):
        net["port"] = port
        assert fulltext._robots_allowed("http://news.test/story") is False


def test_one_hosts_robots_txt_is_fetched_once_for_several_articles(net):
    routes = {**_robots(200, b"User-agent: *\nDisallow: /private\n"), "/a": (200, {}, PAGE), "/b": (200, {}, PAGE)}
    with _serving(routes) as (port, hits):
        net["port"] = port
        for path in ("/a", "/b", "/story"):
            assert fulltext._robots_allowed(f"http://news.test{path}") is True
        assert fulltext._robots_allowed("http://news.test/private") is False
    assert hits.count("/robots.txt") == 1
