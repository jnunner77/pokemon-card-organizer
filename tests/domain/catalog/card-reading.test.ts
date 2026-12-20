import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cardReadingFrom, checkCardPhoto } from '#domain/catalog/card-reading.ts';

const NOT_READ = { ok: false, error: { code: 'NOT_READ' } };

describe('what Claude read from a card', () => {
  it('is its name, set code, number and language', () => {
    assert.deepEqual(cardReadingFrom({ name: ' Pikachu ', setCode: 'SVI', number: '063 / 198', language: 'en' }), { ok: true, value: { name: 'Pikachu', setCode: 'SVI', number: '063/198', language: 'en' } });
    assert.deepEqual(cardReadingFrom({ name: 'ピカチュウ', setCode: 'SV2a', number: '025/165', language: 'ja' }), { ok: true, value: { name: 'ピカチュウ', setCode: 'SV2a', number: '025/165', language: 'ja' } });
  });

  it('turns what was left empty into null, and is not read when there is no name, set code or number', () => {
    assert.deepEqual(cardReadingFrom({ name: 'Mew', setCode: '', number: '  ', language: 'unknown' }), { ok: true, value: { name: 'Mew', setCode: null, number: null, language: null } });
    assert.deepEqual(cardReadingFrom({ name: '', setCode: '', number: '', language: 'en' }), NOT_READ);
    for (const raw of [null, 'text', 7, [], undefined]) assert.deepEqual(cardReadingFrom(raw), NOT_READ);
  });

  it('drops a number or set code that is not shaped like one, and a language other than English or Japanese', () => {
    assert.deepEqual(cardReadingFrom({ name: 'Mew', setCode: 'not a set code', number: '12/34/56', language: 'other' }), { ok: true, value: { name: 'Mew', setCode: null, number: null, language: null } });
    assert.deepEqual(cardReadingFrom({ name: null, setCode: 'TG', number: 'TG10/TG30', language: 'en' }), { ok: true, value: { name: null, setCode: 'TG', number: 'TG10/TG30', language: 'en' } });
    assert.deepEqual(cardReadingFrom({ name: 'x', number: 199, setCode: ['SVI'] }), { ok: true, value: { name: 'x', setCode: null, number: null, language: null } });
  });

  it('keeps at most 80 characters of the name', () => {
    const r = cardReadingFrom({ name: 'a'.repeat(200), setCode: '', number: '1', language: 'en' });
    assert.ok(r.ok && r.value.name?.length === 80);
  });
});

describe('a card photo', () => {
  it('is a JPEG', () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
    assert.deepEqual(checkCardPhoto(jpeg), { ok: true, value: jpeg });
  });

  it('is not a PNG or nothing at all', () => {
    const NOT = { ok: false, error: { code: 'NOT_A_JPEG' } };
    assert.deepEqual(checkCardPhoto(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10])), NOT);
    assert.deepEqual(checkCardPhoto(new Uint8Array()), NOT);
  });
});
