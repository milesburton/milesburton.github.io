// Pure ordering for the homepage's Featured Projects, kept free of I/O so it
// can be unit tested.

/**
 * Pinned repos first, in pin order; then the rest by last commit, newest first.
 * Repos with no known date go last, in their original order. The site's own
 * repo is always dropped.
 */
export function orderFeatured<T extends { repo: string }>(
	projects: readonly T[],
	pinned: readonly string[],
	lastCommit: Readonly<Record<string, string | null | undefined>>,
	siteRepo: string,
): T[] {
	const listed = projects.filter((p) => p.repo !== siteRepo);
	const pins = pinned.flatMap((name) => listed.filter((p) => p.repo === name));
	const time = (p: T): number => {
		const date = lastCommit[p.repo];
		return date ? new Date(date).valueOf() : Number.NEGATIVE_INFINITY;
	};
	const rest = listed
		.filter((p) => !pinned.includes(p.repo))
		.map((p, index) => ({ p, index, t: time(p) }))
		.sort((a, b) => (b.t === a.t ? a.index - b.index : b.t - a.t))
		.map(({ p }) => p);
	return [...pins, ...rest];
}
