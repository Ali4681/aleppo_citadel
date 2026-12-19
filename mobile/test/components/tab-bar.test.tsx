/** The floating tab bar (src/components/tab-bar.tsx): direction, badges, the settings dot and tab presses. */
import type { ComponentProps } from 'react';
import { fireEvent, screen } from '@testing-library/react-native';
import { translate } from '@/lib/i18n';
import { flat, renderIn } from '../support/render';

let mockCounts = { drafts: 0, pending: 0, rejected: 0 };
let mockOnline = true;
jest.mock('@/lib/hooks', () => ({ useWorkCounts: () => mockCounts }));
jest.mock('@/components/sync-manager', () => ({ useOnline: () => mockOnline }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

// Imported after the mocks.
import { FloatingTabBar } from '@/components/tab-bar';

const ROUTES = ['index', 'buildings', 'assessments', 'settings'];
function props(index = 0, prevent = false) {
  const emitter = { emit: jest.fn(() => ({ defaultPrevented: prevent })) };
  const navigateToTab = jest.fn();
  const state = { index, routes: ROUTES.map((name) => ({ key: `${name}-key`, name })) };
  const descriptors = Object.fromEntries(ROUTES.map((name) => [`${name}-key`, { options: { title: `Tab ${name}` } }]));
  return { emitter, navigateToTab, value: { state, descriptors, emitter, navigateToTab } as unknown as ComponentProps<typeof FloatingTabBar> };
}

beforeEach(() => {
  mockCounts = { drafts: 0, pending: 0, rejected: 0 };
  mockOnline = true;
});

it.each([
  ['ar', 'rtl'],
  ['en', 'ltr'],
] as const)('lays out in the reading direction (%s → %s)', async (language, direction) => {
  const { value } = props();
  await renderIn(language, <FloatingTabBar {...value} />);
  const wrapper = screen.toJSON() as unknown as { props: { style: unknown } };
  expect(flat(wrapper.props.style).direction).toBe(direction);
  expect(screen.getByLabelText(translate(language, 'home.newAssessment'))).toBeTruthy();
});

it('pressing another tab navigates there; pressing the current tab does not', async () => {
  const first = props(0);
  await renderIn('en', <FloatingTabBar {...first.value} />);
  await fireEvent.press(screen.getByText('Tab buildings'));
  expect(first.emitter.emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'buildings-key', canPreventDefault: true });
  expect(first.navigateToTab).toHaveBeenCalledWith('buildings-key');
  await fireEvent.press(screen.getByText('Tab index'));
  expect(first.navigateToTab).toHaveBeenCalledTimes(1);
});

it('a tab press a screen prevents does not navigate', async () => {
  const prevented = props(0, true);
  await renderIn('en', <FloatingTabBar {...prevented.value} />);
  await fireEvent.press(screen.getByText('Tab settings'));
  expect(prevented.navigateToTab).not.toHaveBeenCalled();
});

it.each([
  [{ drafts: 2, pending: 1, rejected: 1 }, '4'],
  [{ drafts: 120, pending: 0, rejected: 0 }, '99+'],
])('My assessments counts drafts, waiting and rejected (%o → %s)', async (counts, shown) => {
  mockCounts = counts;
  await renderIn('en', <FloatingTabBar {...props().value} />);
  expect(screen.getByText(shown)).toBeTruthy();
});
