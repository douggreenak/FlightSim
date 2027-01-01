import { defineConfig, type Plugin } from 'vite';

/**
 * The loading screen's script (src/loading.ts) is its own small entry, so that the pictures start arriving while the
 * simulator's big script is still downloading. Vite would fold a second script of index.html into the first, so the
 * page has a marker instead, and this puts the script tag there: the built file in a build, the source when serving.
 */
const earlyLoadingScreen = (): Plugin => ({
  name: 'early-loading-screen',
  config: () => ({ build: { rolldownOptions: { input: { index: 'index.html', loading: 'src/loading.ts' } } } }),
  transformIndexHtml: {
    order: 'post',
    handler(html, ctx) {
      const built = ctx.bundle && Object.values(ctx.bundle).find(o => o.type === 'chunk' && o.isEntry && o.name === 'loading');
      return html.replace('<!--loading-script-->', `<script type="module" src="${built ? './' + built.fileName : './src/loading.ts'}"></script>`);
    },
  },
});

// Relative base so the built files work from any folder on any static web host.
// The tests fly whole flights, which takes longer than the usual 5 seconds on a busy machine.
export default defineConfig({ base: './', plugins: [earlyLoadingScreen()], test: { testTimeout: 60000, maxWorkers: 4 } });
