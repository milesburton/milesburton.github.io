// Test-only config: builds the site with session replay switched on into dist-replay/, so
// e2e-replay/ can exercise the banner without touching the normal dist/ build.
import baseConfig from './astro.config.mjs';

export default { ...baseConfig, outDir: './dist-replay' };
