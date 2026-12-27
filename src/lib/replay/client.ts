import {
	CONSENT_KEY,
	SESSION_KEY,
	VISITOR_KEY,
	continueSession,
	decide,
	isStopStatus,
	newId,
	parseConsent,
	parseSession,
	scrollPercent,
	splitBySize,
	type Consent,
	type Decision,
} from './consent';

// Browser side of session replay. Only loaded when the site is built with
// PUBLIC_REPLAY_INGEST_URL. The rrweb recorder itself is fetched only after the visitor
// clicks "Allow recording".

const FLUSH_MS = 4000;
const FLUSH_BYTES = 48 * 1024;
// sendBeacon and keepalive fetch cap bodies at about 64 KB.
const BEACON_BYTES = 56 * 1024;

const safeGet = (storage: Storage, key: string): string | null => {
	try {
		return storage.getItem(key);
	} catch {
		return null;
	}
};

const safeSet = (storage: Storage, key: string, value: string | null): void => {
	try {
		if (value === null) storage.removeItem(key);
		else storage.setItem(key, value);
	} catch {
		/* storage blocked: behave as if nothing was stored */
	}
};

export const currentDecision = (): Decision =>
	decide({
		stored: parseConsent(safeGet(localStorage, CONSENT_KEY)),
		gpc: (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true,
		dnt: navigator.doNotTrack === '1',
	});

const gzip = async (text: string): Promise<Blob> => {
	if (typeof CompressionStream === 'undefined') return new Blob([text], { type: 'text/plain' });
	const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
	return new Blob([await new Response(stream).arrayBuffer()], { type: 'text/plain' });
};

interface Recorder {
	readonly stop: () => void;
}

let active: Promise<Recorder | undefined> | undefined;

const startRecording = async (ingestUrl: string): Promise<Recorder | undefined> => {
	const { record } = await import('@rrweb/record');
	const eventsUrl = new URL('/v1/events', ingestUrl).toString();

	const visitorId = safeGet(localStorage, VISITOR_KEY) ?? newId();
	safeSet(localStorage, VISITOR_KEY, visitorId);
	const session = continueSession(parseSession(safeGet(sessionStorage, SESSION_KEY)), Date.now(), newId);
	safeSet(sessionStorage, SESSION_KEY, JSON.stringify(session));
	const pageviewId = newId();

	let buffer: unknown[] = [];
	let seq = 0;
	let maxScroll = 0;
	let visibleMs = 0;
	let visibleSince = document.visibilityState === 'visible' ? performance.now() : undefined;
	let stopped = false;

	const metrics = () => {
		const now = performance.now();
		if (visibleSince !== undefined) {
			visibleMs += now - visibleSince;
			visibleSince = document.visibilityState === 'visible' ? now : undefined;
		}
		return { scroll: maxScroll, visibleMs: Math.round(visibleMs) };
	};

	const payload = (events: unknown[]) =>
		JSON.stringify({
			v: 1,
			sid: session.id,
			vid: visitorId,
			pid: pageviewId,
			seq: seq++,
			page: {
				path: location.pathname,
				ref: document.referrer || undefined,
				vw: window.innerWidth,
				vh: window.innerHeight,
			},
			m: metrics(),
			events,
		});

	const onScroll = () => {
		maxScroll = Math.max(
			maxScroll,
			scrollPercent(window.scrollY, window.innerHeight, document.documentElement.scrollHeight),
		);
	};

	const send = async (events: unknown[]): Promise<void> => {
		if (stopped) return;
		const body = await gzip(payload(events));
		const res = await fetch(eventsUrl, { method: 'POST', body, keepalive: body.size < BEACON_BYTES, mode: 'cors' }).catch(
			() => undefined,
		);
		if (res && isStopStatus(res.status)) stop();
	};

	const flush = () => {
		if (buffer.length === 0 || stopped) return;
		const events = buffer;
		buffer = [];
		void send(events);
	};

	// Last chance on page unload: synchronous, uncompressed, small groups.
	const beacon = () => {
		if (stopped) return;
		const groups = buffer.length > 0 ? splitBySize(buffer, BEACON_BYTES - 2048) : [[]];
		buffer = [];
		for (const events of groups) navigator.sendBeacon(eventsUrl, new Blob([payload(events)], { type: 'text/plain' }));
	};

	const onVisibility = () => {
		metrics();
		if (document.visibilityState === 'hidden') flush();
		else visibleSince = performance.now();
	};

	const stopRecord = record({
		emit: (event) => {
			buffer.push(event);
			if (JSON.stringify(event).length > FLUSH_BYTES) flush();
		},
		maskAllInputs: true,
		maskTextSelector: '[contenteditable], [data-replay-mask]',
		blockSelector: '[data-replay-block], iframe, canvas, video, audio',
		recordCanvas: false,
		collectFonts: false,
		inlineImages: false,
		sampling: { mousemove: 100, scroll: 150, input: 'last' },
	});

	const timer = window.setInterval(flush, FLUSH_MS);
	window.addEventListener('scroll', onScroll, { passive: true });
	document.addEventListener('visibilitychange', onVisibility);
	window.addEventListener('pagehide', beacon);
	onScroll();

	const stop = () => {
		if (stopped) return;
		stopped = true;
		stopRecord?.();
		window.clearInterval(timer);
		window.removeEventListener('scroll', onScroll);
		document.removeEventListener('visibilitychange', onVisibility);
		window.removeEventListener('pagehide', beacon);
		buffer = [];
	};

	return { stop };
};

export const setConsent = async (ingestUrl: string, consent: Consent): Promise<void> => {
	safeSet(localStorage, CONSENT_KEY, consent);
	if (consent === 'granted') {
		// A browser privacy signal still overrides a stored "granted".
		if (currentDecision() === 'granted') active ??= startRecording(ingestUrl);
		await active;
		return;
	}
	(await active)?.stop();
	active = undefined;
	await forgetMe(ingestUrl);
};

// Delete every recording made with this browser's visitor id, then drop the ids.
export const forgetMe = async (ingestUrl: string): Promise<boolean> => {
	const vid = safeGet(localStorage, VISITOR_KEY);
	safeSet(localStorage, VISITOR_KEY, null);
	safeSet(sessionStorage, SESSION_KEY, null);
	if (!vid) return true;
	const url = new URL('/v1/forget', ingestUrl).toString();
	const res = await fetch(url, {
		method: 'POST',
		mode: 'cors',
		body: new Blob([JSON.stringify({ vid })], { type: 'text/plain' }),
	}).catch(() => undefined);
	return res?.ok === true;
};

export const initReplay = (ingestUrl: string, banner: HTMLElement | null): void => {
	const decision = currentDecision();
	if (decision === 'granted') {
		void setConsent(ingestUrl, 'granted');
		return;
	}
	if (decision === 'denied' || !banner) return;

	banner.hidden = false;
	const choose = (consent: Consent) => () => {
		banner.hidden = true;
		void setConsent(ingestUrl, consent);
	};
	banner.querySelector('[data-replay-accept]')?.addEventListener('click', choose('granted'));
	banner.querySelector('[data-replay-decline]')?.addEventListener('click', choose('denied'));
};
