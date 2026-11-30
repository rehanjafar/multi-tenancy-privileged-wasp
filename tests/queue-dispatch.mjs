// Run against a dedicated local Wasp backend configured with the stub URL below.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { PrismaClient } from "@prisma/client";
const dbUrl = new URL(process.env.DATABASE_URL);
const api = new URL(process.env.TEST_SERVER_URL);
if (
  !dbUrl.pathname.endsWith("_test") ||
  !["localhost", "127.0.0.1"].includes(api.hostname) ||
  !["localhost", "127.0.0.1"].includes(dbUrl.hostname)
)
  throw Error("Use a dedicated local test server and test database");
const db = new PrismaClient();
const task = "Schedule " + randomUUID();
const answer = { tasks: [], taskItems: [] };
let calls = 0;
const stub = createServer(async (req, res) => {
  let raw = "";
  for await (const part of req) raw += part;
  if (req.url !== "/v1/chat/completions" || !raw.includes(task)) {
    res.writeHead(400).end();
    return;
  }
  calls++;
  res
    .writeHead(200, { "Content-Type": "application/json" })
    .end(
      JSON.stringify({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  type: "function",
                  function: {
                    name: "parseTodaysSchedule",
                    arguments: JSON.stringify(answer),
                  },
                },
              ],
            },
          },
        ],
      }),
    );
});
try {
  await new Promise((ok, fail) =>
    stub.once("error", fail).listen(36896, "127.0.0.1", ok),
  );
  const session = randomUUID();
  const user = await db.user.create({
    data: {
      auth: {
        create: {
          sessions: {
            create: { id: session, expiresAt: new Date(Date.now() + 3600000) },
          },
        },
      },
    },
  });
  const { id: orgId } = await db.organization.create({
    data: {
      slug: randomUUID(),
      name: "Dispatch smoke",
      members: { create: { userId: user.id, role: "MEMBER" } },
    },
  });
  const call = async (name, data, expected = 200, token = session) => {
    const res = await fetch(new URL("/operations/" + name, api), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify({ json: data }),
    });
    assert.equal(res.status, expected, name);
    return (await res.json()).json;
  };
  await call("create-task", { orgId, description: task });
  const requestId = randomUUID();
  await call("queue-schedule", { orgId, hours: 3, requestId }, 401, "invalid");
  await call("queue-schedule", { orgId, hours: 3, requestId });
  await call("queue-schedule", { orgId, hours: 3, requestId });
  for (let i = 0; i < 100; i++) {
    const status = await call("latest-schedule-request", { orgId });
    if (status.state === "COMPLETED") break;
    assert.ok(["QUEUED", "RUNNING"].includes(status.state), status.state);
    await delay(1500);
  }
  const history = await call("get-gpt-responses", { orgId });
  assert.equal(history.length, 1);
  assert.deepEqual(JSON.parse(history[0].content), answer);
  assert.equal(calls, 1);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: user.id } })).credits,
    user.credits - 1,
  );
  console.log(
    "Passed authenticated HTTP submission, scheduled pg-boss dispatch, publication and billing",
  );
} finally {
  stub.close();
  await db.$disconnect();
}
