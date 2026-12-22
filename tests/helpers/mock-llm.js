// A stand-in for an OpenAI-compatible API. `reply` returns the message text, a status
// code to fail with, or 'hang' to never answer.
import http from 'node:http';

export async function mockLlm(reply) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', async () => {
      const { model, messages } = JSON.parse(body);
      const request = { model, system: messages[0].content, user: messages[1]?.content };
      requests.push(request);
      const out = await mock.reply(request);
      if (out === 'hang') return;
      if (typeof out === 'number' || out?.status) {
        res.writeHead(out.status ?? out, { 'retry-after': String(out.retryAfter ?? 60) });
        return res.end();
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: out } }] }));
    });
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const mock = {
    reply,
    requests,
    url: `http://localhost:${server.address().port}`,
    env: () => ({ LLM_API_KEY: 'mock', LLM_BASE_URL: mock.url, LLM_RPM: '1000' }),
    close: () => { server.closeAllConnections(); server.close(); },
  };
  return mock;
}
