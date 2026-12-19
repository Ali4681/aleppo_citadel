/** The AI suggestion card and chip (src/components/ai-suggestion.tsx). */
import { screen } from '@testing-library/react-native';
import { AiChip, SuggestionCard, aiSummary } from '@/components/ai-suggestion';
import type { Suggestion } from '@/lib/damage';
import { formatPercent, translate } from '@/lib/i18n';
import { renderIn } from '../support/render';

const suggestion = (extra: Partial<Suggestion> = {}): Suggestion => ({
  label: 'severe',
  confidence: 0.86,
  probabilities: { intact: 0.04, partial: 0.1, severe: 0.86 },
  severeProbability: 0.86,
  confident: true,
  photos: 2,
  modelVersion: 'damage-test-1',
  ...extra,
});

describe.each(['ar', 'en'] as const)('SuggestionCard (%s)', (language) => {
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) => translate(language, key, params);

  it('a confident "severe": headline, badge, the three probabilities and the model version', async () => {
    await renderIn(language, <SuggestionCard suggestion={suggestion()} />);
    expect(screen.getAllByText(t('assess.severe')).length).toBeGreaterThan(0);
    expect(screen.getByText(t('assess.confident'))).toBeTruthy();
    expect(screen.getAllByText(formatPercent(86)).length).toBeGreaterThanOrEqual(2); // the ring and the severe row
    expect(screen.getByText(formatPercent(10))).toBeTruthy();
    expect(screen.getByText(formatPercent(4))).toBeTruthy();
    expect(screen.getByText('damage-test-1')).toBeTruthy();
    expect(screen.queryByText(t('assess.needsJudgement'))).toBeNull();
  });

  it('below the threshold: "needs engineer judgement", with the confidence and the threshold the server uses', async () => {
    await renderIn(language, <SuggestionCard suggestion={suggestion({ label: 'partial', confidence: 0.55, confident: false })} threshold={0.7} />);
    expect(screen.getAllByText(t('assess.needsJudgement')).length).toBeGreaterThan(0);
    expect(screen.getByText(t('assess.needsJudgementBody', { value: formatPercent(55), threshold: formatPercent(70) }))).toBeTruthy();
    expect(screen.getByText(t('assess.notSevere'))).toBeTruthy();
  });

  it('compact: no probability bars and no model version', async () => {
    await renderIn(language, <SuggestionCard suggestion={suggestion()} compact />);
    expect(screen.queryByLabelText(t('assess.probabilities'))).toBeNull();
    expect(screen.queryByText('damage-test-1')).toBeNull();
  });

  it('the chip: waiting, severe with P(severe), not severe, needs judgement', async () => {
    await renderIn(language, <AiChip suggestion={null} waiting />);
    expect(screen.getByText(t('assess.aiWaiting'))).toBeTruthy();
    const tt = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) => translate(language, key, params);
    expect(aiSummary(suggestion(), tt)).toBe(t('assess.aiChipSevere', { value: formatPercent(86) }));
    expect(aiSummary(suggestion({ label: 'intact' }), tt)).toBe(t('assess.notSevere'));
    expect(aiSummary(suggestion({ confident: false }), tt)).toBe(t('assess.needsJudgement'));
  });
});
