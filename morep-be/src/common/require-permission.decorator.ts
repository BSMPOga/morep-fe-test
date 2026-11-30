import { SetMetadata } from "@nestjs/common";
import type { Action, Resource } from "../shared";

export const PERMISSION_KEY = "requiredPermission";

// Declares what a route needs. Checked by PermissionsGuard, after AuthGuard has set the company and user.
export const RequirePermission = (resource: Resource, action: Action) =>
	SetMetadata(PERMISSION_KEY, { resource, action });
