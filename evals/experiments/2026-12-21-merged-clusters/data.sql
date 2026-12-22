copy (select jsonb_build_object('run',r.id,
 'clusters',(select content::jsonb from artifacts a where a.run_id=r.id and status='current' and name='clusters.json'),
 'selected',(select content::jsonb from artifacts a where a.run_id=r.id and status='current' and name='selected.json'),
 'tags',(select content::jsonb->'tags' from artifacts a where a.run_id=r.id and status='current' and name='cluster_tags.json'),
 'index',(select content::jsonb from artifacts a where a.run_id=r.id and status='current' and name='article_index.json'),
 'corpus',(select jsonb_agg(jsonb_build_object('id',x->>'id','n',(x->'ninjs')-'bodies')) from artifacts a, jsonb_array_elements(content::jsonb) x where a.run_id=r.id and status='current' and name='corpus.json'))
 from runs r where r.id between 307 and 393 and r.outcome='sent' order by 1) to stdout with (format csv, quote E'\x01', delimiter E'\x02')
