import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('firestore.rules includes all blueprint collections and zero-trust defaults', () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /rules_version = '2';/);
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  for (const col of ['users', 'ports', 'cargo', 'vessels', 'voyages', 'bookings']) {
    assert.match(rules, new RegExp(`match /${col}/`));
  }
  assert.match(rules, /email_verified == true/);
  assert.match(rules, /isValidId/);
});
