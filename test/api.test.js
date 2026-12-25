import test from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
const { default: app } = await import('../rag_chatbot.js');

test('chat rejects invalid questions without calling providers', async () => {
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const question of [42, '', 'x'.repeat(2001)]) {
      const response = await fetch(`${base}/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question }),
      });
      assert.equal(response.status, 400);
    }
  } finally {
    server.close();
  }
});

test('history cannot be selected using a client supplied sessionId', async () => {
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const save = await fetch(`${base}/saveChat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'private', answer: 'answer', sessionId: 'shared-id' }),
    });
    assert.equal(save.status, 200);
    const cookie = save.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const own = await fetch(`${base}/chatHistory`, { headers: { cookie } });
    assert.equal((await own.json()).messages[0].question, 'private');
    const response = await fetch(`${base}/chatHistory?sessionId=shared-id`);
    const data = await response.json();
    assert.deepEqual(data.messages, []);
  } finally {
    server.close();
  }
});

test('cross-origin browser requests are rejected', async () => {
  const server = app.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/chatHistory`, {
      headers: { origin: 'https://other.example' },
    });
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  } finally {
    server.close();
  }
});

test('chat limits bursts before calling the model', async () => {
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    let limited = false;
    for (let i = 0; i < 35; i++) {
      const response = await fetch(`${base}/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: '' }),
      });
      if (response.status === 429) { limited = true; break; }
    }
    assert.equal(limited, true);
  } finally {
    server.close();
  }
});
