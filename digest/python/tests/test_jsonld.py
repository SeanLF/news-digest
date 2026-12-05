"""The page's schema.org JSON-LD gives the byline, genre, publisher and free-to-read flag."""

import json
import socket

import fulltext
import pytest
from test_fetch_guard import PUBLIC_V4, _serving


def _page(*blocks: str) -> str:
    scripts = "".join(f'<script type="application/ld+json">{b}</script>' for b in blocks)
    return f"<html><head>{scripts}</head><body><article><p>Body.</p></article></body></html>"


def test_a_news_article_with_an_author_list_gives_the_joined_distinct_names():
    ld = json.dumps(
        {
            "@type": "NewsArticle",
            "author": [{"@type": "Person", "name": "Ada Lovelace"}, "Grace Hopper", {"name": "Ada Lovelace"}, {}],
        }
    )
    assert fulltext._extract_jsonld(_page(ld)) == {"by": "Ada Lovelace, Grace Hopper"}


def test_a_graph_page_gives_genre_and_publisher():
    ld = json.dumps(
        {
            "@context": "https://schema.org",
            "@graph": [
                {"@type": "WebSite", "name": "Site"},
                {
                    "@type": ["Thing", "OpinionNewsArticle"],
                    "author": {"name": "Jo Writer"},
                    "publisher": {"@type": "Organization", "name": "The Paper"},
                },
            ],
        }
    )
    assert fulltext._extract_jsonld(_page(ld)) == {"by": "Jo Writer", "genre": "Opinion", "publisher": "The Paper"}


@pytest.mark.parametrize(
    ("value", "expected"),
    [("False", False), ("false", False), (False, False), ("true", True), ("True", True), (True, True)],
)
def test_is_accessible_for_free_becomes_a_bool(value, expected):
    ld = json.dumps({"@type": "Article", "isAccessibleForFree": value})
    assert fulltext._extract_jsonld(_page(ld)) == {"free": expected}


def test_an_unrecognised_free_value_is_absent():
    ld = json.dumps({"@type": "Article", "isAccessibleForFree": "maybe"})
    assert fulltext._extract_jsonld(_page(ld)) == {}


def test_broken_json_is_ignored_and_a_later_block_still_counts():
    good = json.dumps({"@type": "BlogPosting", "author": "Sam"})
    assert fulltext._extract_jsonld(_page("{not json", good)) == {"by": "Sam"}


def test_a_page_without_json_ld_gives_nothing():
    assert fulltext._extract_jsonld("<html><body><p>x</p></body></html>") == {}
    assert fulltext._extract_jsonld("") == {}


def test_a_non_article_type_gives_nothing():
    assert fulltext._extract_jsonld(_page(json.dumps({"@type": "Product", "author": "X"}))) == {}


def test_fetch_one_carries_the_meta(monkeypatch):
    def fake_getaddrinfo(host, port, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (PUBLIC_V4, port))]

    state = {}
    monkeypatch.setattr(fulltext, "_getaddrinfo", fake_getaddrinfo)
    monkeypatch.setattr(
        fulltext,
        "_connect",
        lambda family, sockaddr, timeout: socket.create_connection(("127.0.0.1", state["port"]), timeout=timeout),
    )
    ld = json.dumps({"@type": "NewsArticle", "author": "Ada", "isAccessibleForFree": "False"})
    page = (
        "<html><head><title>Council votes</title>"
        '<meta property="og:title" content="Council votes">'
        '<meta property="article:published_time" content="2026-09-26T07:21:00Z">'
        '<link rel="canonical" href="https://news.test/story">' + f'<script type="application/ld+json">{ld}</script>'
        "</head><body><article><h1>Council votes</h1>"
        + "<p>The council met on Tuesday and voted on the budget for the coming year.</p>" * 6
        + "</article></body></html>"
    ).encode()
    with _serving({"/story": (200, {}, page)}) as (port, _hits):
        state["port"] = port
        aid, text, meta = fulltext._fetch_one("A1", "http://news.test/story", 4000)
    assert aid == "A1"
    assert "council met on Tuesday" in text
    assert meta == {"by": "Ada", "free": False}


def test_results_with_meta_are_objects_and_without_are_strings(monkeypatch):
    rows = {
        "A1": ("A1", "text one", {"by": "Ada"}),
        "A2": ("A2", "text two", {}),
    }
    monkeypatch.setattr(fulltext, "_fetch_one", lambda aid, *a, **k: rows[aid])
    results, _ = fulltext._collect_inline([("A1", "u1"), ("A2", "u2")], max_chars=4000, deadline_s=60, max_doc_chars=0)
    assert results == {"A1": {"text": "text one", "meta": {"by": "Ada"}}, "A2": "text two"}


def test_the_worker_protocol_round_trips_both_forms():
    stdout = (
        json.dumps({"id": "A1", "text": "one", "meta": {"by": "Ada"}})
        + "\n"
        + json.dumps({"id": "A2", "text": "two"})
        + "\n"
    ).encode()
    results, skipped, _ = fulltext._parse_worker_results(stdout)
    assert skipped == 0
    assert results == {"A1": {"text": "one", "meta": {"by": "Ada"}}, "A2": "two"}
