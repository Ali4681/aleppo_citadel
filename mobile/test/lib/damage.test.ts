/** AI result mapping (src/lib/damage.ts), checked against the backend's own classes (backend/src/ai/damage-classes.ts). */
import * as backend from '../../../backend/src/ai/damage-classes';
import { AI_CLASSES, DEFAULT_THRESHOLD, LEVELS, PRESELECT, aiClassOf, combine, defaultsFor, levelOf, suggestionFromServer } from '@/lib/damage';

describe('the same classes as the server', () => {
  it('class names, pre-selected percentages and the default threshold', () => {
    expect([...AI_CLASSES]).toEqual([...backend.DAMAGE_CLASSES]);
    expect(PRESELECT).toEqual(backend.PRESELECT_PERCENT);
    expect(DEFAULT_THRESHOLD).toBe(backend.DEFAULT_CONFIDENCE_THRESHOLD);
  });

  it('maps every percentage to the same class', () => {
    for (let percent = 0; percent <= 100; percent++) expect(aiClassOf(percent)).toBe(backend.damageClass(percent));
  });

  it('combines photos like the server: averaged probabilities, top class, confidence against the threshold', () => {
    const photos = [
      { label: 'severe', confidence: 0.7, probabilities: { intact: 0.1, partial: 0.2, severe: 0.7 } },
      { label: 'partial', confidence: 0.6, probabilities: { intact: 0.1, partial: 0.6, severe: 0.3 } },
    ];
    const phone = combine(photos, 0.5)!;
    expect(phone.label).toBe('severe');
    expect(phone.probabilities.severe).toBeCloseTo(0.5);
    expect(phone.probabilities.partial).toBeCloseTo(0.4);
    expect(phone.confident).toBe(true);
    expect(combine(photos, 0.8)!.confident).toBe(false);
    expect(phone.photos).toBe(2);
  });
});

describe('suggestions', () => {
  it('none without probabilities', () => {
    expect(combine([])).toBeNull();
    expect(combine([null, undefined, { label: 'severe', confidence: 0.9 }])).toBeNull();
  });

  it('joins distinct model versions', () => {
    const p = { intact: 0.8, partial: 0.1, severe: 0.1 };
    expect(
      combine([
        { label: 'intact', confidence: 0.8, probabilities: p, modelVersion: 'v1' },
        { label: 'intact', confidence: 0.8, probabilities: p, modelVersion: 'v1' },
      ])!.modelVersion,
    ).toBe('v1');
  });

  it('reads the server’s stored suggestion, trusting its confidence decision', () => {
    const server = {
      aiLabel: 'partial',
      aiConfidence: 0.55,
      aiProbabilities: { intact: 0.2, partial: 0.55, severe: 0.25 },
      aiSevereProbability: 0.25,
      aiConfident: true,
      aiModelVersion: 'damage-1',
    };
    const suggestion = suggestionFromServer(server, 3)!;
    expect(suggestion).toMatchObject({ label: 'partial', confidence: 0.55, severeProbability: 0.25, confident: true, photos: 3, modelVersion: 'damage-1' });
    expect(suggestionFromServer({ ...server, aiConfident: null }, 3)!.confident).toBe(false);
    expect(suggestionFromServer({ ...server, aiLabel: 'unknown' }, 3)).toBeNull();
    expect(suggestionFromServer({ ...server, aiLabel: null }, 3)).toBeNull();
  });

  it('an older server row without probabilities still gives a suggestion', () => {
    const suggestion = suggestionFromServer({ aiLabel: 'severe', aiConfidence: 0.9, aiModelVersion: null }, 1)!;
    expect(suggestion.probabilities).toEqual({ intact: 0, partial: 0, severe: 0.9 });
    expect(suggestion.confident).toBe(true);
  });
});

describe('damage levels', () => {
  it('cover 0-100 once each, and each level’s pick value is inside it', () => {
    for (let percent = 0; percent <= 100; percent++) expect(LEVELS.filter((level) => percent >= level.min && percent <= level.max)).toHaveLength(1);
    for (const level of LEVELS) expect(levelOf(level.value).key).toBe(level.key);
  });

  it('suggest a condition and status', () => {
    expect(defaultsFor(0)).toEqual({ condition: 'GOOD', status: 'ACTIVE' });
    expect(defaultsFor(24)).toEqual({ condition: 'FAIR', status: 'DAMAGED' });
    expect(defaultsFor(25)).toEqual({ condition: 'POOR', status: 'DAMAGED' });
    expect(defaultsFor(99)).toEqual({ condition: 'CRITICAL', status: 'DAMAGED' });
    expect(defaultsFor(100)).toEqual({ condition: 'CRITICAL', status: 'DESTROYED' });
  });
});
