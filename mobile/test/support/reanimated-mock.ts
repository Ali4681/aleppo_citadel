/**
 * A small stand-in for react-native-reanimated in tests: the APIs this app uses, with animations jumping straight to
 * their end value. (Reanimated 4.7's own mock still runs its native initialiser under jest-expo and throws.)
 */
import { createElement, forwardRef } from 'react';
import { View, Text, ScrollView, Image } from 'react-native';

type Shared<T> = { value: T; get: () => T; set: (next: T) => void; modify: (fn: (value: T) => T) => void };
export function makeMutable<T>(initial: T): Shared<T> {
  const shared = {
    value: initial,
    get: () => shared.value,
    set: (next: T) => {
      shared.value = next;
    },
    modify: (fn: (value: T) => T) => {
      shared.value = fn(shared.value);
    },
  };
  return shared;
}
export const useSharedValue = makeMutable;
export const useAnimatedStyle = (factory: () => object) => factory();
export const useAnimatedProps = (factory: () => object) => factory();
export const useDerivedValue = <T>(factory: () => T) => makeMutable(factory());
export const useReducedMotion = () => false;
export const useAnimatedRef = () => ({ current: null });
export const useAnimatedScrollHandler = () => () => undefined;

const end = <T>(value: T) => value;
export const withTiming = end;
export const withSpring = end;
export const withDelay = (_delay: number, value: unknown) => value;
export const withSequence = (...values: unknown[]) => values[values.length - 1];
export const withRepeat = (value: unknown) => value;
export const cancelAnimation = () => undefined;
export const runOnJS =
  <A extends unknown[]>(fn: (...args: A) => unknown) =>
  (...args: A) =>
    fn(...args);
export const runOnUI = runOnJS;

export function interpolate(value: number, input: number[], output: number[]) {
  if (value <= input[0]) return output[0];
  for (let i = 1; i < input.length; i++)
    if (value <= input[i]) return output[i - 1] + ((output[i] - output[i - 1]) * (value - input[i - 1])) / (input[i] - input[i - 1]);
  return output[output.length - 1];
}
export const Extrapolation = { CLAMP: 'clamp', EXTEND: 'extend', IDENTITY: 'identity' };

const identity = (t: number) => t;
const factory = () => identity;
export const Easing = {
  linear: identity,
  quad: identity,
  cubic: identity,
  ease: identity,
  in: factory,
  out: factory,
  inOut: factory,
  bezier: factory,
};
export const ReduceMotion = { System: 'system', Always: 'always', Never: 'never' };

/** Entering/exiting animations and keyframes: chainable no-ops. */
class Builder {
  duration() {
    return this;
  }
  delay() {
    return this;
  }
  easing() {
    return this;
  }
  reduceMotion() {
    return this;
  }
  withCallback() {
    return this;
  }
}
export class Keyframe extends Builder {
  constructor(_definition?: unknown) {
    super();
  }
}
export const FadeIn = new Builder(),
  FadeOut = new Builder(),
  LinearTransition = new Builder();

const animated = <P extends object>(Component: React.ComponentType<P>) =>
  forwardRef<unknown, P & { entering?: unknown; exiting?: unknown; layout?: unknown }>(function AnimatedComponent(
    { entering: _entering, exiting: _exiting, layout: _layout, ...props },
    ref,
  ) {
    return createElement(Component as React.ComponentType<object>, { ...props, ref });
  });
const Animated = { View: animated(View), Text: animated(Text), ScrollView: animated(ScrollView), Image: animated(Image), createAnimatedComponent: animated };
export const createAnimatedComponent = animated;
export default Animated;
