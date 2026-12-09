-- migrate:up

-- The home page counts distinct (run_id, headline) stories over the must/should tiers on every
-- request: a partial covering index turns that heap scan into an index-only scan in (run_id,
-- headline) order, and btree deduplication keeps it small because one headline repeats per source.
CREATE INDEX story_sources_run_headline ON story_sources (run_id, headline) WHERE tier IN ('must_know', 'should_know');

-- migrate:down

DROP INDEX story_sources_run_headline;
