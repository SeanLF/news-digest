import fulltext


def test_strip_tracking_drops_traffic_source():
    url = "https://www.aljazeera.com/news/2026/12/1/story?traffic_source=rss"
    assert fulltext.strip_tracking(url) == "https://www.aljazeera.com/news/2026/12/1/story"


def test_strip_tracking_keeps_other_parameters_in_order():
    assert fulltext.strip_tracking("https://a.test/p?id=7&utm_source=x&page=2") == "https://a.test/p?id=7&page=2"


def test_strip_tracking_keeps_a_url_with_no_query_and_the_fragment():
    assert fulltext.strip_tracking("https://a.test/p") == "https://a.test/p"
    assert fulltext.strip_tracking("https://a.test/p?fbclid=1#top") == "https://a.test/p#top"
