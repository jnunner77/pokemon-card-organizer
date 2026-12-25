// The vitest matchers the app suites use, on top of node:assert. Kept so the suites' assertions
// read as they did when they ran on vitest.
//
// The page scripts run in `vm` contexts, so their values come from another realm, where
// `instanceof Date` (and Map, Error…) is false: kinds are told apart by their toString tag.

import { AssertionError } from 'node:assert';
import { inspect } from 'node:util';

const show = (value: unknown) => inspect(value, { depth: 6, breakLength: 120 });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const tagOf = (value: unknown): string => Object.prototype.toString.call(value).slice(8, -1);
const isDate = (v: unknown): v is Date => tagOf(v) === 'Date';
const isRegExp = (v: unknown): v is RegExp => tagOf(v) === 'RegExp';
const isMap = (v: unknown): v is Map<unknown, unknown> => tagOf(v) === 'Map';
const isSet = (v: unknown): v is Set<unknown> => tagOf(v) === 'Set';
const isError = (v: unknown): v is Error => tagOf(v) === 'Error';

/** A value in an expectation that stands for any value passing its test (expect.any and friends). */
class Asymmetric {
  readonly label: string;
  readonly matches: (actual: unknown) => boolean;

  constructor(label: string, matches: (actual: unknown) => boolean) {
    this.label = label;
    this.matches = matches;
  }

  [inspect.custom](): string {
    return this.label;
  }
}

/** Deep equality as vitest's toEqual: properties set to undefined count as missing. */
export function equals(a: unknown, b: unknown): boolean {
  if (b instanceof Asymmetric) return b.matches(a);
  if (Object.is(a, b)) return true;
  if (!isObject(a) || !isObject(b)) return false;
  // Different kinds of object (a Map and a plain object, a Date and an array…) are never equal.
  if (tagOf(a) !== tagOf(b)) return false;
  if (isError(a) && isError(b)) return a.name === b.name && a.message === b.message;
  if (isDate(a) && isDate(b)) return Object.is(a.getTime(), b.getTime());
  if (isRegExp(a) && isRegExp(b)) return String(a) === String(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!equals(a[i], b[i])) return false;
    }
    return true;
  }
  if (isMap(a) && isMap(b)) return a.size === b.size && [...a].every(([k, v]) => b.has(k) && equals(v, b.get(k)));
  if (isSet(a) && isSet(b)) return a.size === b.size && [...a].every((v) => b.has(v));
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] !== undefined);
  const ka = keys(a);
  const kb = keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && equals(a[k], b[k]));
}

/** Whether `actual` has everything `expected` has, as vitest's toMatchObject. */
function matchesObject(actual: unknown, expected: unknown): boolean {
  if (expected instanceof Asymmetric) return expected.matches(actual);
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((v, i) => matchesObject(actual[i], v));
  }
  if (isObject(expected) && tagOf(expected) === 'Object') {
    return (
      isObject(actual) &&
      (tagOf(actual) === 'Object' || isError(actual)) &&
      Object.keys(expected).every((k) => k in actual && matchesObject(actual[k], expected[k]))
    );
  }
  return equals(actual, expected);
}

/** A class, as `toThrow`, `toBeInstanceOf` and `expect.any` take it. */
type Class = abstract new (...args: never[]) => unknown;

/** A node:test mock function (mock.fn or mock.method). */
interface MockFunction {
  readonly mock: { readonly calls: readonly { readonly arguments: readonly unknown[] }[] };
}
/** node:test mocks are proxies: `mock` is there to read, though `'mock' in fn` says otherwise. */
const isMock = (value: unknown): value is MockFunction => {
  if (typeof value !== 'function') return false;
  const context: unknown = Reflect.get(value, 'mock');
  return isObject(context) && Array.isArray(Reflect.get(context, 'calls'));
};

export interface AsyncMatchers {
  toBe(expected: unknown): Promise<void>;
  toEqual(expected: unknown): Promise<void>;
  toMatchObject(expected: unknown): Promise<void>;
  toBeUndefined(): Promise<void>;
  toBeInstanceOf(type: Class): Promise<void>;
  toThrow(expected?: RegExp | string | Class): Promise<void>;
}

export interface Matchers {
  readonly not: Matchers;
  /** The matchers for what a promise resolves to; failing if it rejects. */
  readonly resolves: AsyncMatchers;
  /** The matchers for what a promise rejects with; failing if it resolves. */
  readonly rejects: AsyncMatchers;
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toMatchObject(expected: unknown): void;
  toHaveLength(length: number): void;
  toMatch(pattern: RegExp | string): void;
  toContain(item: unknown): void;
  toContainEqual(item: unknown): void;
  toHaveProperty(key: string): void;
  toBeNull(): void;
  toBeNaN(): void;
  toBeUndefined(): void;
  toBeDefined(): void;
  toBeTruthy(): void;
  toBeFalsy(): void;
  toBeGreaterThan(n: number): void;
  toBeGreaterThanOrEqual(n: number): void;
  toBeLessThan(n: number): void;
  toBeLessThanOrEqual(n: number): void;
  toBeCloseTo(n: number, digits?: number): void;
  toBeInstanceOf(type: Class): void;
  toThrow(expected?: RegExp | string | Class): void;
  toHaveBeenCalled(): void;
  toHaveBeenCalledTimes(times: number): void;
  toHaveBeenCalledWith(...args: unknown[]): void;
}

/** Fail on a value of the wrong kind for a matcher, negated or not (as vitest does). */
function requireKind<T>(actual: unknown, matcher: string, kind: string, fits: (value: unknown) => value is T): T {
  if (!fits(actual)) throw new TypeError(`${matcher} needs ${kind}, got ${show(actual)}`);
  return actual;
}

const isString = (v: unknown): v is string => typeof v === 'string';
const isNumber = (v: unknown): v is number => typeof v === 'number';
const hasLength = (v: unknown): v is { length: number } => (typeof v === 'string' || isObject(v) || typeof v === 'function') && typeof Reflect.get(Object(v), 'length') === 'number';
const isSearchable = (v: unknown): v is string | readonly unknown[] => typeof v === 'string' || Array.isArray(v);
const isPresent = (v: unknown): v is object => v !== null && v !== undefined;
const isPromise = (v: unknown): v is PromiseLike<unknown> => (isObject(v) || typeof v === 'function') && typeof Reflect.get(Object(v), 'then') === 'function';

/** `thrownValue` is set for `.rejects`, where toThrow checks the reason itself instead of calling it. */
function matchers(actual: unknown, message: string | undefined, negated: boolean, thrownValue = false): Matchers {
  const prefix = message ? `${message}: ` : '';
  const check = (pass: boolean, describe: string, expected?: unknown) => {
    if (pass === negated) {
      throw new AssertionError({ message: `${prefix}expected ${show(actual)} ${negated ? 'not ' : ''}${describe}`, actual, expected, operator: describe });
    }
  };
  const calls = () => {
    if (!isMock(actual)) throw new TypeError(`${show(actual)} is not a mock function`);
    return actual.mock.calls;
  };
  const number = (matcher: string) => requireKind(actual, matcher, 'a number', isNumber);

  const settled = (kind: 'resolves' | 'rejects'): AsyncMatchers => {
    const run = async (apply: (m: Matchers) => void) => {
      const promise = requireKind(actual, `.${kind}`, 'a promise', isPromise);
      let value: unknown;
      let rejected = false;
      try {
        value = await promise;
      } catch (error) {
        rejected = true;
        value = error;
      }
      if (rejected !== (kind === 'rejects')) {
        const happened = rejected ? 'rejected with' : 'resolved to';
        throw new AssertionError({ message: `${prefix}expected the promise to ${kind === 'rejects' ? 'reject' : 'resolve'}, but it ${happened} ${show(value)}`, actual: value });
      }
      apply(matchers(value, message, negated, kind === 'rejects'));
    };
    return {
      toBe: (expected) => run((m) => m.toBe(expected)),
      toEqual: (expected) => run((m) => m.toEqual(expected)),
      toMatchObject: (expected) => run((m) => m.toMatchObject(expected)),
      toBeUndefined: () => run((m) => m.toBeUndefined()),
      toBeInstanceOf: (type) => run((m) => m.toBeInstanceOf(type)),
      toThrow: (expected) => run((m) => m.toThrow(expected)),
    };
  };

  return {
    get not() {
      return matchers(actual, message, !negated, thrownValue);
    },
    get resolves() {
      return settled('resolves');
    },
    get rejects() {
      return settled('rejects');
    },
    toBe: (expected) => check(Object.is(actual, expected), `to be ${show(expected)}`, expected),
    toEqual: (expected) => check(equals(actual, expected), `to equal ${show(expected)}`, expected),
    toMatchObject: (expected) => check(matchesObject(actual, expected), `to match ${show(expected)}`, expected),
    toHaveLength: (length) => check(requireKind(actual, 'toHaveLength', 'a length', hasLength).length === length, `to have length ${length}`, length),
    toMatch: (pattern) => {
      const text = requireKind(actual, 'toMatch', 'a string', isString);
      check(typeof pattern === 'string' ? text.includes(pattern) : text.search(pattern) !== -1, `to match ${String(pattern)}`, pattern);
    },
    toContain: (item) => {
      const within = requireKind(actual, 'toContain', 'a string or an array', isSearchable);
      check(typeof within === 'string' ? typeof item === 'string' && within.includes(item) : within.includes(item), `to contain ${show(item)}`, item);
    },
    toContainEqual: (item) => {
      const within = requireKind(actual, 'toContainEqual', 'an array', Array.isArray);
      check(within.some((v: unknown) => equals(v, item)), `to contain an item equal to ${show(item)}`, item);
    },
    toHaveProperty: (key) => check(key in Object(requireKind(actual, 'toHaveProperty', 'a value', isPresent)), `to have property ${key}`),
    toBeNull: () => check(actual === null, 'to be null'),
    toBeNaN: () => check(Number.isNaN(actual), 'to be NaN'),
    toBeUndefined: () => check(actual === undefined, 'to be undefined'),
    toBeDefined: () => check(actual !== undefined, 'to be defined'),
    toBeTruthy: () => check(Boolean(actual), 'to be truthy'),
    toBeFalsy: () => check(!actual, 'to be falsy'),
    toBeGreaterThan: (n) => check(number('toBeGreaterThan') > n, `to be greater than ${n}`),
    toBeGreaterThanOrEqual: (n) => check(number('toBeGreaterThanOrEqual') >= n, `to be at least ${n}`),
    toBeLessThan: (n) => check(number('toBeLessThan') < n, `to be less than ${n}`),
    toBeLessThanOrEqual: (n) => check(number('toBeLessThanOrEqual') <= n, `to be at most ${n}`),
    toBeCloseTo: (n, digits = 2) => {
      const value = number('toBeCloseTo');
      check(value === n || Math.abs(value - n) < 10 ** -digits / 2, `to be close to ${n} (${digits} digits)`, n);
    },
    toBeInstanceOf: (type) => check(actual instanceof type, `to be an instance of ${type.name}`),
    toThrow: (expected) => {
      let thrown: unknown = actual;
      let threw = thrownValue;
      if (!thrownValue) {
        if (typeof actual !== 'function') throw new TypeError('toThrow needs a function');
        try {
          actual();
        } catch (error) {
          threw = true;
          thrown = error;
        }
      }
      const text = isObject(thrown) && typeof thrown['message'] === 'string' ? thrown['message'] : String(thrown);
      const fits =
        expected === undefined ||
        (typeof expected === 'string' ? text.includes(expected) : typeof expected === 'function' ? thrown instanceof expected : text.search(expected) !== -1);
      const wanted = expected === undefined ? '' : ` ${typeof expected === 'function' ? expected.name : String(expected)}`;
      check(threw && fits, `to throw${wanted}${threw ? ` (threw ${show(text)})` : ''}`);
    },
    toHaveBeenCalled: () => check(calls().length > 0, 'to have been called'),
    toHaveBeenCalledTimes: (times) => check(calls().length === times, `to have been called ${times} times`),
    toHaveBeenCalledWith: (...args) => {
      const made = calls().map((c) => c.arguments);
      check(made.some((a) => equals(a, args)), `to have been called with ${show(args)} (calls: ${show(made)})`, args);
    },
  };
}

const isA = (actual: unknown, type: unknown): boolean => {
  if (type === String) return typeof actual === 'string' || actual instanceof String;
  if (type === Number) return typeof actual === 'number' || actual instanceof Number;
  if (type === Boolean) return typeof actual === 'boolean' || actual instanceof Boolean;
  if (type === Function) return typeof actual === 'function';
  if (type === Array) return Array.isArray(actual);
  if (type === Object) return isObject(actual);
  return typeof type === 'function' && actual instanceof type;
};

/** `expect(value).toBe(…)`; an optional message names what is being checked. */
export const expect = Object.assign((actual: unknown, message?: string): Matchers => matchers(actual, message, false), {
  any: (type: Class | StringConstructor | NumberConstructor | BooleanConstructor | FunctionConstructor) =>
    new Asymmetric(`Any<${type.name}>`, (actual) => isA(actual, type)),
  objectContaining: (expected: object) =>
    new Asymmetric(
      `ObjectContaining ${show(expected)}`,
      (actual) => isObject(actual) && Object.entries(expected).every(([k, v]) => k in actual && equals(actual[k], v)),
    ),
  arrayContaining: (expected: readonly unknown[]) =>
    new Asymmetric(`ArrayContaining ${show(expected)}`, (actual) => Array.isArray(actual) && expected.every((e) => actual.some((v: unknown) => equals(v, e)))),
  stringContaining: (part: string) => new Asymmetric(`StringContaining ${show(part)}`, (actual) => typeof actual === 'string' && actual.includes(part)),
  stringMatching: (pattern: RegExp | string) =>
    new Asymmetric(`StringMatching ${String(pattern)}`, (actual) => typeof actual === 'string' && actual.search(pattern) !== -1),
});
