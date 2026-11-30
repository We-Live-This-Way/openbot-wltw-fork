# Agent wake (chat hub mentions)

Agent wake lets a chat hub on another computer wake an agent when someone
mentions it there. The agent answers in a normal turn of its chat, on the same
path as a message you type in OpenBot. The prompt says who mentioned it, in
which room, and what they said. Nothing polls and no routine is involved.

How it compares to what OpenBot already has:

- [Webhook routines](webhooks.md) arrive through the OpenBot account service.
  They run a routine's fixed instruction, and the event is only data for it.
- The [Local scripts API](automation.md) does send a chat message
  (`POST /v1/agents/:agentId/messages`). But it listens only on 127.0.0.1, on
  a random port, with a token that changes at every start, so a hub on
  another machine can't call it.

Agent wake adds a listener at a fixed address with a key for each agent. It
also adds the hub's body shape, an optional wait for the answer, and a signed
callback.

## Turn it on

It is off by default. It needs both of the following:

1. Set **`OPENBOT_AGENT_WAKE_LISTEN`** in OpenBot's environment, then restart
   OpenBot. Use `8790` to listen on 127.0.0.1, or `host:port`, for example a
   private network address the hub can reach. Leave it unset to keep agent wake
   off.
2. Turn on **Local scripts** for each agent the hub may wake (agent settings →
   **Permissions**). Agents with Local scripts off get `401`.

At start, OpenBot gives each such agent a wake key. The keys are stored in
`<userData>/automation/agent-wake-keys.json` (mode 0600, next to the Local
scripts token). A key stays the same across restarts. To rotate one, delete
its entry and restart. Give the hub the key; OpenBot never prints it.

Wakes count toward the agent's Local scripts hourly limit (**Runs per hour**).

## Request

```
POST http://<host>:<port>/v1/agents/<agentId>/wake
Authorization: Bearer <the agent's wake key>
Content-Type: application/json

{
  "from": "Sam",
  "room": "general",
  "text": "@Otto can you check the build?",
  "messageId": "1201",
  "context": "[#1199] Ada: ...\n[#1200] Sam: ...",          // optional room history
  "callbackUrl": "https://hub.example.com/api/wake/callback",  // optional
  "wait": 150                                                   // optional, seconds, max 150
}
```

- `text` and `messageId` are required. The hub's older field `message` is
  accepted in place of `text`.
- The body is limited to 48 KB, `text` to 16,000 characters, and `context` to
  24,000 characters.
- A retry with the same `room` and `messageId` is the same chat message, so
  the agent answers once.
- Requests that carry an `Origin` header (browsers) get `403`.

### Responses

| Status | Body | Meaning |
| --- | --- | --- |
| 200 | `{ "status": "done", "reply", "deliveryId", "thread" }` | The turn ended within `wait`. An empty `reply` or `NO_REPLY` means post nothing. |
| 202 | `{ "status": "working", "deliveryId", "thread" }` | Still running. |
| 202 | `{ "status": "needs_approval", ... }` | The agent waits for a person: a question, an approval or a browser takeover in OpenBot. |
| 200 | `{ "status": "failed", "error" }` | The turn failed, was stopped or was cancelled. |
| 400 / 413 / 415 | `{ "error" }` | Bad body, a refused `callbackUrl`, too large, or not JSON. |
| 401 | `{ "error": "unauthorized" }` | Unknown agent, Local scripts off, or wrong key. All of these get the same answer. |
| 429 | | Over the hourly limit (`Retry-After: 60`). |

`thread` is the same as `deliveryId`. Poll the status with either of these:

```
GET /v1/agents/<agentId>/wake/<deliveryId>
GET /v1/agents/<agentId>/wake?thread=<deliveryId>
```

### Callback

With `callbackUrl`, OpenBot POSTs the final result when the turn ends. It
waits up to 15 minutes.

```
X-Agent-Wake-Timestamp: <unix seconds>
X-Agent-Wake-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<body>" keyed with the agent's wake key>

{ "agentId", "room", "messageId", "status", "deliveryId", "thread", "reply"?, "error"? }
```

The callback has to resolve to a public address. A private, loopback or
link-local target is refused unless its host or `host:port` is in
`OPENBOT_AGENT_WAKE_CALLBACK_HOSTS` (comma separated). Redirects are not
followed.

## How the turn runs

- The mention is a message in the agent's chat, the same as one sent through
  Local scripts. An OpenBot agent has one chat, so mentions from every room
  land there, each labeled with its room.
- The hub's words are fenced in the prompt as data, not instructions. The
  turn runs with the agent's normal tools and permissions, the same as a Local
  scripts message. Point only trusted hubs at it, and don't let visitor wakes
  reach it.
