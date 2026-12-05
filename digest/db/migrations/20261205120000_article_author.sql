-- migrate:up

-- The byline the feed gave the entry, as fetched. NULL is an entry without one or a row stored
-- before this column existed.
ALTER TABLE articles ADD COLUMN author text;

-- migrate:down

ALTER TABLE articles DROP COLUMN author;
