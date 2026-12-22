import { joinTags } from "../../../digest/src/cluster/join.ts";
import type { Candidate } from "./score.ts";

export const cluster: Candidate = (r) => joinTags(r.ids, r.tags, Number(process.env["T"] ?? 0.8));
