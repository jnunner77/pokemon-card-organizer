import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/settingssave.js is a plain browser script; load it the way the page does.
type Settings = { usdToCad: number; scaleByCondition?: boolean; usdToCadDate?: string };
type Form = { rate: string; scales: boolean };
type Plan = { error?: string; next?: Settings | null; message?: string };
const sandbox = { window: {} as { BinderSettingsSave: { plan: (settings: Settings, opened: Form, form: Form) => Plan } } };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/settingssave.js'), 'utf8'), sandbox);
const { plan } = sandbox.window.BinderSettingsSave;

const opened: Form = { rate: '1.37', scales: true };
const settings: Settings = { usdToCad: 1.37 };

describe("Settings' Save", () => {
  it('saves only the rate when only the rate changed', () => {
    expect(plan(settings, opened, { rate: '1.45', scales: true })).toEqual({ next: { usdToCad: 1.45 }, message: 'Rate saved' });
  });

  it('saves only the switch when only the switch changed', () => {
    expect(plan(settings, opened, { rate: '1.37', scales: false })).toEqual({ next: { usdToCad: 1.37, scaleByCondition: false }, message: 'Settings saved' });
  });

  it('saves both when both changed', () => {
    expect(plan(settings, opened, { rate: '1.45', scales: false })).toEqual({ next: { usdToCad: 1.45, scaleByCondition: false }, message: 'Settings saved' });
  });

  it('saves nothing when neither changed', () => {
    expect(plan(settings, opened, { ...opened })).toEqual({ next: null });
  });

  it('refuses a rate that is blank, zero, negative or not a number', () => {
    for (const rate of ['', '0', '-1', 'abc']) expect(plan(settings, opened, { rate, scales: false })).toEqual({ error: 'Enter a rate like 1.37.' });
  });

  it('keeps a new daily rate saved while the dialog was open when only the switch changes', () => {
    const now = { usdToCad: 1.5, usdToCadDate: '2026-12-26' };
    expect(plan(now, opened, { rate: '1.37', scales: false }).next).toEqual({ usdToCad: 1.5, usdToCadDate: '2026-12-26', scaleByCondition: false });
  });

  it("keeps someone else's switch made while the dialog was open when only the rate changes", () => {
    expect(plan({ usdToCad: 1.37, scaleByCondition: false }, opened, { rate: '1.45', scales: true }).next).toEqual({ usdToCad: 1.45, scaleByCondition: false });
  });
});
