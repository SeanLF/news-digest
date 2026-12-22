select jsonb_build_object('run',r.id,
 'recap',(select content from artifacts a where a.run_id=r.id and status='current' and name='recap.txt'),
 'yesterday',(select content from artifacts a where a.run_id=r.id and status='current' and name='yesterday_headlines.txt'),
 'clusters',(select content::jsonb->'clusters' from artifacts a where a.run_id=r.id and status='current' and name='clusters.json'),
 'selected',(select content::jsonb from artifacts a where a.run_id=r.id and status='current' and name='selected.json'),
 'titles',coalesce(
  (select jsonb_object_agg(x->>'id',x->'ninjs'->'headlines'->0->>'value') from artifacts a, jsonb_array_elements(content::jsonb) x where a.run_id=r.id and status='current' and name='corpus.json'),
  (select jsonb_object_agg(k,v->>'original_title') from artifacts a, jsonb_each(content::jsonb) e(k,v) where a.run_id=r.id and status='current' and name='article_index.json')))
 from runs r where r.id between 353 and 393 and r.outcome='sent' order by 1
