import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
} from "typeorm";
import { Document } from "../../platform/entities/document.entity";
import { Role } from "../../roles/entities/role.entity";
import { User } from "../../users/entities/user.entity";
import { Child, Master } from "../../setup/entities/masters.entity";

const restrict = { onDelete: "RESTRICT" } as const;

// A state a document can be in (Draft, Pending Approval, Approved). Shared by every workflow of the company.
@Entity("workflow_states")
@Index("IDX_workflow_states_company_name", ["companyId", "name"], { unique: true })
export class WorkflowState extends Master {
	// Blank, Primary, Info, Success, Warning, Danger or Inverse: the colour the state is shown in.
	@Column({ type: "varchar", nullable: true })
	style!: string | null;
}

// An action that moves a document between states (Approve, Reject). Frappe's Workflow Action Master.
@Entity("workflow_action_masters")
@Index("IDX_workflow_action_masters_company_name", ["companyId", "name"], { unique: true })
export class WorkflowActionMaster extends Master {}

@Entity("workflows")
@Index("IDX_workflows_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_workflows_company_document_type", ["companyId", "documentType"])
export class Workflow extends Master {
	// The doctype it governs, such as "Purchase Order". At most one active workflow per doctype.
	@Column()
	documentType!: string;

	@Column({ default: false })
	isActive!: boolean;

	@Column({ default: false })
	sendEmailAlert!: boolean;
}

// A state of one workflow: the docstatus a document has in it and who may edit it there. The first row is where new
// documents start.
@Entity("workflow_document_states")
@Index("IDX_workflow_document_states_company_parent", ["companyId", "parentId"])
export class WorkflowDocumentState extends Child {
	@ManyToOne(() => Workflow, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Workflow;

	@Column({ type: "uuid" })
	stateId!: string;

	@ManyToOne(() => WorkflowState, restrict)
	@JoinColumn({ name: "stateId" })
	state?: WorkflowState;

	@Column({ type: "smallint", default: 0 })
	docStatus!: number;

	@Column({ type: "uuid" })
	allowEditRoleId!: string;

	@ManyToOne(() => Role, restrict)
	@JoinColumn({ name: "allowEditRoleId" })
	allowEditRole?: Role;

	@Column({ default: true })
	sendEmail!: boolean;

	@Column({ type: "text", nullable: true })
	message!: string | null;
}

// A move from one state to another by an action, for a role, when its condition holds.
@Entity("workflow_transitions")
@Index("IDX_workflow_transitions_company_parent", ["companyId", "parentId"])
export class WorkflowTransition extends Child {
	@ManyToOne(() => Workflow, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Workflow;

	@Column({ type: "uuid" })
	stateId!: string;

	@ManyToOne(() => WorkflowState, restrict)
	@JoinColumn({ name: "stateId" })
	state?: WorkflowState;

	@Column({ type: "uuid" })
	actionId!: string;

	@ManyToOne(() => WorkflowActionMaster, restrict)
	@JoinColumn({ name: "actionId" })
	action?: WorkflowActionMaster;

	@Column({ type: "uuid" })
	nextStateId!: string;

	@ManyToOne(() => WorkflowState, restrict)
	@JoinColumn({ name: "nextStateId" })
	nextState?: WorkflowState;

	@Column({ type: "uuid" })
	allowedRoleId!: string;

	@ManyToOne(() => Role, restrict)
	@JoinColumn({ name: "allowedRoleId" })
	allowedRole?: Role;

	@Column({ default: true })
	allowSelfApproval!: boolean;

	// One condition on the document's body: field, operator and value, or all three blank.
	@Column({ type: "varchar", nullable: true })
	conditionField!: string | null;

	@Column({ type: "varchar", nullable: true })
	conditionOperator!: string | null;

	@Column({ type: "varchar", nullable: true })
	conditionValue!: string | null;
}

// Who may act next on a document: one row per document, state and role. Completed when the document leaves the state.
// Frappe's Workflow Action; the inbox reads the open rows.
@Entity("workflow_actions")
@Index("IDX_workflow_actions_company_role_status", ["companyId", "roleId", "status"])
@Index("IDX_workflow_actions_company_document", ["companyId", "documentId"])
export class WorkflowAction {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column({ type: "uuid" })
	documentId!: string;

	@ManyToOne(() => Document, { onDelete: "CASCADE" })
	@JoinColumn({ name: "documentId" })
	document?: Document;

	@Column()
	doctype!: string;

	@Column({ type: "uuid" })
	stateId!: string;

	@ManyToOne(() => WorkflowState, restrict)
	@JoinColumn({ name: "stateId" })
	state?: WorkflowState;

	@Column({ type: "uuid" })
	roleId!: string;

	@ManyToOne(() => Role, { onDelete: "CASCADE" })
	@JoinColumn({ name: "roleId" })
	role?: Role;

	// Open or Completed.
	@Column({ default: "Open" })
	status!: string;

	@Column({ type: "uuid", nullable: true })
	completedById!: string | null;

	@ManyToOne(() => User, restrict)
	@JoinColumn({ name: "completedById" })
	completedBy?: User;

	@Column({ type: "timestamptz", nullable: true })
	completedAt!: Date | null;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}
