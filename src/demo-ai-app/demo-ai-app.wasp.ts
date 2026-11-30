import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import {
  processScheduleQueue,
  queueSchedule,
  latestScheduleRequest,
} from "./jobs" with { type: "ref" };
import { DemoAppPage } from "./DemoAppPage" with { type: "ref" };
import {
  createTask,
  deleteTask,
  generateGptResponse,
  getWorkspaceTasks,
  getGptResponses,
  updateTask,
} from "./operations" with { type: "ref" };

export const demoAiAppSpec: Spec = [
  route("DemoAppRoute", "/demo-app", page(DemoAppPage, { authRequired: true })),

  job(processScheduleQueue, {
    executor: "PgBoss",
    schedule: { cron: "* * * * *" },
    entities: ["ScheduleRequest"],
  }),
  action(queueSchedule, { entities: ["ScheduleRequest", "User"] }),
  query(latestScheduleRequest, {
    entities: ["ScheduleRequest", "Organization", "OrganizationMembership"],
  }),
  query(getGptResponses, {
    entities: ["Organization", "OrganizationMembership", "GptResponse"],
  }),
  action(generateGptResponse, { entities: ["User", "Task", "GptResponse"] }),

  query(getWorkspaceTasks, {
    entities: ["Organization", "OrganizationMembership", "Task"],
  }),
  action(createTask, { entities: ["Task"] }),
  action(updateTask, { entities: ["Task"] }),
  action(deleteTask, { entities: ["Task"] }),
];
