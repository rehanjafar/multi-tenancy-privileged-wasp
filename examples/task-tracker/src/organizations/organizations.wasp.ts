import {
  saveWorkspaceFile,
  downloadWorkspaceFile,
  deleteWorkspaceFile,
} from "./files" with { type: "ref" };
import { InvitationPage } from "./InvitationPage" with { type: "ref" };
import { action, page, query, route, type Spec } from "@wasp.sh/spec";
import { Workspaces } from "./Workspaces" with { type: "ref" };
import {
  listWorkspaces,
  workspaceDetails,
  changeWorkspace,
} from "./operations" with { type: "ref" };
const entities = [
  "Organization",
  "OrganizationMembership",
  "OrgProject",
  "OrgInvitation",
  "OrgEvent",
  "WorkspaceFile",
];
export const organizationSpec: Spec = [
  route("WorkspaceInviteRoute", "/workspace-invite", page(InvitationPage)),
  route(
    "WorkspacesRoute",
    "/workspaces",
    page(Workspaces, { authRequired: true }),
  ),
  query(listWorkspaces, { entities }),
  query(workspaceDetails, { entities }),
  action(saveWorkspaceFile, { entities }),
  action(deleteWorkspaceFile, { entities }),
  action(downloadWorkspaceFile, { entities: [] }),
  action(changeWorkspace, { entities }),
];
