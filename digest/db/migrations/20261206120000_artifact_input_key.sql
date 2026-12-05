-- migrate:up

-- The hash of everything that went into the stage run that produced this artifact (prompt, model,
-- input files, message). A resume reuses the artifact only when the hash is the same now. NULL is an
-- artifact stored before this column existed, or one from a stage not yet keyed.
ALTER TABLE artifacts ADD COLUMN input_key text;

-- migrate:down

ALTER TABLE artifacts DROP COLUMN input_key;
