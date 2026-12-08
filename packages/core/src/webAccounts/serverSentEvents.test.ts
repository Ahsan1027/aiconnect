// The reading of a provider's streamed answer as server sent events: what a stream cut at any place,
// written with any line ending, still yields, what stops the reading, and that the provider's stream is
// cancelled whichever way the reading ends.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serverSentEvents } from './serverSentEvents.ts';

interface Watched {
  response: Response;
  cancelled: () => boolean;
}

// A response whose body sends these pieces of bytes one by one, and tells whether its reader cancelled it.
// A provider still answering keeps its stream open after the pieces: only a cancel ends it then.
function streamOf(pieces: (string | Uint8Array)[], stillAnswering = false): Watched {
  const encoder = new TextEncoder();
  let cancelled = false;
  let next = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (next === pieces.length) {
        if (stillAnswering) {
          return new Promise<void>(() => undefined);
        }
        controller.close();
        return;
      }
      const piece = pieces[next++];
      controller.enqueue(typeof piece === 'string' ? encoder.encode(piece) : piece);
    },
    cancel() {
      cancelled = true;
    },
  });
  return { response: new Response(body), cancelled: () => cancelled };
}

async function eventsOf(response: Response): Promise<Record<string, unknown>[]> {
  const events: Record<string, unknown>[] = [];
  for await (const event of serverSentEvents(response)) {
    events.push(event);
  }
  return events;
}

test('each event\'s data is read as JSON, in order, until [DONE]', async () => {
  const { response } = streamOf(['data: {"n":1}\n\ndata: {"n":2}\n\ndata: [DONE]\n\n']);
  assert.deepEqual(await eventsOf(response), [{ n: 1 }, { n: 2 }]);
});

test('[DONE] cancels a stream the provider keeps open', async () => {
  const { response, cancelled } = streamOf(['data: {"n":1}\n\ndata: [DONE]\n\n'], true);
  assert.deepEqual(await eventsOf(response), [{ n: 1 }]);
  assert.equal(cancelled(), true);
});

test('nothing after [DONE] is read', async () => {
  const { response } = streamOf(['data: {"n":1}\n\ndata: [DONE]\n\ndata: {"n":2}\n\n']);
  assert.deepEqual(await eventsOf(response), [{ n: 1 }]);
});

test('an event cut across pieces of the stream is read once whole', async () => {
  const { response } = streamOf(['da', 'ta: {"te', 'xt":"Hel', 'lo"}\n', '\ndata: [DONE]\n\n']);
  assert.deepEqual(await eventsOf(response), [{ text: 'Hello' }]);
});

test('a character cut between two pieces of bytes is read whole', async () => {
  const bytes = new TextEncoder().encode('data: {"text":"שלום 你好"}\n\ndata: [DONE]\n\n');
  // The first byte of a two byte Hebrew letter ends the first piece.
  const cut = bytes.indexOf(0xd7) + 1;
  const { response } = streamOf([bytes.slice(0, cut), bytes.slice(cut)]);
  assert.deepEqual(await eventsOf(response), [{ text: 'שלום 你好' }]);
});

test('lines that end with \\r\\n are read as lines that end with \\n', async () => {
  const { response } = streamOf(['data: {"n":1}\r\n\r\ndata: [DONE]\r\n\r\n']);
  assert.deepEqual(await eventsOf(response), [{ n: 1 }]);
});

test('comments, other fields and empty data lines are skipped', async () => {
  const { response } = streamOf([
    ': OPENROUTER PROCESSING\n\nevent: message\nid: 7\nretry: 1000\ndata:\n\ndata:{"n":1}\n\ndata: [DONE]\n\n',
  ]);
  assert.deepEqual(await eventsOf(response), [{ n: 1 }]);
});

test('a stream that ends without [DONE] ends the reading after its last whole line', async () => {
  const { response } = streamOf(['data: {"n":1}\n\ndata: {"n":2}\n']);
  assert.deepEqual(await eventsOf(response), [{ n: 1 }, { n: 2 }]);
});

test('a response with no body yields no event', async () => {
  assert.deepEqual(await eventsOf(new Response(null)), []);
});

test('data that is not JSON stops the reading and cancels the stream', async () => {
  const { response, cancelled } = streamOf(['data: {"n":1}\n\ndata: not json\n\n'], true);
  await assert.rejects(eventsOf(response), SyntaxError);
  assert.equal(cancelled(), true);
});

test('a line longer than a stream may carry stops the reading, even before it ends', async () => {
  const { response, cancelled } = streamOf([`data: "${'x'.repeat(1_048_576)}`], true);
  await assert.rejects(eventsOf(response), /longer than a stream may carry/);
  assert.equal(cancelled(), true);
});

test('a reader that leaves early cancels the provider\'s stream', async () => {
  const { response, cancelled } = streamOf(['data: {"n":1}\n\n', 'data: {"n":2}\n\n'], true);
  for await (const event of serverSentEvents(response)) {
    assert.deepEqual(event, { n: 1 });
    break;
  }
  assert.equal(cancelled(), true);
});
