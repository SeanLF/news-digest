export const TASK_QUEUE = "digest";
export const temporalNamespace = (env: Record<string, string | undefined> = process.env): string =>
  env["TEMPORAL_NAMESPACE"] ?? "default";
