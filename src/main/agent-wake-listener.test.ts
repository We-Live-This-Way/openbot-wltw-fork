import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentWakeDeps } from "./agent-wake";
import { AgentWakeListener, agentWakeEnvironment } from "./agent-wake-listener";

let folder: string;
let listener: AgentWakeListener | null = null;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "agent-wake-"));
});

afterEach(async () => {
  await listener?.stop();
  listener = null;
  await rm(folder, { recursive: true, force: true });
});

async function start(options: { wakeable?: Array<{ id: string; name: string }>; perHour?: number } = {}) {
  const sendMessage = vi.fn(async () => ({ deliveries: [{ id: "d-1", recipientAgentId: "agent-1" }] }));
  const wake: AgentWakeDeps = {
    sendMessage,
    delivery: () => ({ recipientAgentId: "agent-1", status: "completed", turnId: "t-1", error: null }),
    turnAnswer: () => "On it.",
    waitingOnPerson: () => false,
    callbackHosts: [],
    sleep: async () => {},
  };
  const keysFile = join(folder, "automation", "agent-wake-keys.json");
  listener = new AgentWakeListener({
    listen: { host: "127.0.0.1", port: 0 },
    keysFile,
    wakeableAgents: () => options.wakeable ?? [{ id: "agent-1", name: "Otto" }],
    runsPerHour: () => options.perHour ?? 10,
    wake,
  });
  await listener.start();
  const keys = readKeys(JSON.parse(await readFile(keysFile, "utf8")));
  const base = `http://127.0.0.1:${listener.port}`;
  return { sendMessage, keys, keysFile, base };
}

function readKeys(value: unknown): Record<string, string> {
  if (!isDynamicRecord(value)) throw new Error("keys file is not an object");
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

const json = { "content-type": "application/json" };
const mention = JSON.stringify({ from: "Sam", room: "general", text: "@Otto hi", messageId: "7", wait: 5 });

describe("agentWakeEnvironment", () => {
  it("is off unless OPENBOT_AGENT_WAKE_LISTEN is set", () => {
    expect(agentWakeEnvironment({}).listen).toBeNull();
    expect(agentWakeEnvironment({ OPENBOT_AGENT_WAKE_LISTEN: "8790" }).listen).toEqual({
      host: "127.0.0.1",
      port: 8790,
    });
    expect(agentWakeEnvironment({ OPENBOT_AGENT_WAKE_LISTEN: "0.0.0.0:8790" }).listen).toEqual({
      host: "0.0.0.0",
      port: 8790,
    });
    expect(agentWakeEnvironment({ OPENBOT_AGENT_WAKE_LISTEN: "nope" }).listen).toBeNull();
    expect(
      agentWakeEnvironment({ OPENBOT_AGENT_WAKE_CALLBACK_HOSTS: " Hub.LAN , 127.0.0.1:8787" }).callbackHosts,
    ).toEqual(["hub.lan", "127.0.0.1:8787"]);
  });
});

describe("AgentWakeListener", () => {
  it("gives each wakeable agent a private key and keeps it across restarts", async () => {
    const { keys, keysFile } = await start();
    expect(keys["agent-1"]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    if (process.platform !== "win32") expect((await stat(keysFile)).mode & 0o777).toBe(0o600);
    await listener?.stop();
    const again = await start();
    expect(again.keys["agent-1"]).toBe(keys["agent-1"]);
  });

  it("wakes the agent with the mention and returns its answer", async () => {
    const { sendMessage, keys, base } = await start();
    const response = await fetch(`${base}/v1/agents/agent-1/wake`, {
      method: "POST",
      headers: { ...json, authorization: `Bearer ${keys["agent-1"]}` },
      body: mention,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "done", deliveryId: "d-1", thread: "d-1", reply: "On it." });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const status = await fetch(`${base}/v1/agents/agent-1/wake?thread=d-1`, {
      headers: { authorization: `Bearer ${keys["agent-1"]}` },
    });
    expect(await status.json()).toMatchObject({ status: "done", reply: "On it." });
  });

  it("gives the same 401 for a wrong key and for an agent that is not wakeable", async () => {
    const { keys, base, sendMessage } = await start();
    const wrong = await fetch(`${base}/v1/agents/agent-1/wake`, {
      method: "POST",
      headers: { ...json, authorization: "Bearer nope" },
      body: mention,
    });
    const other = await fetch(`${base}/v1/agents/agent-2/wake`, {
      method: "POST",
      headers: { ...json, authorization: `Bearer ${keys["agent-1"]}` },
      body: mention,
    });
    expect(wrong.status).toBe(401);
    expect(other.status).toBe(401);
    expect(await other.json()).toEqual(await wrong.json());
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("refuses browsers, wrong content types, oversized and malformed bodies", async () => {
    const { keys, base, sendMessage } = await start();
    const auth = { authorization: `Bearer ${keys["agent-1"]}` };
    const url = `${base}/v1/agents/agent-1/wake`;
    expect(
      (
        await fetch(url, {
          method: "POST",
          headers: { ...json, ...auth, origin: "https://evil.example" },
          body: mention,
        })
      ).status,
    ).toBe(403);
    expect(
      (await fetch(url, { method: "POST", headers: { ...auth, "content-type": "text/plain" }, body: mention })).status,
    ).toBe(415);
    expect(
      (
        await fetch(url, {
          method: "POST",
          headers: { ...json, ...auth },
          body: JSON.stringify({ text: "x".repeat(60_000), messageId: "1" }),
        })
      ).status,
    ).toBe(413);
    expect((await fetch(url, { method: "POST", headers: { ...json, ...auth }, body: "{" })).status).toBe(400);
    expect(
      (await fetch(url, { method: "POST", headers: { ...json, ...auth }, body: JSON.stringify({ messageId: "1" }) }))
        .status,
    ).toBe(400);
    expect(
      (
        await fetch(url, {
          method: "POST",
          headers: { ...json, ...auth },
          body: JSON.stringify({ text: "x", messageId: "1", callbackUrl: "http://10.1.1.1/cb" }),
        })
      ).status,
    ).toBe(400);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("rate limits per agent", async () => {
    const { keys, base } = await start({ perHour: 1 });
    const send = () =>
      fetch(`${base}/v1/agents/agent-1/wake`, {
        method: "POST",
        headers: { ...json, authorization: `Bearer ${keys["agent-1"]}` },
        body: mention,
      });
    expect((await send()).status).toBe(200);
    const limited = await send();
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
  });
});
