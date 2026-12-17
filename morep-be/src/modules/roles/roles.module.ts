import { Global, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Role } from "./entities/role.entity";
import { RolePermission } from "./entities/role-permission.entity";
import { UserRole } from "./entities/user-role.entity";
import { CompanyTreeService } from "./company-tree.service";
import { PermissionsService } from "./permissions.service";
import { RolesController } from "./roles.controller";
import { RolesService } from "./roles.service";
import { UserPermissionsController } from "./user-permissions.controller";
import { UserPermissionsService } from "./user-permissions.service";

// Global, so PermissionsGuard works in every module without importing this one.
@Global()
@Module({
	imports: [TypeOrmModule.forFeature([Role, RolePermission, UserRole])],
	controllers: [RolesController, UserPermissionsController],
	providers: [RolesService, PermissionsService, UserPermissionsService, CompanyTreeService],
	exports: [RolesService, PermissionsService, UserPermissionsService, CompanyTreeService],
})
export class RolesModule {}
