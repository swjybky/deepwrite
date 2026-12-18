import { findExternalControlTool } from "@deepwrite/contracts/external-control";
import { sha256Hex } from "@deepwrite/shared/node";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ExternalControl } from "../../external-control";
import { createRemoteActivity, type RemoteActivity } from "./activity";
import {
  readPrivateJson,
  writePrivateJson
} from "../../external-control/control-state-file";
import { ExternalControlError } from "../../external-control/errors";
import { withConfigurationLock } from "../../../main/configuration-lock";
import { snapshotApprovalResource } from "./approval-resource";
import { remoteToolResult, remoteErrorMessages } from "./results";
import { grantKey, whileActive, type RemoteCallContext } from "./types";

const identity = z.string().min(1).max(512);
const grant = z.object({
  serviceId: z.string(),
  tenantId: identity,
  deviceId: identity,
  subjectId: identity,
  grantId: identity,
  grantVersion: z.number().int().positive(),
  epoch: identity.optional(),
  expiresAt: z.string().optional(),
  approvedAt: z.string()
});
const ownedRun = z.object({
  id: identity,
  owner: identity.max(4096),
  grantId: identity,
  kind: z.enum(["run", "test"]),
  active: z.boolean(),
  sessionId: identity.optional()
});
const access = z.object({ grants: z.array(grant), runs: z.array(ownedRun) });
type Access = z.infer<typeof access>;
export type RemoteGrant = z.infer<typeof grant>;
type OwnedRun = z.infer<typeof ownedRun>;

export interface RemoteApprovalIntent {
  kind: "grant" | "operation";
  context: RemoteCallContext;
  tool: string;
  action?: string;
  targets: Record<string, string>;
  digest: string;
  force: boolean;
}

interface Options {
  externalControl: Pick<ExternalControl, "callRemote" | "remoteLongPreview">;
  directory: string;
  serviceId(): string;
  confirm(intent: RemoteApprovalIntent, signal: AbortSignal): Promise<boolean>;
  check(context: RemoteCallContext): void;
  beforeRestart?(
    context: RemoteCallContext,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<void>;
  onActivity?(entry: RemoteActivity): void;
}

// Every new tool prompts until its operations have explicitly been reviewed.
const reviewedReads = new Set([
  "get_app_status",
  "list_works",
  "get_work",
  "read_document",
  "search_text",
  "get_catalog_structure",
  "get_long_structure",
  "preview_long_structure",
  "get_work_context",
  "get_work_bindings",
  "list_libraries",
  "get_library",
  "read_entry",
  "list_agent_teams",
  "list_presets",
  "get_agent_run",
  "list_trash"
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function unauthorized() {
  return new ExternalControlError(
    "external.unauthorized",
    "The owner has not authorized this request."
  );
}
function busy() {
  return new ExternalControlError(
    "external.busy",
    "The remote operation budget has been reached."
  );
}
function boundSignal(
  context: RemoteCallContext,
  signal: AbortSignal,
  budget = 120_000
) {
  const remaining = Math.max(
    0,
    Math.min(
      budget,
      context.deadline - Date.now(),
      Date.parse(context.auth.expiresAt) - Date.now()
    )
  );
  return AbortSignal.any([signal, AbortSignal.timeout(Math.floor(remaining))]);
}

function operationIntent(
  context: RemoteCallContext,
  tool: string,
  args: Record<string, unknown>
): RemoteApprovalIntent {
  const targets: Record<string, string> = {};
  const mutation = asRecord(args.mutation);
  for (const source of [args, mutation]) {
    for (const [key, value] of Object.entries(source)) {
      if (
        (typeof value === "number" || typeof value === "string") &&
        /^(?:id|.*Id|domain|type|title|name|format|baseRevision|baseProjectRevision|updatedAt|mode)$/u.test(
          key
        )
      )
        targets[key] = String(value).slice(0, 256);
    }
  }
  if (args.confirmDelete === true) targets.confirmDelete = "true";
  if (args.domain === "plot" && mutation.type !== "setEnabled")
    targets.scope = "all short and script works";
  const impact = asRecord(asRecord(args.expectedImpact).impact);
  for (const [key, ids] of Object.entries(impact)) {
    if (Array.isArray(ids)) targets[key] = String(ids.length);
  }
  const action = args.action ?? mutation.type;
  return {
    kind: "operation",
    context,
    tool,
    targets,
    ...(typeof action === "string" && { action }),
    force: args.force === true,
    digest: sha256Hex(
      JSON.stringify([
        context.epoch,
        context.auth.grantVersion,
        grantKey(context.auth),
        tool,
        args
      ])
    )
  };
}

export function createRemoteToolExecutor(options: Options) {
  const path = join(options.directory, "access.json");
  const activity = createRemoteActivity(options.directory, options.onActivity);
  const { log } = activity;
  const starts: { owner: string; time: number }[] = [];
  const reservations = new Set<{ owner: string }>();
  let pending = 0;
  const questions = new Map<
    string,
    {
      grantId: string;
      decision: Promise<void>;
      version: number;
      controller: AbortController;
      waiters: number;
    }
  >();
  const refusals = new Map<string, number>();
  const transferring = new Map<string, number>();
  const runCalls = new Map<string, Set<AbortController>>();

  const identityKey = (ctx: RemoteCallContext) =>
    JSON.stringify([options.serviceId(), grantKey(ctx.auth)]);

  const load = async (): Promise<Access> =>
    (await readPrivateJson(path, access)) ?? { grants: [], runs: [] };
  const update = (change: (value: Access) => void) =>
    withConfigurationLock(path, async () => {
      const value = await load();
      change(value);
      await writePrivateJson(path, value);
    });

  function check(context: RemoteCallContext, signal: AbortSignal) {
    options.check(context);
    const expiry = Date.parse(context.auth.expiresAt);
    if (
      signal.aborted ||
      !Number.isFinite(expiry) ||
      !Number.isFinite(context.deadline) ||
      Date.now() >= Math.min(context.deadline, expiry) ||
      context.auth.scope !== "mcp:tools"
    )
      throw unauthorized();
  }

  async function approve(intent: RemoteApprovalIntent, signal: AbortSignal) {
    if (pending >= 8) throw busy();
    const limited = boundSignal(intent.context, signal, 40_000);
    check(intent.context, limited);
    pending++;
    let abort!: () => void;
    try {
      await log(intent.context, intent.tool, "pending", intent.digest);
      check(intent.context, limited);
      const expired = new Promise<never>((_, reject) => {
        abort = () => reject(unauthorized());
        limited.addEventListener("abort", abort, { once: true });
      });
      const allowed = await Promise.race([
        expired,
        options.confirm(intent, limited)
      ]);
      check(intent.context, limited);
      if (!allowed) {
        if (intent.kind === "grant")
          refusals.set(identityKey(intent.context), Date.now() + 60_000);
        throw unauthorized();
      }
    } finally {
      if (abort) limited.removeEventListener("abort", abort);
      pending--;
    }
  }

  async function authorize(
    context: RemoteCallContext,
    sourceSignal: AbortSignal
  ) {
    const signal = boundSignal(context, sourceSignal);
    check(context, signal);
    const { auth } = context;
    const owner = identityKey(context);
    const serviceId = options.serviceId();
    const same = (candidate: RemoteGrant) =>
      candidate.serviceId === serviceId &&
      grantKey(candidate) === grantKey(auth);
    const current = await load();
    check(context, signal);
    const matchesCurrent = (g: RemoteGrant) =>
      same(g) && g.grantVersion === auth.grantVersion;
    const remembered = current.grants.find(matchesCurrent);
    if (remembered) {
      if (
        remembered.epoch !== context.epoch ||
        remembered.expiresAt !== auth.expiresAt
      ) {
        await update((value) => {
          check(context, signal);
          const g = value.grants.find(matchesCurrent);
          if (!g) throw unauthorized();
          g.epoch = context.epoch;
          g.expiresAt = auth.expiresAt;
        });
      }
      return;
    }
    for (const [key, until] of refusals)
      if (until <= Date.now()) refusals.delete(key);
    if (refusals.has(owner)) throw unauthorized();
    const key = JSON.stringify([owner, auth.grantVersion, context.epoch]);
    let question = questions.get(key);
    if (!question) {
      const controller = new AbortController();
      const decide = async () => {
        try {
          await approve(
            { ...operationIntent(context, "initialize", {}), kind: "grant" },
            controller.signal
          );
          await update((value) => {
            check(context, controller.signal);
            value.grants = value.grants.filter((candidate) => !same(candidate));
            value.grants.push(
              grant.parse({
                ...auth,
                serviceId,
                epoch: context.epoch,
                approvedAt: new Date().toISOString()
              })
            );
          });
          check(context, controller.signal);
          await log(context, "initialize", "accepted");
        } catch (error) {
          await log(context, "initialize", "denied");
          throw error;
        } finally {
          questions.delete(key);
        }
      };
      question = {
        controller,
        grantId: auth.grantId,
        version: auth.grantVersion,
        decision: decide(),
        waiters: 0
      };
      questions.set(key, question);
    }
    const shared = question;
    shared.waiters++;
    try {
      await whileActive(signal, () => shared.decision);
      check(context, signal);
    } finally {
      if (--shared.waiters === 0) shared.controller.abort();
    }
  }

  function callForOwner(run: OwnedRun, stop = false) {
    const tool =
      run.kind === "test"
        ? "preset_test"
        : stop
          ? "stop_agent_run"
          : "get_agent_run";
    const args =
      run.kind === "test"
        ? { action: stop ? "stop" : "get", testId: run.id }
        : { runId: run.id };
    return options.externalControl.callRemote(
      tool,
      args,
      run.grantId,
      () => {},
      AbortSignal.timeout(30_000)
    );
  }
  const isActive = (status: unknown) =>
    [
      "running",
      "waiting_for_input",
      "waiting_for_user",
      "queued",
      "starting"
    ].includes(String(status));

  async function reserveStart(owner: string, guard: () => void) {
    const now = Date.now();
    while (starts.length && starts[0]!.time <= now - 60_000) starts.shift();
    if (
      starts.length >= 12 ||
      starts.filter((s) => s.owner === owner).length >= 4
    )
      throw busy();
    const reservation = { owner };
    reservations.add(reservation);
    try {
      let active = (await load()).runs.filter((r) => r.active);
      const full = () =>
        active.length + reservations.size > 4 ||
        active.filter((r) => r.owner === owner).length +
          [...reservations].filter((s) => s.owner === owner).length >
          2;
      if (full()) {
        const ended = new Set<string>();
        for (const run of active) {
          guard();
          try {
            if (!isActive(asRecord(await callForOwner(run)).status))
              ended.add(run.id);
          } catch (error) {
            if (
              error instanceof ExternalControlError &&
              error.code === "external.not_found"
            )
              ended.add(run.id);
          }
        }
        if (ended.size)
          await update((v) => {
            for (const run of v.runs) if (ended.has(run.id)) run.active = false;
          });
        active = (await load()).runs.filter((r) => r.active);
      }
      guard();
      if (
        full() ||
        starts.length >= 12 ||
        starts.filter((s) => s.owner === owner).length >= 4
      )
        throw busy();
      starts.push({ owner, time: now });
      return () => reservations.delete(reservation);
    } catch (error) {
      reservations.delete(reservation);
      throw error;
    }
  }

  async function transferRun(runId: string, grantId: string) {
    const fenced: string[] = [];
    let context: RemoteCallContext | undefined;
    try {
      await update((value) => {
        const run = value.runs.find((r) => r.id === runId);
        const target = value.grants.find(
          (g) => g.grantId === grantId && g.serviceId === options.serviceId()
        );
        if (!run || !target?.epoch || !target.expiresAt) throw unauthorized();
        // owner is the serialized (issuer, principal) key also used by records
        // written before transfers were supported.
        const [issuer, principal] = JSON.parse(run.owner) as [string, string];
        const [tenant, device] = JSON.parse(principal) as string[];
        if (
          issuer !== target.serviceId ||
          tenant !== target.tenantId ||
          device !== target.deviceId
        )
          throw unauthorized();
        context = {
          epoch: target.epoch,
          auth: { ...target, expiresAt: target.expiresAt, scope: "mcp:tools" },
          deadline: Date.now() + 30_000,
          traceId: randomUUID()
        };
        check(context, new AbortController().signal);
        const nextOwner = identityKey(context);
        if (run.owner === nextOwner) return;
        // The consent is for one run. Continuing its shared conversation would
        // also grant access to other runs, so invalidate those continuations.
        const sessionId = run.sessionId;
        for (const id of [run.id, sessionId])
          if (id) {
            fenced.push(id);
            transferring.set(id, (transferring.get(id) ?? 0) + 1);
            for (const pending of runCalls.get(id) ?? []) pending.abort();
          }
        if (sessionId)
          for (const item of value.runs)
            if (item.owner === run.owner && item.sessionId === sessionId)
              delete item.sessionId;
        run.owner = nextOwner;
        run.grantId = grantId;
      });
      if (context)
        await log(context, "transferRun", "committed", sha256Hex(runId));
    } finally {
      for (const id of fenced) {
        const count = transferring.get(id)! - 1;
        if (count) transferring.set(id, count);
        else transferring.delete(id);
      }
    }
  }

  async function invoke(
    context: RemoteCallContext,
    tool: string,
    raw: Record<string, unknown>,
    sourceSignal: AbortSignal
  ) {
    const ownership = new AbortController();
    const signal = boundSignal(
      context,
      AbortSignal.any([sourceSignal, ownership.signal])
    );
    const guard = () => check(context, signal);
    guard();
    const schema = findExternalControlTool(tool)?.inputSchema;
    const parsed = schema?.safeParse(raw);
    if (!parsed?.success)
      throw new ExternalControlError(
        "external.invalid_input",
        "Invalid tool or parameters."
      );
    const args = asRecord(parsed.data);
    const owner = identityKey(context);
    const controlId =
      tool === "preset_test"
        ? args.testId
        : tool === "run_agent"
          ? args.sessionId
          : args.runId;
    const key = typeof controlId === "string" ? controlId : undefined;
    if (key) {
      if (transferring.has(key)) throw unauthorized();
      const calls = runCalls.get(key) ?? new Set<AbortController>();
      calls.add(ownership);
      runCalls.set(key, calls);
    }
    if (tool === "run_agent" && !args.sessionId) args.newConversation = true;
    const remotePreviewOwner = JSON.stringify([
      owner,
      context.auth.grantVersion,
      context.epoch
    ]);
    let intent = operationIntent(context, tool, args);
    activity.start(context, tool);
    let accepted = false;
    let resource: Awaited<ReturnType<typeof snapshotApprovalResource>>;
    let release: (() => void) | undefined;
    try {
      const stored = await load();
      if (
        !stored.grants.some(
          (g) =>
            g.serviceId === options.serviceId() &&
            grantKey(g) === grantKey(context.auth) &&
            g.grantVersion === context.auth.grantVersion
        )
      )
        throw unauthorized();
      guard();
      // Keep the work and actual impact counts visible for token-only writes.
      // The write queue resolves the same token again after approval.
      if (
        tool === "manage_long_structure" &&
        typeof args.previewToken === "string"
      ) {
        const review = options.externalControl.remoteLongPreview(
          remotePreviewOwner,
          args.previewToken
        );
        intent = operationIntent(context, tool, { ...args, ...review });
      }
      const isTest = tool === "preset_test";
      const start = tool === "run_agent" || (isTest && args.action === "start");
      const runId = isTest ? args.testId : args.runId;
      if (
        tool === "get_agent_run" ||
        tool === "stop_agent_run" ||
        tool === "answer_agent_question" ||
        (isTest && !start)
      ) {
        if (
          !stored.runs.some(
            (r) =>
              r.owner === owner &&
              r.id === runId &&
              r.kind === (isTest ? "test" : "run")
          )
        )
          throw unauthorized();
      }
      if (tool === "run_agent") {
        if (
          args.sessionId &&
          !stored.runs.some(
            (r) => r.owner === owner && r.sessionId === args.sessionId
          )
        )
          throw unauthorized();
      }
      if (
        !reviewedReads.has(tool) &&
        !(isTest && args.action === "get") &&
        tool !== "stop_agent_run" &&
        !(isTest && args.action === "stop")
      ) {
        resource = await snapshotApprovalResource(tool, args, (name, input) =>
          options.externalControl.callRemote(
            name,
            input,
            context.auth.grantId,
            guard,
            signal
          )
        );
        if (resource) {
          intent.targets.resourceRevision = resource.revision;
          intent.digest = sha256Hex(
            JSON.stringify([intent.digest, resource.revision])
          );
        }
        await approve(intent, signal);
      }
      if (start) release = await reserveStart(owner, guard);
      await log(context, tool, "accepted", intent.digest);
      guard();
      accepted = true;
      const result = await options.externalControl.callRemote(
        tool,
        args,
        context.auth.grantId,
        guard,
        signal,
        {
          remotePreviewOwner,
          ...(resource && { beforeDispatch: resource.recheck }),
          ...(tool === "restart_app" && {
            beforeRestart: async () => {
              if (!options.beforeRestart)
                throw new ExternalControlError(
                  "external.not_ready",
                  "No restart handoff is available."
                );
              await options.beforeRestart(context, args, signal);
            }
          })
        }
      );
      const value = asRecord(result);
      const id = isTest ? value.testId : value.runId;
      if (typeof id === "string") {
        if (start) {
          await update((v) => {
            v.runs.push({
              owner,
              grantId: context.auth.grantId,
              id,
              kind: isTest ? "test" : "run",
              active: isActive(value.status),
              ...(!ownership.signal.aborted &&
                typeof value.sessionId === "string" && {
                  sessionId: value.sessionId
                })
            });
            while (v.runs.length > 2048) {
              const old = v.runs.findIndex((r) => !r.active);
              if (old === -1) break;
              v.runs.splice(old, 1);
            }
          });
        } else if (!isActive(value.status))
          await update((v) => {
            const run = v.runs.find((r) => r.owner === owner && r.id === id);
            if (run) run.active = false;
          });
      }
      if (!reviewedReads.has(tool) && !(isTest && args.action === "get"))
        await log(context, tool, "committed", intent.digest);
      guard();
      await log(context, tool, "returned", intent.digest);
      guard();
      return remoteToolResult(tool, result);
    } catch (error) {
      await log(
        context,
        tool,
        accepted && (!(error instanceof ExternalControlError) || signal.aborted)
          ? "unknown"
          : "denied",
        intent.digest
      );
      if (error instanceof ExternalControlError)
        throw new ExternalControlError(
          error.code,
          remoteErrorMessages[error.code]
        );
      throw error;
    } finally {
      if (key) {
        const calls = runCalls.get(key);
        calls?.delete(ownership);
        if (!calls?.size) runCalls.delete(key);
      }
      activity.finish(context);
      release?.();
    }
  }
  return {
    authorize,
    invoke,
    transferRun,
    recentActivity: activity.recentActivity,
    transportLost: activity.transportLost,
    async list() {
      return (await load()).grants.filter(
        (g) => g.serviceId === options.serviceId()
      );
    },
    async runs() {
      return (await load()).runs
        .filter((r) => r.active)
        .map((r) => ({ runId: r.id, grantId: r.grantId }));
    },
    async stopRun(runId: string) {
      const run = (await load()).runs.find((r) => r.id === runId && r.active);
      if (!run)
        throw new ExternalControlError(
          "external.not_found",
          "Unknown remote run."
        );
      const result = asRecord(await callForOwner(run, true));
      if (!isActive(result.status))
        await update((v) => {
          const ended = v.runs.find((r) => r.id === runId);
          if (ended) ended.active = false;
        });
    },
    // A renewal extends the same grant for the same holder, so its approval
    // moves to the next version instead of asking the owner again.
    async renew(grantId: string, throughVersion: number) {
      const serviceId = options.serviceId();
      for (const q of questions.values())
        if (q.grantId === grantId && q.version <= throughVersion)
          q.controller.abort();
      await update((v) => {
        for (const g of v.grants)
          if (
            g.serviceId === serviceId &&
            g.grantId === grantId &&
            g.grantVersion <= throughVersion
          )
            g.grantVersion = throughVersion + 1;
      });
    },
    async revoke(grantId: string, throughVersion: number) {
      const serviceId = options.serviceId();
      for (const q of questions.values())
        if (q.grantId === grantId && q.version <= throughVersion)
          q.controller.abort();
      await update((v) => {
        v.grants = v.grants.filter(
          (g) =>
            g.serviceId !== serviceId ||
            g.grantId !== grantId ||
            g.grantVersion > throughVersion
        );
      });
    },
    async forget(grantId?: string) {
      for (const question of questions.values())
        if (!grantId || question.grantId === grantId)
          question.controller.abort();
      refusals.clear();
      await update((v) => {
        v.grants = v.grants.filter(
          (g) => grantId !== undefined && g.grantId !== grantId
        );
      });
    }
  };
}
