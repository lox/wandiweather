// Existing hashed files go straight to Static Assets without invoking this Worker.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path !== '/valley' && !path.startsWith('/valley/')) {
      // The production route /valley* also matches unrelated prefixes.
      if (url.hostname === 'wandiweather.com') return fetch(request);
      // Standalone previews have no weather origin. Forward no user headers.
      if (path === '/api/valley' && request.method === 'GET') {
        return fetch('https://wandiweather.com/api/valley');
      }
      if (['/', '/weather-image', '/favicon.ico', '/favicon.svg', '/apple-touch-icon.png'].includes(path)) {
        return Response.redirect(`https://wandiweather.com${path}${url.search}`, 302);
      }
      return new Response('Not found', { status: 404 });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    if (path === '/valley/') {
      url.pathname = '/valley';
      return Response.redirect(url, 301);
    }
    if (path === '/valley') {
      url.pathname = '/index.html';
      return env.ASSETS.fetch(new Request(url, request));
    }
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  },
};
