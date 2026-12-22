-- Read digest_read: a connection to digest_clone breaks a replay that copies it.
copy (
 select json_build_object('kind', 'update', 'run', run_id, 'thread', thread_id, 'label', label, 'content', content) from thread_updates where run_id <= 393
 union all
 select json_build_object('kind', 'links', 'run', run_id, 'content', content) from artifacts
 where status = 'current' and run_id between 354 and 393 and name = 'thread_links.json'
) to stdout with (format csv, quote E'\x01', delimiter E'\x02')
