const assert = require('node:assert/strict');
const test = require('node:test');
const {z} = require('zod');

// CVE-2023-54404: bounded collections must reject before parsing any elements.
// Small inputs make the regression deterministic without exhausting memory.
for (const [name, makeSchema, input] of [
  ['array max', element => z.array(element).max(1), ['a', 'b']],
  ['array length', element => z.array(element).length(1), ['a', 'b']],
  ['set max', element => z.set(element).max(1), new Set(['a', 'b'])],
  ['set size', element => z.set(element).size(1), new Set(['a', 'b'])],
  ['map max', element => z.map(element, element).max(1), new Map([['a', 'b'], ['c', 'd']])],
  ['map size', element => z.map(element, element).size(1), new Map([['a', 'b'], ['c', 'd']])]
]) {
  test(`${name} rejects oversized input before element validation`, async () => {
    let visits = 0;
    const schema = makeSchema(z.string().superRefine(() => visits++));
    for (const result of [schema.safeParse(input), await schema.safeParseAsync(input)]) {
      assert.equal(result.success, false);
      assert.deepEqual(result.error.issues.map(issue => issue.code), ['too_big']);
    }
    assert.equal(visits, 0);
  });
}

test('bounded collections still validate allowed elements', () => {
  const schemas = [
    [z.array(z.string()).max(1), ['a'], [0]],
    [z.set(z.string()).max(1), new Set(['a']), new Set([0])],
    [z.map(z.string(), z.string()).max(1), new Map([['a', 'b']]), new Map([[0, 1]])]
  ];
  for (const [schema, valid, invalid] of schemas) {
    assert.equal(schema.safeParse(valid).success, true);
    assert.equal(schema.safeParse(invalid).success, false);
  }
});

test('BiDi parser accepts valid input and rejects invalid input with Zod 4', async () => {
  const {Browser} = await import('chromium-bidi/out/Default/gen/src/protocol-parser/protocol-parser.js');
  assert.deepEqual(Browser.parseRemoveUserContextParameters({userContext: 'qa-context'}), {userContext: 'qa-context'});
  assert.throws(() => Browser.parseRemoveUserContextParameters({userContext: 0}), {
    error: 'invalid argument',
    message: /userContext/
  });
});

// CVE-2026-140009 (GHSA-37g9-w4hg-h9qr): a peer that floods pings while not
// reading must be cut off instead of making ws buffer automatic pongs forever.
test('ws terminates a ping flood from a peer that stops reading', async () => {
  const {WebSocket, WebSocketServer} = require('ws');
  const wss = new WebSocketServer({port: 0, host: '127.0.0.1'});
  await new Promise(resolve => wss.once('listening', resolve));
  try {
    const serverClosed = new Promise(resolve => wss.once('connection', socket => {
      socket.on('error', () => {});
      socket.once('close', resolve);
    }));
    const client = new WebSocket(`ws://127.0.0.1:${wss.address().port}`);
    client.on('error', () => {});
    client.once('open', () => {
      client.pause();
      const data = Buffer.alloc(125);
      (function ping() {
        client.ping(data, err => { if (!err) setImmediate(ping); });
      })();
    });
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('server kept buffering pongs')), 10000);
    });
    try {
      await Promise.race([serverClosed, timeout]);
    } finally {
      clearTimeout(timer);
      client.terminate();
    }
  } finally {
    await new Promise(resolve => wss.close(resolve));
  }
});

test('ws still answers ordinary pings', async () => {
  const {WebSocket, WebSocketServer} = require('ws');
  const wss = new WebSocketServer({port: 0, host: '127.0.0.1'});
  await new Promise(resolve => wss.once('listening', resolve));
  try {
    const client = new WebSocket(`ws://127.0.0.1:${wss.address().port}`);
    await new Promise((resolve, reject) => { client.once('open', resolve); client.once('error', reject); });
    const pong = new Promise(resolve => client.once('pong', data => resolve(data.toString())));
    client.ping('qa');
    assert.equal(await pong, 'qa');
    client.close();
  } finally {
    await new Promise(resolve => wss.close(resolve));
  }
});
