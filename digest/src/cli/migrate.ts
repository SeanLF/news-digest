import { log } from "../log.ts";
import { dbUrl } from "../store/db.ts";
import { migrate } from "../store/schema.ts";

migrate(dbUrl());
log.info("migrate: the product schema is current");
