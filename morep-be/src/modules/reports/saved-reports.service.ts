import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import {
	BUILT_IN_REPORTS,
	type Resource,
	type SavedReportInput,
	type SavedReport as Dto,
} from "../../shared";
import { Role } from "../roles/entities/role.entity";
import { UserRole } from "../roles/entities/user-role.entity";
import { PermissionsService } from "../roles/permissions.service";
import { SavedReport } from "./entities/saved-report.entity";
import { ReportBuilderService } from "./report-builder.service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Saved reports (docs/modules/report-builder.md). A user opens one if they may read its source and, when it lists
// roles, have one of them; the creator and `core` writers see and change every one.
@Injectable()
export class SavedReportsService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly permissions: PermissionsService,
		private readonly builder: ReportBuilderService,
	) {}

	async list(companyId: string, userId: string): Promise<Dto[]> {
		const rows = await this.dataSource.manager.find(SavedReport, {
			where: { companyId },
			order: { name: "ASC" },
		});
		const viewer = await this.viewer(companyId, userId);
		const out: Dto[] = [];
		for (const row of rows) if (await this.opens(viewer, row)) out.push(this.dto(row, viewer));
		return out;
	}

	async find(companyId: string, userId: string, id: string): Promise<Dto> {
		const viewer = await this.viewer(companyId, userId);
		const row = await this.load(companyId, id);
		if (!(await this.opens(viewer, row))) throw new NotFoundException("Report not found");
		return this.dto(row, viewer);
	}

	async create(companyId: string, userId: string, input: SavedReportInput): Promise<Dto> {
		await this.validate(companyId, userId, input, null);
		const row = await this.dataSource.manager.save(
			SavedReport,
			this.dataSource.manager.create(SavedReport, { ...this.columns(input), companyId, createdById: userId }),
		);
		return this.dto(row, await this.viewer(companyId, userId));
	}

	async update(companyId: string, userId: string, id: string, input: SavedReportInput): Promise<Dto> {
		const row = await this.editable(companyId, userId, id);
		await this.validate(companyId, userId, input, row.id);
		Object.assign(row, this.columns(input));
		await this.dataSource.manager.save(SavedReport, row);
		return this.dto(row, await this.viewer(companyId, userId));
	}

	async remove(companyId: string, userId: string, id: string): Promise<void> {
		const row = await this.editable(companyId, userId, id);
		await this.dataSource.manager.delete(SavedReport, { id: row.id });
	}

	private columns(input: SavedReportInput) {
		return {
			name: input.reportName,
			reportType: input.reportType,
			referenceDoctype: input.reportType === "Report Builder" ? input.referenceDoctype : null,
			referenceReport: input.reportType === "Custom Report" ? input.referenceReport : null,
			settings: input.settings,
			roleIds: [...new Set(input.roleIds)],
		};
	}

	private async validate(companyId: string, userId: string, input: SavedReportInput, id: string | null) {
		const m = this.dataSource.manager;
		const resource = await this.resourceOf(companyId, input.reportType, input);
		await this.permissions.assert(companyId, userId, resource, "read");
		if (input.reportType === "Report Builder") {
			await this.builder.check(companyId, input.referenceDoctype, input.settings);
		}
		const same = await m.findOneBy(SavedReport, { companyId, name: input.reportName });
		if (same && same.id !== id) throw new BusinessRuleException(`Report ${input.reportName} already exists`);
		const roles = [...new Set(input.roleIds)];
		if (roles.length && (await m.countBy(Role, { companyId, id: In(roles) })) !== roles.length) {
			throw new BusinessRuleException("Role does not exist");
		}
	}

	private async resourceOf(
		companyId: string,
		type: string,
		ref: { referenceDoctype?: string | null; referenceReport?: string | null },
	): Promise<Resource> {
		if (type === "Custom Report") {
			const report = BUILT_IN_REPORTS[ref.referenceReport ?? ""];
			if (!report) throw new BusinessRuleException(`${ref.referenceReport} is not a built-in report`);
			return report.resource;
		}
		try {
			return await this.builder.resourceOf(companyId, ref.referenceDoctype ?? "");
		} catch (error) {
			if (error instanceof NotFoundException) throw new BusinessRuleException(error.message);
			throw error;
		}
	}

	private async viewer(companyId: string, userId: string) {
		const roles = await this.dataSource.manager.findBy(UserRole, { companyId, userId });
		return {
			companyId,
			userId,
			roleIds: new Set(roles.map((role) => role.roleId)),
			admin: await this.permissions.can(companyId, userId, "core", "write"),
		};
	}

	private async opens(viewer: Awaited<ReturnType<SavedReportsService["viewer"]>>, row: SavedReport) {
		if (viewer.admin || row.createdById === viewer.userId) return true;
		if (row.roleIds.length && !row.roleIds.some((id) => viewer.roleIds.has(id))) return false;
		try {
			const resource = await this.resourceOf(viewer.companyId, row.reportType, row);
			return await this.permissions.can(viewer.companyId, viewer.userId, resource, "read");
		} catch {
			// Its doctype is gone (a deleted custom DocType).
			return false;
		}
	}

	private async editable(companyId: string, userId: string, id: string) {
		const viewer = await this.viewer(companyId, userId);
		const row = await this.load(companyId, id);
		if (!(await this.opens(viewer, row))) throw new NotFoundException("Report not found");
		if (!viewer.admin && row.createdById !== userId) {
			throw new ForbiddenException("Only the report's creator or a System Manager can change it");
		}
		return row;
	}

	private async load(companyId: string, id: string) {
		const row = UUID.test(id)
			? await this.dataSource.manager.findOneBy(SavedReport, { companyId, id })
			: null;
		if (!row) throw new NotFoundException("Report not found");
		return row;
	}

	private dto(row: SavedReport, viewer: { userId: string; admin: boolean }): Dto {
		return {
			id: row.id,
			name: row.name,
			reportType: row.reportType,
			referenceDoctype: row.referenceDoctype,
			referenceReport: row.referenceReport,
			settings: row.settings,
			roleIds: row.roleIds,
			createdById: row.createdById,
			canEdit: viewer.admin || row.createdById === viewer.userId,
			updatedAt: row.updatedAt.toISOString(),
		};
	}
}
