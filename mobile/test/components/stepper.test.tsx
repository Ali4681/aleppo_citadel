/** The assessment step indicator in both languages (src/components/assess-stepper.tsx). */
import { screen } from '@testing-library/react-native';
import { STEPS, Stepper } from '@/components/assess-stepper';
import { translate } from '@/lib/i18n';
import { renderIn } from '../support/render';

describe.each(['ar', 'en'] as const)('Stepper (%s)', (language) => {
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) => translate(language, key, params);

  it('names the current step for screen readers, with Western digits', async () => {
    await renderIn(language, <Stepper index={1} saveState="idle" />);
    const label = `${t('assess.stepOf', { step: 2, total: STEPS.length })}: ${t('assess.steps.ai')}`;
    expect(screen.getByLabelText(label)).toBeTruthy();
    expect(label).not.toMatch(/[٠-٩]/);
  });

  it('shows the current step’s name only, and numbers for the steps still ahead', async () => {
    await renderIn(language, <Stepper index={1} saveState="idle" />);
    expect(screen.getByText(t('assess.steps.ai'))).toBeTruthy();
    expect(screen.queryByText(t('assess.steps.photos'))).toBeNull();
    expect(screen.queryByText('1')).toBeNull(); // done: a tick instead of the number
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
  });

  it('steps are laid out in source order, so the root direction decides the side (start = right in Arabic)', async () => {
    await renderIn(language, <Stepper index={0} saveState="idle" />);
    const numbers = screen.getAllByText(/^[1-4]$/).map((node) => node.props.children);
    expect(numbers).toEqual(['1', '2', '3', '4']); // the current step keeps its number beside its name
  });

  it.each([
    ['saving', 'assess.autosaving'],
    ['saved', 'assess.autosaved'],
  ] as const)('says when the draft is %s', async (state, key) => {
    await renderIn(language, <Stepper index={2} saveState={state} />);
    expect(screen.getByText(t(key))).toBeTruthy();
  });
});
