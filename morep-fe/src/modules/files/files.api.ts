import { apiRequest, apiUpload } from "../../api/client";

export interface FileRow {
	id: string;
	filename: string;
	mimeType: string;
	size: number;
	doctype: string | null;
	docName: string | null;
	createdAt: string;
}

export const listFiles = (doctype: string, docName: string) =>
	apiRequest<FileRow[]>(
		`/files?doctype=${encodeURIComponent(doctype)}&docName=${encodeURIComponent(docName)}`,
		{
			auth: true,
		},
	);

export function uploadFile(file: File, doctype: string, docName: string) {
	const form = new FormData();
	form.append("file", file);
	form.append("doctype", doctype);
	form.append("docName", docName);
	return apiUpload<FileRow>("/files", form);
}

export const fileUrl = (id: string) => apiRequest<{ url: string }>(`/files/${id}`, { auth: true });

export const removeFile = (id: string) => apiRequest<void>(`/files/${id}`, { auth: true, method: "DELETE" });
