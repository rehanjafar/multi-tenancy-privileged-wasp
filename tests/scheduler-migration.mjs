import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const url = new URL(process.env.DATABASE_URL);
if (!url.pathname.endsWith("_test"))
  throw Error("Use a disposable _test database");
const namespace = "scheduler_" + randomUUID().replaceAll("-", "");
url.searchParams.set("schema", namespace);
const db = new PrismaClient({ datasourceUrl: url.href });
const temp = mkdtempSync(join(tmpdir(), "scheduler-"));
const schema = join(temp, "schema.prisma");
const migration = "20261130040000_team_scheduler";
function cli(args, input) {
  execFileSync(
    resolve("node_modules/.bin/prisma"),
    [...args, "--schema", schema],
    {
      env: { ...process.env, DATABASE_URL: url.href },
      input,
      stdio: "pipe",
    },
  );
}
try {
  mkdirSync(join(temp, "migrations"));
  cpSync(".wasp/out/db/schema.prisma", schema);
  for (const name of [
    "migration_lock.toml",
    "20261130010000_initial",
    "20261130020000_workspace_metadata",
    "20261130030000_workspace_files",
  ]) {
    cpSync(join("migrations", name), join(temp, "migrations", name), {
      recursive: true,
    });
  }
  cli(["migrate", "deploy"]);
  const users = await Promise.all(
    [1, 2, 3].map(() => db.user.create({ data: {} })),
  );
  const existing = await db.organization.create({
    data: {
      name: "Shared",
      slug: "shared",
      members: {
        create: users
          .slice(0, 2)
          .map((u, i) => ({ userId: u.id, role: i ? "MEMBER" : "OWNER" })),
      },
    },
  });
  for (const user of users.slice(0, 2)) {
    await db.$executeRaw`INSERT INTO "Task"(id,"userId",description,time,"isDone") VALUES (${randomUUID()},${
      user.id
    },'Legacy task','2.5',true)`;
    await db.$executeRaw`INSERT INTO "GptResponse"(id,"userId","updatedAt",content) VALUES (${randomUUID()},${
      user.id
    },NOW(),'{"tasks":[],"taskItems":[]}')`;
  }
  const snapshot = async () => ({
    tasks:
      await db.$queryRaw`SELECT to_jsonb(t) - 'orgId' AS row FROM "Task" t ORDER BY id`,
    plans:
      await db.$queryRaw`SELECT to_jsonb(p) - 'orgId' AS row FROM "GptResponse" p ORDER BY id`,
  });
  const before = await snapshot();
  const sql = readFileSync(
    join("migrations", migration, "migration.sql"),
    "utf8",
  );
  assert.throws(() =>
    cli(
      ["db", "execute", "--stdin"],
      sql.replace(/COMMIT;\s*$/, "SELECT 1/0; COMMIT;"),
    ),
  );
  assert.equal(await db.organization.count(), 1);
  cpSync(join("migrations", migration), join(temp, "migrations", migration), {
    recursive: true,
  });
  cli(["migrate", "deploy"]);
  cli(["migrate", "deploy"]);
  assert.deepEqual(await snapshot(), before);
  assert.equal(await db.organization.count(), 4);
  assert.equal(
    await db.organizationMembership.count({ where: { orgId: existing.id } }),
    2,
  );
  for (const [index, user] of users.entries()) {
    const { orgId } = await db.organizationMembership.findFirstOrThrow({
      where: { userId: user.id, orgId: { not: existing.id }, role: "OWNER" },
    });
    assert.equal(
      await db.organizationMembership.count({ where: { orgId } }),
      1,
    );
    for (const table of [db.task, db.gptResponse])
      assert.equal(
        await table.count({ where: { orgId, userId: user.id } }),
        index === 2 ? 0 : 1,
      );
  }
  console.log(
    "Passed populated scheduler migration, rollback and repeat deployment",
  );
} finally {
  await db.$executeRawUnsafe(
    'DROP SCHEMA IF EXISTS "' + namespace + '" CASCADE',
  );
  await db.$disconnect();
  rmSync(temp, { recursive: true, force: true });
}
