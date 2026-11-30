import { action, page, query, route, type Spec } from "@wasp.sh/spec";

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
