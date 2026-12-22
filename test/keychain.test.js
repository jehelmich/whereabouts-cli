// Runs against the real credential store of the machine, under a throwaway service name.
// Where no store is available (say, Linux without a keyring) it is skipped, unless
// REQUIRE_CREDENTIAL_STORE is set, as it is in CI.

import test from 'node:test';
import assert from 'node:assert/strict';
import { save, load, clear } from '../src/keychain.js';

const service = `whereabouts-cli-test-${process.pid}`;
const session = { cookie: 'a=1; b="two words"; c=ünï', savedAt: '2027-01-01T00:00:00.000Z' };

test('a session survives a round trip through the credential store and can be removed', (t) => {
  try { save(session, service); } catch (e) {
    if (process.env.REQUIRE_CREDENTIAL_STORE) throw e;
    return t.skip(`no credential store here: ${e.message}`);
  }
  try {
    assert.deepEqual(load(service), session);
    save({ ...session, cookie: 'replaced' }, service); // saving again replaces, it does not duplicate
    assert.equal(load(service).cookie, 'replaced');
  } finally {
    assert.equal(clear(service), true);
  }
  assert.equal(load(service), null);
  assert.equal(clear(service), false);
});
