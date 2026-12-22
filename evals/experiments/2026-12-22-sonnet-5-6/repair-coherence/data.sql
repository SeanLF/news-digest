copy (select json_build_object('run', run_id, 'name', name, 'content', content) from artifacts
 where status = 'current' and run_id between 335 and 393
 and name ~ '^(draft_s\d+\.json|corpus\.json|articles_\d+\.csv|article_fulltext\.json|coherence_report\.json|repair_resolution\.json)$'
 order by run_id, name) to stdout with (format csv, quote E'\x01', delimiter E'\x02')
