// Short relative time, as in the desk list meta: "now", "5 m", "3 h", "4 d", "2 w", "6 mo", "1 y".
export function timeAgo(value: string | Date, now = new Date()): string {
	const seconds = Math.max(0, Math.floor((now.getTime() - new Date(value).getTime()) / 1000));
	const steps: [number, string][] = [
		[60 * 60 * 24 * 365, "y"],
		[60 * 60 * 24 * 30, "mo"],
		[60 * 60 * 24 * 7, "w"],
		[60 * 60 * 24, "d"],
		[60 * 60, "h"],
		[60, "m"],
	];
	for (const [size, unit] of steps) {
		if (seconds >= size) return `${Math.floor(seconds / size)} ${unit}`;
	}
	return "now";
}
