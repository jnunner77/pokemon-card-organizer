import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dayIn, hourIn, keepFrom, weekOf } from '#domain/pricing/calendar.ts';

describe('the ledger’s calendar', () => {
  it('turns over at Vancouver’s midnight', () => {
    assert.equal(dayIn('America/Vancouver', new Date('2026-10-03T06:59:00Z')), '2026-10-02');
    assert.equal(dayIn('America/Vancouver', new Date('2026-10-03T07:00:00Z')), '2026-10-03');
    assert.equal(hourIn('America/Vancouver', new Date('2026-10-03T07:30:00Z')), 0);
  });

  it('weeks start on Monday', () => {
    assert.equal(weekOf('2026-10-04'), '2026-09-28'); // a Sunday
    assert.equal(weekOf('2026-10-05'), '2026-10-05');
    assert.equal(weekOf('nonsense'), '');
  });

  it('keeps daily entries from keepDays before today', () => {
    assert.equal(keepFrom('2026-10-31', 30, 'America/Vancouver'), '2026-10-01');
  });
});
