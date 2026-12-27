import fs from 'node:fs';

export interface Repo {
	name: string;
	html_url: string;
	description: string | null;
	language: string | null;
	stargazers_count: number;
	pushed_at: string;
	fork: boolean;
	private: boolean;
	archived: boolean;
}

/** This site's own repo. It is never listed on its own pages. */
export const SITE_REPO = 'milesburton.github.io';

// Only public, non-fork, non-archived repos are listed, and never this site's own repo.
function isListable(r: Repo): boolean {
	return !r.fork && !r.private && !r.archived && r.name !== SITE_REPO;
}

// Authenticating (when a token is available) raises the REST API limit from
// 60/hour to 5000/hour, avoiding an empty repo list on a rate-limited build.
function authHeaders(): HeadersInit {
	const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
	return token ? { Authorization: `Bearer ${token}` } : {};
}

// Fetches every public, non-fork, non-archived repo owned by the given user,
// except this site's own repo.
// Returns an empty array on failure rather than throwing, so a build-time
// rate limit or network blip degrades to an empty section instead of a
// failed build.
export async function fetchOwnedRepos(username: string): Promise<Repo[]> {
	// Test builds point this at a committed fixture so pages (and their visual
	// baselines) don't change with live star counts or API rate limits.
	if (process.env.REPOS_FIXTURE) {
		const fixture = JSON.parse(fs.readFileSync(process.env.REPOS_FIXTURE, 'utf-8')) as Repo[];
		return fixture.filter(isListable);
	}
	try {
		const all: Repo[] = [];
		for (let page = 1; page <= 10; page++) {
			const res = await fetch(`https://api.github.com/users/${username}/repos?per_page=100&type=owner&page=${page}`, {
				headers: authHeaders(),
			});
			if (!res.ok) break;
			const batch = (await res.json()) as Repo[];
			all.push(...batch);
			if (batch.length < 100) break;
		}
		return all.filter(isListable);
	} catch {
		return [];
	}
}

interface Commit {
	author: { login: string } | null;
	commit: { author: { name: string; date: string } | null; committer: { date: string } | null };
}

const isBot = (c: Commit): boolean => (c.author?.login ?? c.commit.author?.name ?? '').endsWith('[bot]');

// Date of the latest commit on the default branch that a person made, skipping
// bot commits (Dependabot, screenshot updates) so they don't reorder the tiles.
// Uses the commits API, not the repo's pushed_at, which also moves when any
// branch is pushed. Null when the repo can't be read (private, rate limit).
async function fetchLastCommitDate(owner: string, repo: string): Promise<string | null> {
	try {
		const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/commits?per_page=30`, { headers: authHeaders() });
		if (!res.ok) return null;
		const commits = (await res.json()) as Commit[];
		const latest = commits.find((c) => !isBot(c)) ?? commits[0];
		return latest?.commit.committer?.date ?? latest?.commit.author?.date ?? null;
	} catch {
		return null;
	}
}

// Last commit date (ISO string, or null when unknown) for each named repo.
export async function fetchLastCommitDates(owner: string, repos: string[]): Promise<Record<string, string | null>> {
	if (process.env.LAST_COMMITS_FIXTURE) {
		const fixture = JSON.parse(fs.readFileSync(process.env.LAST_COMMITS_FIXTURE, 'utf-8')) as Record<string, string>;
		return Object.fromEntries(repos.map((r) => [r, fixture[r] ?? null]));
	}
	const dates = await Promise.all(repos.map((r) => fetchLastCommitDate(owner, r)));
	return Object.fromEntries(repos.map((r, i) => [r, dates[i]]));
}
