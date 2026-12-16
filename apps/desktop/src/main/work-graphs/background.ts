import {
  CommandEnvelopeSchema,
  createEnvelope,
  type CommandEnvelope,
  type CommandResult,
  type SystemEventEnvelope,
  type WorkGraphPatch
} from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import type { GraphExtraction } from "./auto-update";

interface Pending {
  patch?: WorkGraphPatch;
  error?: Error;
  resolve: (patch: WorkGraphPatch) => void;
  reject: (error: Error) => void;
}

/** Keep the extras run registered for usage and capacity, but never route it to a chat. */
export class BackgroundGraphRuns {
  private readonly jobs = new Map<string, Pending>();
  constructor(
    private readonly start: (
      command: CommandEnvelope
    ) => Promise<CommandResult | undefined>
  ) {}
  async extract({ document, evidence }: GraphExtraction) {
    const jobId = createId("graph_job");
    const command = CommandEnvelopeSchema.parse(
      createEnvelope(
        "extrasAgent.run",
        {
          sessionId: jobId,
          task: {
            agentId: "work-graph-auto-update",
            profileId: "default",
            input: {
              jobId,
              evidence,
              graph: document
            }
          }
        },
        { id: jobId, context: { sessionId: jobId, correlationId: jobId } }
      )
    );
    return new Promise<WorkGraphPatch>((resolve, reject) => {
      this.jobs.set(jobId, { resolve, reject });
      void this.start(command)
        .then((result) => {
          if (result?.status !== "accepted")
            throw new Error(result?.error.message ?? "Graph run rejected");
        })
        .catch((error) => {
          this.jobs.delete(jobId);
          reject(error);
        });
    });
  }
  receive(event: SystemEventEnvelope) {
    const id = event.context.correlationId;
    const job = this.jobs.get(id);
    if (!job || event.context.sessionId !== id) return false;
    if (
      event.type === "extras_agent.output_updated" &&
      event.payload.jobId === id &&
      event.payload.output.kind === "work-graph-update"
    )
      job.patch = event.payload.output.patch;
    if (event.type === "agent.error")
      job.error = new Error(event.payload.message);
    if (event.type === "agent.run_drained") {
      this.jobs.delete(id);
      if (job.patch && !job.error) job.resolve(job.patch);
      else job.reject(job.error ?? new Error("No graph patch returned"));
    }
    return true;
  }
  has(id: string) {
    return this.jobs.has(id);
  }
  reset() {
    for (const job of this.jobs.values())
      job.reject(new Error("Graph worker stopped"));
    this.jobs.clear();
  }
}
