import { htmlEscape } from "escape-goat";
import { log } from "../log.ts";
import type { SendEmail } from "../mail/resend.ts";
import { ACCEPTED_BROADCAST_STATES, CLAIMED, clearClaimCommand } from "./broadcast-state.ts";

export type AlertRequest =
  | { kind: "run-health"; runId: number; violations: string[] }
  | {
      kind: "source-health";
      failing: [sourceId: string, consecutive: number][];
      frozen: [sourceId: string, days: number][];
      frozenDays: number;
      failedThisRun: number;
      totalSources: number;
      threshold: number;
      started: string[];
      recovered: string[];
    }
  | {
      kind: "run-failed";
      workflowId: string;
      runId: number | null;
      reason: string;
      timedOut: boolean;
      sent: boolean;
      broadcastStatus?: string | null;
      date?: string;
    }
  | { kind: "not-sent"; workflowId: string; runId: number; reason: "disabled" | "held-out"; detail: string }
  | { kind: "parked"; workflowId: string; runId: number; stage: ParkedStage; reason: string };

export type ParkedStage = "select" | "coherence";
export type RetryDecision = "retry" | "abort";

export const boxSignalCommand = (workflowId: string, decision: RetryDecision): string =>
  `bin/ssh "$T workflow signal -w ${workflowId} --name retry --input '{\\"decision\\":\\"${decision}\\"}'"`;
export const devSignalCommand = (workflowId: string, decision: RetryDecision): string =>
  `mise run digest:${decision} --workflow ${workflowId}`;

const resumeHint = (runId: number | null) =>
  `<code>mise run digest:start --date ... -- --resume ${runId ?? "N"}</code>`;

const FOOTER =
  '<p style="color: #777; font-size: 0.85em;">This is an automated alert from your News Digest system.</p>\n';

export function alertEmail(req: AlertRequest): { subject: string; html: string; dropped: string } {
  switch (req.kind) {
    case "run-health": {
      const listed = req.violations.map((v) => `  • ${htmlEscape(v)}`).join("\n");
      return {
        subject: `[Alert] Run ${req.runId} completed but violated ${req.violations.length} invariant(s)`,
        html: `<h2>News Digest Run Health Alert</h2>
<p>Run <strong>${req.runId}</strong> completed and exited cleanly, but did not pass its
post-run checks:</p>
<pre>${listed}</pre>
<p>Nothing crashed -- this is the silent-failure class, so the run looks healthy in
the logs. Start with <code>bin/analytics run run-reliability</code>.</p>
${FOOTER}`,
        dropped: `run ${req.runId} violated: ${req.violations.join("; ")}`,
      };
    }
    case "source-health": {
      const listed = req.failing.map(([id, n]) => `  • ${htmlEscape(id)}: ${n} consecutive failures`).join("\n");
      const stale = req.frozen.map(([id, d]) => `  • ${htmlEscape(id)}: nothing new for ${d} days`).join("\n");
      const changes = [
        ...(req.started.length ? [`<strong>${req.started.map(htmlEscape).join(", ")}</strong> started failing`] : []),
        ...(req.recovered.length ? [`${req.recovered.map(htmlEscape).join(", ")} recovered`] : []),
      ];
      const dropped = [
        `${req.failedThisRun}/${req.totalSources} sources failed this run`,
        ...(req.failing.length
          ? [`persistently failing: ${req.failing.map(([id, n]) => `${id} (${n}x)`).join(", ")}`]
          : []),
        ...(req.frozen.length ? [`frozen: ${req.frozen.map(([id, d]) => `${id} (${d} days)`).join(", ")}`] : []),
        ...(req.started.length ? [`started: ${req.started.join(", ")}`] : []),
        ...(req.recovered.length ? [`recovered: ${req.recovered.join(", ")}`] : []),
      ];
      return {
        subject: `[Alert] ${req.failing.length + req.frozen.length} RSS sources failing`,
        html: `<h2>News Digest Source Health Alert</h2>
<p><strong>${req.failedThisRun}/${req.totalSources}</strong> sources failed this run.</p>
<p>Since the last run: ${changes.join("; ")}.</p>
${
  req.failing.length
    ? `<p>The following sources have failed ${req.threshold}+ times in a row:</p>
<pre>${listed}</pre>
`
    : ""
}${
          req.frozen.length
            ? `<p>The following sources answer, but have served nothing new for ${req.frozenDays}+ days:</p>
<pre>${stale}</pre>
`
            : ""
        }<p>Consider checking these feeds or removing them from sources.json.</p>
${FOOTER}`,
        dropped: dropped.join("; "),
      };
    }
    case "run-failed": {
      const what = req.timedOut ? "timed out" : "failed";
      const run = req.runId === null ? "run not started" : `run ${req.runId}`;
      const status = req.broadcastStatus ?? null;
      const delivered = req.sent || (status !== null && ACCEPTED_BROADCAST_STATES.has(status));
      const claimed = !delivered && status?.startsWith(CLAIMED);
      const [headline, state, next] = delivered
        ? [
            `${what} after the digest was sent`,
            `The digest was sent (broadcast ${htmlEscape(status ?? "accepted")}); the failure came after it.`,
            "Do not resume or re-send: readers have it. Only the run's record (story sources, outcome) may need repair.",
          ]
        : claimed
          ? [
              `${what} with a send claim held`,
              `A send attempt holds the day's claim (${htmlEscape(status ?? "")}), so whether the digest went out is unknown.`,
              `Check Resend for the day's broadcast before anything else. If nothing went out, clear the claim in the worker container with <code>${htmlEscape(clearClaimCommand(req.date ?? "DATE"))}</code>, then resume: ${resumeHint(req.runId)}.`,
            ]
          : status !== null
            ? [
                `${what} with delivery unknown`,
                `A broadcast draft exists (status ${htmlEscape(status)}), and whether Resend accepted its send is unknown.`,
                `Check Resend for the day's broadcast before any resume. A resume probes that draft and sends it only if it never went out: ${resumeHint(req.runId)}.`,
              ]
            : [
                what,
                "Today's digest was not sent.",
                `Its history is in the Temporal UI under that workflow id. A resume re-runs only what is missing: ${resumeHint(req.runId)}.`,
              ];
      return {
        subject: `[Alert] ${req.workflowId} ${headline} (${run})`,
        html: `<h2>News Digest Run ${req.timedOut ? "Timed Out" : "Failed"}</h2>
<p>Workflow <strong>${htmlEscape(req.workflowId)}</strong> (${run}) ${what}. ${state}</p>
<pre>${htmlEscape(req.reason)}</pre>
<p>${next}</p>
${FOOTER}`,
        dropped: `${req.workflowId} ${headline} (${run}): ${req.reason}`,
      };
    }
    case "not-sent": {
      const why = req.reason === "disabled" ? "broadcasting disabled on this worker" : "no time left for the send";
      const next =
        req.reason === "disabled"
          ? "Nothing was published or sent. Set BROADCAST_ENABLED=true on the worker that should send."
          : `The run's time budget could not fit the send and its record before the deadline, so nothing was published or sent. To send it, resume it on a fresh budget; it sends at once if its pre-send checks pass, and holds 15 minutes first if not: ${resumeHint(req.runId)}.`;
      return {
        subject: `[Alert] Digest not sent: ${why} (run ${req.runId})`,
        html: `<h2>News Digest Not Sent</h2>
<p>Workflow <strong>${htmlEscape(req.workflowId)}</strong> (run ${req.runId}) ended without sending: ${htmlEscape(req.detail)}.</p>
<p>${next}</p>
${FOOTER}`,
        dropped: `${req.workflowId} (run ${req.runId}) not sent: ${req.detail}`,
      };
    }
    case "parked": {
      const commands = (["retry", "abort"] as const)
        .map(
          (d) =>
            `<li>${d}: on the box <code>${htmlEscape(boxSignalCommand(req.workflowId, d))}</code>; on the dev stack <code>${htmlEscape(devSignalCommand(req.workflowId, d))}</code></li>`,
        )
        .join("\n");
      return {
        subject: `[Alert] ${req.workflowId} parked at ${req.stage}, waiting for retry or abort (run ${req.runId})`,
        html: `<h2>News Digest Run Parked</h2>
<p>Workflow <strong>${htmlEscape(req.workflowId)}</strong> (run ${req.runId}) failed at <strong>${req.stage}</strong> and waits for the operator:</p>
<pre>${htmlEscape(req.reason)}</pre>
<p>Retry runs ${req.stage} again; abort ends the run unsent. Unanswered, the run fails at its run deadline.</p>
<ul>
${commands}
</ul>
<p><code>$T</code> is the admin-tools command in the Temporal runbook's "Day to day".</p>
${FOOTER}`,
        dropped: `${req.workflowId} (run ${req.runId}) parked at ${req.stage}: ${req.reason}`,
      };
    }
    default: {
      const unknown: never = req;
      throw new Error(`no alert for ${JSON.stringify(unknown)}`);
    }
  }
}

export interface AlertDeps {
  env: Record<string, string | undefined>;
  send: SendEmail;
  attempt: number;
  maxAttempts: number;
  idempotencyKey?: string;
}

export async function sendAlert(req: AlertRequest, deps: AlertDeps): Promise<"sent" | "dropped"> {
  const { subject, html, dropped } = alertEmail(req);
  const to = deps.env["HEALTH_ALERT_EMAIL"];
  const apiKey = deps.env["RESEND_API_KEY"];
  const from = deps.env["RESEND_FROM"];
  if (!to || !apiKey || !from) {
    const missing = Object.entries({ HEALTH_ALERT_EMAIL: to, RESEND_API_KEY: apiKey, RESEND_FROM: from })
      .filter(([, v]) => !v)
      .map(([k]) => k);
    log.error(
      `ALERTING MISCONFIGURED (${missing.join("/")} unset): ${req.kind} alert DROPPED, not delivered. It said: ${dropped}`,
    );
    return "dropped";
  }
  try {
    await deps.send(
      { from: `News Digest Alerts <${from}>`, to: [to], subject, html },
      deps.idempotencyKey ? { idempotencyKey: deps.idempotencyKey } : undefined,
    );
  } catch (e) {
    if (deps.attempt < deps.maxAttempts) throw e;
    log.error(`${req.kind} alert send FAILED (${String(e)}); alert DROPPED. It said: ${dropped}`);
    return "dropped";
  }
  log.info({ stage: "alert", kind: req.kind, sent: to });
  return "sent";
}
