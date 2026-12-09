-- migrate:up

-- The dormancy count is grouped once over distinct last_run_id values, not counted per
-- thread in a correlated subquery: there are far fewer distinct last_run_id values than threads.
CREATE OR REPLACE VIEW thread_state AS
  WITH published AS (
    SELECT u.* FROM thread_updates u WHERE u.run_id IN (SELECT run_id FROM published_runs)
  ), latest AS (
    SELECT DISTINCT ON (thread_id) thread_id, run_id AS last_run_id, label, created_at AS updated_at
    FROM published ORDER BY thread_id, run_id DESC, id DESC
  ), counts AS (
    SELECT thread_id, count(*) AS update_count FROM published GROUP BY thread_id
  ), sent AS (
    SELECT run_id FROM sent_runs WHERE run_id < (SELECT max(id) FROM runs)
  ), later AS (
    SELECT d.last_run_id, count(s.run_id) AS sent_since
    FROM (SELECT DISTINCT last_run_id FROM latest) d
    LEFT JOIN sent s ON s.run_id > d.last_run_id
    GROUP BY d.last_run_id
  )
  SELECT t.id, l.label,
         CASE
           WHEN t.merged_into_id IS NOT NULL THEN 'merged'
           WHEN lt.sent_since > 3 THEN 'dormant'
           ELSE 'active'
         END AS status,
         t.created_run_id, l.last_run_id, t.created_at, l.updated_at, t.merged_into_id,
         c.update_count
  FROM threads t JOIN latest l ON l.thread_id = t.id
  JOIN counts c ON c.thread_id = t.id
  JOIN later lt ON lt.last_run_id = l.last_run_id;

-- migrate:down

CREATE OR REPLACE VIEW thread_state AS
  WITH published AS (
    SELECT u.* FROM thread_updates u WHERE u.run_id IN (SELECT run_id FROM published_runs)
  ), latest AS (
    SELECT DISTINCT ON (thread_id) thread_id, run_id AS last_run_id, label, created_at AS updated_at
    FROM published ORDER BY thread_id, run_id DESC, id DESC
  ), counts AS (
    SELECT thread_id, count(*) AS update_count FROM published GROUP BY thread_id
  )
  SELECT t.id, l.label,
         CASE
           WHEN t.merged_into_id IS NOT NULL THEN 'merged'
           WHEN (SELECT count(*) FROM sent_runs s
                 WHERE s.run_id > l.last_run_id AND s.run_id < (SELECT max(id) FROM runs)) > 3 THEN 'dormant'
           ELSE 'active'
         END AS status,
         t.created_run_id, l.last_run_id, t.created_at, l.updated_at, t.merged_into_id,
         c.update_count
  FROM threads t JOIN latest l ON l.thread_id = t.id
  JOIN counts c ON c.thread_id = t.id;
