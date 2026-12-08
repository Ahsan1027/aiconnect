// Tests of the parser shared by the wire protocols and the web accounts for a tool call's arguments.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseToolArguments } from './toolArguments.ts';

test('a JSON object is read as the arguments, and an empty text as none', () => {
  assert.deepEqual(parseToolArguments('{"city":"Paris"}'), { city: 'Paris' });
  assert.deepEqual(parseToolArguments(''), {});
  assert.deepEqual(parseToolArguments('  '), {});
  assert.deepEqual(parseToolArguments(undefined), {});
});

test('a text that is not JSON is refused, as a call cut in the middle of its arguments writes', () => {
  assert.throws(() => parseToolArguments('{"q":"ca'), {
    name: 'SyntaxError', message: 'Tool call arguments are not JSON: {"q":"ca',
  });
});

test('JSON that parses as null, an array, a number or a boolean is refused', () => {
  for (const raw of ['null', '[1,2]', '42', 'true']) {
    assert.throws(() => parseToolArguments(raw), {
      name: 'TypeError', message: `Tool call arguments are not a JSON object: ${raw}`,
    }, raw);
  }
});
