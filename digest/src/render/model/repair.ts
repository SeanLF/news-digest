import { assertNoUrls, scrubUrls } from "../../contracts/ids.ts";
import type { RepairRequest } from "../../contracts/repair.ts";

export function repairFiles(requests: RepairRequest[], cited: [string, string][]): [string, string][] {
  const files: [string, string][] = [["repair_requests.json", JSON.stringify({ requests }, null, 2)], ...cited];
  return files.map(([name, raw]) => {
    const text = scrubUrls(raw);
    assertNoUrls(text);
    return [name, text];
  });
}
