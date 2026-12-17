import { apiRequest } from "../../api/client";
import type { NotificationLogRow } from "../../shared";

// The signed-in user's bell (docs/modules/notifications.md in the API).
export interface Bell {
	rows: NotificationLogRow[];
	unread: number;
}

export const getBell = () => apiRequest<Bell>("/notifications", { auth: true });
export const markRead = (id: string) =>
	apiRequest<Bell>(`/notifications/${id}/read`, { auth: true, method: "POST" });
export const markAllRead = () => apiRequest<Bell>("/notifications/read-all", { auth: true, method: "POST" });
