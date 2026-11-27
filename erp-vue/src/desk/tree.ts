export interface TreeNode {
	id: string;
	name: string;
	isGroup: boolean;
	note?: string;
	children: TreeNode[];
}

// Builds a tree from flat rows whose parent field holds the parent's id. Rows whose parent is missing become roots,
// so nothing is hidden. Children sort by name.
export function buildTree(rows: Record<string, unknown>[], parentField: string): TreeNode[] {
	const nodes = new Map<string, TreeNode>();
	for (const row of rows) {
		const id = String(row.id);
		nodes.set(id, {
			id,
			name: String(row.name),
			isGroup: Boolean(row.isGroup),
			note: typeof row.accountType === "string" ? row.accountType : undefined,
			children: [],
		});
	}
	const roots: TreeNode[] = [];
	for (const row of rows) {
		const node = nodes.get(String(row.id)) as TreeNode;
		const parent = row[parentField] ? nodes.get(String(row[parentField])) : undefined;
		(parent ? parent.children : roots).push(node);
	}
	const sort = (list: TreeNode[]) => {
		list.sort((a, b) => a.name.localeCompare(b.name));
		list.forEach((node) => sort(node.children));
	};
	sort(roots);
	return roots;
}
