import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
} from "typeorm";
import type { NotificationChannel, NotificationEvent } from "../../../shared";
import { Role } from "../../roles/entities/role.entity";
import { Child, Master } from "../../setup/entities/masters.entity";
import { User } from "../../users/entities/user.entity";

const text = { type: "text", nullable: true } as const;
const optional = { type: "varchar", nullable: true } as const;

// An alert on a doctype's records (Frappe's Notification). Named by notificationName.
@Entity("notifications")
@Index("IDX_notifications_company_name", ["companyId", "name"], { unique: true })
@Index("IDX_notifications_company_doctype", ["companyId", "documentType"])
export class Notification extends Master {
	@Column()
	documentType!: string;

	@Column({ type: "varchar" })
	event!: NotificationEvent;

	@Column({ type: "varchar" })
	channel!: NotificationChannel;

	@Column({ default: true })
	enabled!: boolean;

	@Column({ type: "text" })
	subject!: string;

	@Column(text)
	message!: string | null;

	// Days Before / Days After: the date field and how many days.
	@Column(optional)
	dateField!: string | null;

	@Column({ type: "int", default: 0 })
	days!: number;

	// Value Change: the field watched.
	@Column(optional)
	valueChanged!: string | null;

	@Column(optional)
	conditionField!: string | null;

	@Column(optional)
	conditionOperator!: string | null;

	@Column(optional)
	conditionValue!: string | null;

	// The last day the daily run sent this date notification.
	@Column({ type: "date", nullable: true })
	lastRunOn!: string | null;
}

// Who gets it: the user or address in a document field, the users of a role, or an address.
@Entity("notification_recipients")
@Index("IDX_notification_recipients_company_parent", ["companyId", "parentId"])
export class NotificationRecipient extends Child {
	@ManyToOne(() => Notification, { onDelete: "CASCADE" })
	@JoinColumn({ name: "parentId" })
	parent?: Notification;

	@Column(optional)
	receiverByField!: string | null;

	@Column({ type: "uuid", nullable: true })
	receiverByRoleId!: string | null;

	@ManyToOne(() => Role, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "receiverByRoleId" })
	receiverByRole?: Role;

	@Column(optional)
	email!: string | null;
}

// A bell entry for one user (Frappe's Notification Log).
@Entity("notification_logs")
@Index("IDX_notification_logs_company_user_created", ["companyId", "forUserId", "createdAt"])
export class NotificationLog {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column({ type: "uuid" })
	forUserId!: string;

	@ManyToOne(() => User, { onDelete: "CASCADE" })
	@JoinColumn({ name: "forUserId" })
	forUser?: User;

	// Who made the change; null for the daily run.
	@Column({ type: "uuid", nullable: true })
	fromUserId!: string | null;

	@Column({ type: "text" })
	subject!: string;

	@Column(text)
	message!: string | null;

	@Column()
	documentType!: string;

	@Column()
	documentName!: string;

	// The record's id: master forms open by id.
	@Column({ type: "uuid" })
	documentId!: string;

	@Column({ default: false })
	read!: boolean;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}
