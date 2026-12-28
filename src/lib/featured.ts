import fs from 'node:fs';
import path from 'node:path';
import featuredData from '../data/featured.json';
import featuredPins from '../data/featured-pins.json';
import { orderFeatured } from './featured-order';
import { fetchLastCommitDates, fetchOwnedRepos, SITE_REPO } from './github';

export interface FeaturedProject {
	repo: string;
	title: string;
	category: string;
	description: string;
	tags: string[];
	liveHref?: string;
	/** Community Discord invite, shown beside the live site link. Use a never-expiring invite. */
	discordHref?: string;
	/** A page on this site that watches the project live (e.g. /live/ for Mirelight). */
	watchHref?: string;
	image: string;
	imageAlt: string;
	screenshot: { url?: string; sketchUrl?: string; waitMs?: number; clickText?: string } | null;
}

export interface FeaturedTile extends FeaturedProject {
	/** The public GitHub repo, or null when the repo is private (the tile then links to the live site). */
	githubHref: string | null;
	kicker: string;
	/** Public URL of the screenshot, or null when none exists yet (render the placeholder). */
	imageSrc: string | null;
}

const IMAGE_DIR = path.join(process.cwd(), 'public', 'images', 'projects');

export const featuredProjects = featuredData as FeaturedProject[];

// A missing image must never reach the page as a 404 + visible alt text, so the
// image is only used when the file is actually on disk at build time.
export function projectImageFor(slug: string): string | null {
	return fs.existsSync(path.join(IMAGE_DIR, `${slug}.jpg`)) ? `/images/projects/${slug}.jpg` : null;
}

// Curated image for a repo name (used by the Projects page too), or null.
export function curatedImageForRepo(repo: string): string | null {
	const match = featuredProjects.find((p) => p.repo === repo);
	return match ? projectImageFor(match.image) : null;
}

export function starLabel(stars: number): string | null {
	if (stars >= 1000) return `${Math.floor(stars / 1000)}k+ stars`;
	if (stars >= 100) return `${Math.floor(stars / 100) * 100}+ stars`;
	return null;
}

// Tiles in display order: the pins in src/data/featured-pins.json first, then the
// rest by their last (non-bot) commit, newest first.
export async function loadFeaturedTiles(): Promise<FeaturedTile[]> {
	const [repos, lastCommit] = await Promise.all([
		fetchOwnedRepos('milesburton'),
		fetchLastCommitDates('milesburton', featuredProjects.map((p) => p.repo)),
	]);
	return orderFeatured(featuredProjects, featuredPins, lastCommit, SITE_REPO).map((project) => {
		const repo = repos.find((r) => r.name === project.repo);
		const stars = repo ? starLabel(repo.stargazers_count) : null;
		return {
			...project,
			// Only public repos are returned, so a private one gets no link rather than a GitHub 404.
			githubHref: repo?.html_url ?? null,
			kicker: stars ? `${project.category} · ${stars}` : project.category,
			imageSrc: projectImageFor(project.image),
		};
	});
}

export interface RecentRepo {
	name: string;
	href: string;
	description: string;
	language: string | null;
	pushedAt: string;
}

// The most recently pushed public repos that aren't already featured, so the
// homepage keeps showing what is actually being worked on without hand edits.
export async function loadRecentRepos(limit = 4): Promise<RecentRepo[]> {
	const repos = await fetchOwnedRepos('milesburton');
	const featuredNames = new Set(featuredProjects.map((p) => p.repo));
	return repos
		.filter((r) => !featuredNames.has(r.name) && r.description)
		.sort((a, b) => new Date(b.pushed_at).valueOf() - new Date(a.pushed_at).valueOf())
		.slice(0, limit)
		.map((r) => ({ name: r.name, href: r.html_url, description: r.description ?? '', language: r.language, pushedAt: r.pushed_at }));
}
