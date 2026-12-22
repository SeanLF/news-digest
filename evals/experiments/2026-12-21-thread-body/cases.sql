copy (select jsonb_build_object('run',c.run_id,'ctx',c.content::jsonb,'sel',s.content::jsonb,
 'upd',(select jsonb_object_agg(thread_id,content::jsonb) from thread_updates u where u.run_id=c.run_id and content is not null))
 from artifacts c join artifacts s on s.run_id=c.run_id and s.name='selections.json' and s.status='current'
 where c.name='thread_context.json' and c.status='current' order by c.run_id) to stdout with (format csv, quote E'\x01', delimiter E'\x02')
