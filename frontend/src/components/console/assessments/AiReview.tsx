'use client';
/**
 * The field app's photos of an assessment with the damage classifier's results: the combined suggestion ("Severe" /
 * "Not severe" with P(severe), the most likely class and the three probabilities, whether it reached the model's
 * confidence threshold, model version), a badge when the engineer overrode a confident suggestion, the engineer's GPS
 * fix, and each photo with an optional heatmap overlay. Photo links are signed by the API and relative to its base URL.
 * Shown in the review dialog; it is advice only and never changes what approval applies.
 */
import { useState } from 'react';
import access from '../access/access.module.css';
import { API_BASE } from '../session';
import { Badge, cx, ui } from '../ui';
import { useI18n } from '@/i18n/react';
import type { MessageKey } from '@/i18n/translate';
import { formatNumber, formatPercent, isolate } from '@/i18n/format';

export type AiPhoto = {
  id: string;
  url: string;
  heatmapUrl: string | null;
  width: number | null;
  height: number | null;
  ai: { label: string; confidence: number | null; probabilities?: Record<string, number> | null; modelVersion: string | null } | null;
};
export type AiFields = {
  photos?: AiPhoto[];
  aiLabel?: string | null;
  aiConfidence?: number | null;
  aiModelVersion?: string | null;
  aiOverridden?: boolean | null;
  aiProbabilities?: Record<string, number> | null;
  aiSevereProbability?: number | null;
  aiConfident?: boolean | null;
  capturedLat?: number | null;
  capturedLng?: number | null;
  capturedAccuracy?: number | null;
};

const CLASS_LABEL: Record<string, MessageKey> = { intact: 'access.ai.class.intact', partial: 'access.ai.class.partial', severe: 'access.ai.class.severe' };
const CLASSES = ['intact', 'partial', 'severe'] as const;
/** Bars on the damage scale: intact has no red, partial a light step, severe the strongest. */
const BAR: Record<string, string> = { intact: 'var(--color-border-strong)', partial: 'var(--damage-2)', severe: 'var(--damage-4)' };

export default function AiReview({ assessment }: { assessment: AiFields }) {
  const { t } = useI18n();
  const [heatmap, setHeatmap] = useState(false);
  const photos = assessment.photos ?? [];
  const label = (name: string) => (CLASS_LABEL[name] ? t(CLASS_LABEL[name]) : name);
  const percent = (value: number | null | undefined) => formatPercent(Math.round((value ?? 0) * 100));
  const scored = photos.filter((photo) => photo.ai).length;
  const hasHeatmap = photos.some((photo) => photo.heatmapUrl);
  const hasLocation = assessment.capturedLat != null && assessment.capturedLng != null;
  if (!photos.length && !assessment.aiLabel && !hasLocation) return null;
  const probabilities = assessment.aiProbabilities ?? null;
  const severeProbability = assessment.aiSevereProbability ?? probabilities?.severe ?? 0;
  // "Severe" when severe is the most likely class (the same rule as the field app).
  const severe = assessment.aiLabel === 'severe';

  return (
    <div className={access.aiReview}>
      {assessment.aiLabel ? (
        <section className={access.aiBox} aria-label={t('access.ai.title')}>
          <div className={access.aiHead}>
            <strong>{t('access.ai.title')}</strong>
            <span className={access.aiBadges}>
              <Badge tone={assessment.aiConfident ? 'info' : 'warning'}>{t(assessment.aiConfident ? 'access.ai.confident' : 'access.ai.needsJudgement')}</Badge>
              {assessment.aiOverridden === true && <Badge tone="warning">{t('access.ai.overridden')}</Badge>}
              {assessment.aiOverridden === false && <Badge tone="neutral">{t('access.ai.agreed')}</Badge>}
            </span>
          </div>
          <p className={access.aiValue}>
            <span className={access.aiSwatch} style={{ background: severe ? 'var(--damage-4)' : 'var(--color-border-strong)' }} aria-hidden="true" />
            {t(severe ? 'access.ai.severe' : 'access.ai.notSevere')}{' '}
            <span className={ui.muted}>{t('access.ai.severeProbability', { value: percent(severeProbability) })}</span>
          </p>
          <p>{t('access.ai.mostLikely', { label: label(assessment.aiLabel), value: percent(assessment.aiConfidence) })}</p>
          {probabilities && (
            <ul className={access.aiBars} aria-label={t('access.ai.probabilities')}>
              {CLASSES.map((name) => (
                <li key={name}>
                  <span>{label(name)}</span>
                  <span className={access.aiBar}>
                    <span style={{ inlineSize: `${Math.round((probabilities[name] ?? 0) * 100)}%`, background: BAR[name] }} />
                  </span>
                  <bdi dir="ltr">{percent(probabilities[name])}</bdi>
                </li>
              ))}
            </ul>
          )}
          <p className={ui.muted}>
            {t('access.ai.note', { count: formatNumber(scored) })}
            {assessment.aiModelVersion && (
              <>
                {' '}
                · <bdi dir="ltr">{t('access.ai.model', { version: assessment.aiModelVersion })}</bdi>
              </>
            )}
          </p>
        </section>
      ) : (
        photos.length > 0 && <p className={ui.muted}>{t('access.ai.noModel')}</p>
      )}

      {photos.length > 0 && (
        <div>
          <div className={access.aiHead}>
            <strong>{t('access.assessment.photosLabel')}</strong>
            {hasHeatmap && (
              <label className={access.toggle}>
                <input type="checkbox" checked={heatmap} onChange={(event) => setHeatmap(event.target.checked)} />
                {t('access.ai.heatmap')}
              </label>
            )}
          </div>
          <div className={access.aiPhotos}>
            {photos.map((photo, index) => (
              <figure key={photo.id} className={access.aiPhoto}>
                <a
                  href={`${API_BASE}${photo.url}`}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={t('access.ai.open', { index: index + 1 })}
                  className={access.aiFrame}
                  style={photo.width && photo.height ? { aspectRatio: `${photo.width} / ${photo.height}` } : undefined}
                >
                  <img src={`${API_BASE}${photo.url}`} alt={t('access.ai.photoAlt', { index: index + 1 })} loading="lazy" />
                  {photo.heatmapUrl && (
                    <img
                      src={`${API_BASE}${photo.heatmapUrl}`}
                      alt={t('access.ai.heatmapAlt', { index: index + 1 })}
                      className={cx(access.aiOverlay)}
                      data-visible={heatmap ? 'true' : 'false'}
                      loading="lazy"
                    />
                  )}
                </a>
                {photo.ai && <figcaption>{t('access.ai.photoResult', { label: label(photo.ai.label), value: percent(photo.ai.confidence) })}</figcaption>}
              </figure>
            ))}
          </div>
        </div>
      )}

      {hasLocation && (
        <p className={ui.muted}>
          {assessment.capturedAccuracy != null
            ? t('access.ai.captured', {
                latitude: isolate(formatNumber(assessment.capturedLat!, { maximumFractionDigits: 6 })),
                longitude: isolate(formatNumber(assessment.capturedLng!, { maximumFractionDigits: 6 })),
                accuracy: formatNumber(Math.round(assessment.capturedAccuracy)),
              })
            : t('access.ai.capturedNoAccuracy', {
                latitude: isolate(formatNumber(assessment.capturedLat!, { maximumFractionDigits: 6 })),
                longitude: isolate(formatNumber(assessment.capturedLng!, { maximumFractionDigits: 6 })),
              })}
        </p>
      )}
    </div>
  );
}
