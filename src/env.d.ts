/// <reference types="astro/client" />

declare const __BUILD_COMMIT__: string;
declare const __BUILD_DATE__: string;

interface ImportMetaEnv {
	readonly PUBLIC_REPLAY_INGEST_URL?: string;
}
