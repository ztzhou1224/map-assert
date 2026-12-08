import { expect } from 'vitest';
import * as checks from './checks.js';
import type { Comparison } from './types.js';

type Check = (received: unknown, ...args: any[]) => Comparison | Promise<Comparison>;
type Tail<F> = F extends (received: unknown, ...args: infer A) => unknown ? A : never;
type CheckName = Exclude<keyof typeof checks, 'oneOf'>;

/** Matchers resolve synchronously unless the adapter's snapshot is async — then `await` them. */
export type MapMatchers<R = unknown> = {
  [K in CheckName]: (...args: Tail<(typeof checks)[K]>) => R;
};

const { oneOf: _oneOf, ...matcherFns } = checks;

function wrap(name: string, fn: Check) {
  return function (this: { isNot: boolean }, received: unknown, ...args: unknown[]) {
    const isNot = this.isNot;
    const finish = (c: Comparison) => ({
      pass: c.pass,
      message: () => `expect(received).${isNot ? 'not.' : ''}${name}(…)\n\n${c.message}${isNot ? '\n(expected this not to hold)' : ''}`,
    });
    const out = fn(received, ...args);
    return out instanceof Promise ? out.then(finish) : finish(out);
  };
}

/** The matcher object, for `expect.extend()` on a non-global `expect`. */
export const matchers = Object.fromEntries(Object.entries(matcherFns).map(([name, fn]) => [name, wrap(name, fn as Check)]));

expect.extend(matchers);

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Assertion<T = any> extends MapMatchers<void | Promise<void>> {}
}
