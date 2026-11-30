import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger, registerSecretValue } from "@openbot/logging";
import {
  AGENT_WAKE_LIMITS,
  type AgentWakeDeps,
  AgentWakeInputError,
  AgentWakeRateLimiter,
  type AgentWakeResult,
  agentWakeResult,
  bearerMatches,
  checkCallbackUrl,
  newAgentWakeKey,
  parseAgentWakePayload,
  startAgentWake,
} from "./agent-wake";
import { readBodyWithin } from "./http-body";

const logger = createOpenBotLogger("agent-wake");
const WAKE_PATH = /^\/v1\/agents\/([^/]+)\/wake(?:\/([^/]+))?$/;

export interface AgentWakeListenAddress {
  host: string;
  port: number;
}

/**
 * `OPENBOT_AGENT_WAKE_LISTEN`: `port` (loopback) or `host:port`. Unset means off, the default.
 * `OPENBOT_AGENT_WAKE_CALLBACK_HOSTS`: comma-separated `host` or `host:port` allowed as private
 * or loopback callback targets.
 */
export function agentWakeEnvironment(environment: NodeJS.ProcessEnv): {
  listen: AgentWakeListenAddress | null;
  callbackHosts: string[];
} {
  const callbackHosts = (environment.OPENBOT_AGENT_WAKE_CALLBACK_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  const raw = environment.OPENBOT_AGENT_WAKE_LISTEN?.trim() ?? "";
  if (!raw) return { listen: null, callbackHosts };
  const match = /^(?:(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+):)?([0-9]{2,5})$/u.exec(raw);
  const port = Number(match?.[2]);
  if (!match || !Number.isInteger(port) || port < 1 || port > 65_535) {
    logger.warn("OPENBOT_AGENT_WAKE_LISTEN is not port or host:port; agent wake stays off.");
    return { listen: null, callbackHosts };
  }
  const host = (match[1] ?? "127.0.0.1").replace(/^\[|\]$/g, "");
  return { listen: { host, port }, callbackHosts };
}

export interface AgentWakeListenerOptions {
  listen: AgentWakeListenAddress;
  /** `{ agentId: key }`, 0600, next to the automation token. */
  keysFile: string;
  /** Agents with "Allow automation" on; only they take wakes. */
  wakeableAgents: () => ReadonlyArray<{ id: string; name: string }>;
  runsPerHour: () => number;
  wake: AgentWakeDeps;
  now?: () => number;
}

export class AgentWakeListener {
  readonly #options: AgentWakeListenerOptions;
  readonly #limiter: AgentWakeRateLimiter;
  #keys: Record<string, string> = {};
  #server: Server | null = null;

  constructor(options: AgentWakeListenerOptions) {
    this.#options = options;
    this.#limiter = new AgentWakeRateLimiter(options.runsPerHour, options.now);
  }

  get port(): number {
    const address = this.#server?.address();
    return address && typeof address === "object" ? address.port : 0;
  }

  async start(): Promise<void> {
    await this.syncKeys();
    const server = createServer((request, response) => void this.#handle(request, response));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.#options.listen.port, this.#options.listen.host, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    this.#server = server;
    logger.info(`Agent wake listens on ${this.#options.listen.host}:${this.port}.`);
  }

  async stop(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** Gives every wakeable agent a key (kept across restarts); never prints one. */
  async syncKeys(): Promise<void> {
    let stored: unknown = {};
    try {
      stored = JSON.parse(await readFile(this.#options.keysFile, "utf8"));
    } catch {
      stored = {};
    }
    const keys: Record<string, string> = {};
    if (isDynamicRecord(stored)) {
      for (const [agentId, key] of Object.entries(stored)) if (typeof key === "string" && key) keys[agentId] = key;
    }
    let changed = false;
    for (const agent of this.#options.wakeableAgents()) {
      if (!keys[agent.id]) {
        keys[agent.id] = newAgentWakeKey();
        changed = true;
      }
    }
    for (const key of Object.values(keys)) registerSecretValue(key);
    this.#keys = keys;
    if (changed) await writeKeys(this.#options.keysFile, keys);
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      // A browser page may not drive this: it is for servers like a chat hub.
      if (request.headers.origin !== undefined) return send(response, 403, { error: "forbidden" });
      const path = new URL(request.url ?? "/", "http://agent-wake").pathname;
      const match = WAKE_PATH.exec(path);
      if (!match?.[1]) return send(response, 404, { error: "not found" });
      const agentId = decode(match[1]);
      const agent = agentId === null ? undefined : this.#options.wakeableAgents().find((item) => item.id === agentId);
      const key = agent ? this.#keys[agent.id] : undefined;
      // One answer for unknown agent, automation off, no key and wrong key.
      if (!agent || !key || !bearerMatches(request.headers.authorization, key)) {
        return send(response, 401, { error: "unauthorized" });
      }
      if (request.method === "GET") {
        const url = new URL(request.url ?? "/", "http://agent-wake");
        const deliveryId = match[2] ? decode(match[2]) : url.searchParams.get("thread");
        if (!deliveryId) return send(response, 400, { error: "thread is required." });
        const result = agentWakeResult(this.#options.wake, agent.id, deliveryId);
        return result ? reply(response, result) : send(response, 404, { error: "not found" });
      }
      if (request.method !== "POST" || match[2]) return send(response, 405, { error: "method not allowed" });
      if (request.headers["content-type"]?.split(";", 1)[0]?.trim() !== "application/json") {
        return send(response, 415, { error: "Content-Type must be application/json." });
      }
      const body = await readBodyWithin(request, AGENT_WAKE_LIMITS.bodyBytes);
      if (body === null) return send(response, 413, { error: "The request body is too large." });
      let value: unknown;
      try {
        value = JSON.parse(body.toString("utf8") || "{}");
      } catch {
        return send(response, 400, { error: "The request body is not JSON." });
      }
      if (!isDynamicRecord(value)) return send(response, 400, { error: "The request body must be an object." });
      const payload = parseAgentWakePayload(value);
      if (payload.callbackUrl) checkCallbackUrl(payload.callbackUrl, this.#options.wake.callbackHosts);
      if (!this.#limiter.take(agent.id)) {
        response.setHeader("retry-after", "60");
        return send(response, 429, { error: "Too many wakes for this agent; try again later." });
      }
      const result = await startAgentWake(this.#options.wake, agent, payload, key, (error) =>
        logger.warn("An agent wake callback failed.", error),
      );
      logger.info(`A chat hub woke agent ${agent.id}.`);
      return reply(response, result);
    } catch (error) {
      if (error instanceof AgentWakeInputError) return send(response, 400, { error: error.message });
      logger.warn("An agent wake request failed.", error);
      if (!response.headersSent) send(response, 500, { error: "internal error" });
    }
  }
}

async function writeKeys(path: string, keys: Record<string, string>): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 });
  if (process.platform !== "win32") await chmod(temporary, 0o600);
  await rename(temporary, path);
}

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function reply(response: ServerResponse, result: AgentWakeResult): void {
  send(response, result.status === "working" || result.status === "needs_approval" ? 202 : 200, result);
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}
