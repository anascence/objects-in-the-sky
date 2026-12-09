import { defineConfig } from 'vite';

function canonicalRoutes(server) {
  server.middlewares.use((request, response, next) => {
    const url = new URL(request.url, 'http://localhost');
    const path = url.pathname.replace(/\/$/, '');
    const canonical = path === '/blackhole' ? '/backhole' : path;
    if ((canonical !== '/backhole' && canonical !== '/jwst') || canonical === url.pathname) return next();
    response.writeHead(308, { Location: canonical + url.search }).end();
  });
}

export default defineConfig({
  plugins: [{
    name: 'canonical-mission-routes',
    configureServer: canonicalRoutes,
    configurePreviewServer: canonicalRoutes,
  }],
  build: {
    rolldownOptions: {
      input: ['index.html', 'backhole.html', 'jwst.html'],
    },
  },
});
