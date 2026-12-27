// Build-time switch for session replay. Unset or empty (the default, and how CI builds)
// means the feature is absent from the built site.
export const replayIngestUrl = (): string | undefined => {
	const raw = import.meta.env.PUBLIC_REPLAY_INGEST_URL as string | undefined;
	if (!raw) return undefined;
	const url = new URL(raw);
	if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
		throw new Error('PUBLIC_REPLAY_INGEST_URL must use https');
	}
	return url.origin;
};
