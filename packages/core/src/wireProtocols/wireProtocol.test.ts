// Unit tests of the helpers every wire protocol shares.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WalletRequestError } from '../walletProvider.ts';
import { requestToolArguments } from './wireProtocol.ts';

test('tool call arguments the shared parser refuses are a request refused with a 400', () => {
  const refusals = [['null', 'not a JSON object'], ['[1,2]', 'not a JSON object'], ['{"q', 'not JSON']];
  for (const [raw, problem] of refusals) {
    assert.throws(() => requestToolArguments(raw), (error: unknown) => {
      assert.ok(error instanceof WalletRequestError, raw);
      assert.equal(error.status, 400, raw);
      assert.equal(error.message, `Tool call arguments are ${problem}: ${raw}`);
      return true;
    });
  }
  assert.deepEqual(requestToolArguments('{"city":"Paris"}'), { city: 'Paris' });
});
