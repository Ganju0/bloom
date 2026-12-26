import { createServer } from 'node:http';

// Exercise the same routes and assertions when a restricted runner denies loopback.
export async function httpGet(t, service) {
  const server = createServer(service.handle);
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = 'http://127.0.0.1:' + server.address().port;
    return { origin: base, get: path => fetch(base + path) };
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.diagnostic('Loopback socket denied. Exercising the HTTP handler in process.');
    const host = '127.0.0.1:38201';
    const get = async url => {
      const headers = new Headers();
      let status, body;
      await service.handle({method: 'GET', url, headers: {host}}, {
        setHeader: (name, value) => headers.set(name, value),
        writeHead(code, fields) {
          status = code;
          for (const [key, val] of Object.entries(fields || {})) headers.set(key, val);
        },
        end(data) { body = data; },
      });
      if (!status) throw Error('No response status for ' + url);
      return new Response(body, {headers, status});
    };
    return { origin: 'http://' + host, get };
  }
}
