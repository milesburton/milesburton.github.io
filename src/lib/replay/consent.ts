// Pure consent and batching helpers for the session recorder. Nothing here touches the DOM,
// so the rules are easy to read in one place.

export const CONSENT_KEY = 'replay-consent-v1';
export const VISITOR_KEY = 'replay-visitor';
export const SESSION_KEY = 'replay-session';
export const SESSION_IDLE_MS = 30 * 60 * 1000;

export type Consent = 'granted' | 'denied';
export type Decision = Consent | 'ask';

export const parseConsent = (raw: string | null): Consent | undefined =>
	raw === 'granted' || raw === 'denied' ? raw : undefined;

// A Global Privacy Control or Do Not Track signal counts as a refusal and the banner is not
// shown. Otherwise a stored choice wins; with no choice yet, ask.
export const decide = (input: { stored: Consent | undefined; gpc: boolean; dnt: boolean }): Decision =>
	input.gpc || input.dnt ? 'denied' : (input.stored ?? 'ask');

export const newId = (): string => crypto.randomUUID().replace(/-/g, '');

export interface StoredSession {
	readonly id: string;
	readonly last: number;
}

export const parseSession = (raw: string | null): StoredSession | undefined => {
	try {
		const value = raw ? (JSON.parse(raw) as Partial<StoredSession>) : undefined;
		return value && typeof value.id === 'string' && typeof value.last === 'number'
			? { id: value.id, last: value.last }
			: undefined;
	} catch {
		return undefined;
	}
};

// A session continues across pages until it has been idle for 30 minutes.
export const continueSession = (current: StoredSession | undefined, now: number, makeId: () => string): StoredSession =>
	current && now - current.last < SESSION_IDLE_MS ? { id: current.id, last: now } : { id: makeId(), last: now };

export const scrollPercent = (scrollY: number, viewportHeight: number, pageHeight: number): number =>
	pageHeight <= viewportHeight ? 100 : Math.min(100, Math.round(((scrollY + viewportHeight) / pageHeight) * 100));

// Split events into groups whose JSON stays under maxBytes. A single event larger than the
// limit goes in a group of its own (the normal send path compresses it).
export const splitBySize = <T>(events: readonly T[], maxBytes: number): T[][] =>
	events.reduce<{ groups: T[][]; size: number }>(
		(acc, event) => {
			const size = JSON.stringify(event).length + 1;
			const last = acc.groups[acc.groups.length - 1];
			return last && acc.size + size <= maxBytes
				? { groups: [...acc.groups.slice(0, -1), [...last, event]], size: acc.size + size }
				: { groups: [...acc.groups, [event]], size };
		},
		{ groups: [], size: 0 },
	).groups;

// Responses that mean "stop recording for this visit": switched off, over a cap, refused.
export const isStopStatus = (status: number): boolean => [403, 409, 410, 413].includes(status);
