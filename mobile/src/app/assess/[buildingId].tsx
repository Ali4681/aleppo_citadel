/**
 * The assessment flow: Photos → AI suggestion → Damage → Review. Everything is written to the phone as it is entered
 * (SQLite + photo files), so nothing is lost if the app closes; "Save draft" / "Submit" queue it for sync. The GPS fix
 * and time are recorded when the flow opens. ?localId= continues a local draft or a rejected assessment.
 *
 * Step 3 stays fast: the form lives in state + refs, every field is a memoised component with stable callbacks (a
 * tap re-renders only the field it changes), edits are written 500 ms after the last change, and the AI
 * pre-selection runs once per AI result.
 *
 * A draft reopened after its photos synced shows the AI result the server stored then (no new analysis, works
 * offline); it pre-selects a level only when confident and no level was chosen. Changing the photos runs it again.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import {
  Camera,
  Check,
  CircleAlert,
  CloudOff,
  FilePen,
  HardHat,
  ImageOff,
  ImagePlus,
  Images,
  MapPin,
  MessageSquareWarning,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Trash2,
  X,
  BotOff,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { PhotoResults, SuggestionCard } from '@/components/ai-suggestion';
import { STEPS, Stepper } from '@/components/assess-stepper';
import { EstimateCard, type EstimateState } from '@/components/estimate-card';
import { buildingName } from '@/components/building-card';
import { useOverlay } from '@/components/overlays';
import { openSystemSettings, usePermissionGate } from '@/components/permissions';
import {
  Badge,
  Banner,
  Button,
  Card,
  Chip,
  DamageChip,
  DamageMeter,
  EmptyState,
  Field,
  haptic,
  Icon,
  IconButton,
  IconTile,
  KeyValue,
  LEVEL_STEP,
  Press,
  ProgressBar,
  Row,
  Screen,
  Segmented,
  Skeleton,
  StepActions,
  Txt,
  TopBar,
} from '@/components/ui';
import { apiUrl, ApiError, linkStale } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { currentFix, pickPhotos, takePhoto } from '@/lib/capture';
import { useDataVersion } from '@/lib/db';
import { aiClassOf, defaultsFor, LEVELS, levelOf, PRESELECT, STATUSES, type LevelKey, type Suggestion } from '@/lib/damage';
import { friendlyError, type Friendly } from '@/lib/errors';
import { formatPercent, toLatinDigits } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import {
  createAssessment,
  deleteAssessment,
  getBuilding,
  keptPhotos,
  loadAssessment,
  rejectedPhotos,
  removePhoto,
  updateAssessment,
  type AssessmentPatch,
  type LocalAssessment,
  type LocalPhoto,
} from '@/lib/store';
import { checkServer } from '@/lib/reachability';
import { analysePhotos, cachedAiStatus, discardAssessment, NOT_A_BUILDING, previewEstimate, refreshAiStatus, refreshPhotoLinks, syncNow } from '@/lib/sync';
import { DAMAGE_COLORS, elevation, MEDIA, ON_DAMAGE, radius, space, SWATCH_EDGE } from '@/lib/theme';

const MAX_PHOTOS = 6;
type Step = (typeof STEPS)[number];
type AiPhase =
  | { kind: 'idle' }
  | { kind: 'running'; done: number; total: number }
  | { kind: 'done'; suggestion: Suggestion | null }
  | { kind: 'offline' }
  | { kind: 'noModel' }
  | { kind: 'failed'; error: Friendly }
  | { kind: 'cancelled' };
const NOTE_CHIPS = ['cracks', 'roof', 'collapse', 'fire', 'columns', 'unsafe'] as const;
const CONDITION_SCALE = ['GOOD', 'FAIR', 'POOR', 'CRITICAL'] as const;
const STATUS_CHOICES = STATUSES.filter((value) => value !== 'UNKNOWN');
/** Edits are written to the phone this long after the last change. */
const SAVE_DELAY_MS = 500;
type Form = Pick<LocalAssessment, 'damagePercent' | 'condition' | 'status' | 'levels'>;
const EMPTY_FORM: Form = { damagePercent: null, condition: null, status: null, levels: null };
type Message = { tone: 'danger' | 'warning' | 'info'; text: string } | null;

export default function Assess() {
  const params = useLocalSearchParams<{ buildingId: string; localId?: string }>();
  const { t, colors, language } = useSettings();
  const { user } = useAuth();
  const { dialog, sheet, toast } = useOverlay();
  const gate = usePermissionGate();
  const version = useDataVersion('assessments');
  const [localId, setLocalId] = useState<string | null>(params.localId ?? null);
  const [assessment, setAssessment] = useState<LocalAssessment | null | undefined>(undefined);
  const [step, setStep] = useState<Step>('photos');
  const [ai, setAi] = useState<AiPhase>({ kind: 'idle' });
  const [threshold, setThreshold] = useState<number | undefined>(undefined);
  const [preselected, setPreselected] = useState(false);
  /** The AI step shows the result stored when the photos synced (not a new analysis). */
  const [aiFromSync, setAiFromSync] = useState(false);
  // The damage fields and notes live here while the engineer edits (a tap updates the screen at once) and are
  // written to the phone 500 ms after the last change. The screen never reads them back from the database.
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const formRef = useRef<Form>(EMPTY_FORM);
  const [notes, setNotes] = useState('');
  const notesRef = useRef('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState<'draft' | 'submit' | null>(null);
  /** The building's floor count on record: the optional floors field is offered only when it is null. */
  const [buildingLevels, setBuildingLevels] = useState<number | null | undefined>(undefined);
  const [estimate, setEstimate] = useState<EstimateState>({ kind: 'loading' });
  /** Autosave indicator only. */
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const started = useRef(false);

  // Open: continue the given assessment, or start one for the building (from the offline cache).
  useEffect(() => {
    if (!user || started.current) return;
    started.current = true;
    void (async () => {
      let id = params.localId ?? null;
      void getBuilding(user.id, params.buildingId)
        .then((cached) => setBuildingLevels(cached?.levels ?? null))
        .catch(() => setBuildingLevels(null));
      if (!id) {
        const building = await getBuilding(user.id, params.buildingId);
        if (!building) {
          setAssessment(null);
          return;
        }
        id = await createAssessment(user.id, {
          id: building.id,
          name: building.name,
          nameAr: building.nameAr,
          externalId: building.externalId,
          district: building.district,
          pendingReview: building.pendingReview,
        });
        setLocalId(id);
      }
      const opened = await loadAssessment(id);
      setAssessment(opened);
      if (!opened) return;
      const seeded: Form = { damagePercent: opened.damagePercent, condition: opened.condition, status: opened.status, levels: opened.levels };
      formRef.current = seeded;
      setForm(seeded);
      notesRef.current = opened.notes ?? '';
      setNotes(notesRef.current);
      const hasPhotos = keptPhotos(opened.photos).length > 0;
      // The server's result for these exact photos (none waiting to upload) is used as is.
      const unsent = keptPhotos(opened.photos).some((photo) => !photo.serverId && !photo.remote);
      // A photo the building gate refused opens the flow on the photos step, where it can be retaken.
      const flaggedOnOpen = rejectedPhotos(opened.photos).length > 0;
      if (opened.ai && hasPhotos && !unsent) {
        setAi({ kind: 'done', suggestion: opened.ai });
        setAiFromSync(true);
        void cachedAiStatus().then((status) => {
          if (status) setThreshold((current) => current ?? status.confidenceThreshold);
        });
      }
      if (flaggedOnOpen) setStep('photos');
      else if (hasPhotos && opened.damagePercent != null) setStep('damage');
      else if (hasPhotos && opened.ai && !unsent) setStep('ai');
      setLocating(true);
      // Our own explanation first; the system asks only after "Continue" (and never again once answered).
      const fix = (await gate('location')) ? await currentFix() : null;
      setLocating(false);
      if (fix) await updateAssessment(id, { lat: fix.latitude, lng: fix.longitude, accuracy: fix.accuracy, capturedAt: fix.capturedAt }, false);
      else if (!opened.capturedAt) await updateAssessment(id, { capturedAt: new Date().toISOString() }, false);
    })();
  }, [user, params.buildingId, params.localId, gate]);

  // Re-read when assessments change (photos added, AI and sync results). Form fields are not taken from it.
  useEffect(() => {
    if (!localId) return;
    let alive = true;
    void loadAssessment(localId).then((value) => {
      if (alive && value) setAssessment(value);
    });
    return () => {
      alive = false;
    };
  }, [localId, version]);

  // A reopened draft shows the AI step from the stored result: its signed photo/heatmap links may have expired since.
  const staleLinks = Boolean(assessment?.photos.some((photo) => !photo.deleted && (linkStale(photo.heatmapUrl) || (photo.remote && linkStale(photo.uri)))));
  const renewed = useRef(false);
  useEffect(() => {
    if (!staleLinks || !localId || renewed.current) return;
    renewed.current = true;
    void refreshPhotoLinks(localId).catch(() => undefined);
  }, [staleLinks, localId]);

  /* ---------- saving edits (debounced) ---------- */

  const pending = useRef<AssessmentPatch>({});
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(async () => {
    if (!localId) return;
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length) {
      await updateAssessment(localId, patch);
      setSaveState('saved');
    }
  }, [localId]);
  const persist = useCallback(
    (patch: AssessmentPatch) => {
      Object.assign(pending.current, patch);
      setSaveState('saving');
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        void flush();
      }, SAVE_DELAY_MS);
    },
    [flush],
  );
  const cancelPending = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    pending.current = {};
  }, []);
  // Leaving the screen, or the app going to the background (it may be closed there), writes whatever is waiting.
  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void flush();
    });
    return () => sub.remove();
  }, [flush]);

  const edit = useCallback(
    (patch: Partial<Form>) => {
      const nextForm = { ...formRef.current, ...patch };
      formRef.current = nextForm;
      setForm(nextForm);
      persist(patch);
    },
    [persist],
  );

  /** Shown on the photos step: the kept photos and the ones the building gate refused (flagged, not part of it). */
  const photos = assessment?.photos.filter((photo) => !photo.deleted) ?? [];
  const kept = keptPhotos(photos);
  const flagged = rejectedPhotos(photos);
  const index = STEPS.indexOf(step);
  const rejected = assessment?.serverStatus === 'REJECTED';
  const otherPending = Boolean(
    assessment?.building.pendingReview && !assessment.building.pendingReview.mine && assessment.building.pendingReview.id !== assessment.serverId,
  );
  const suggestion = ai.kind === 'done' ? ai.suggestion : (assessment?.ai ?? null);
  const name = assessment ? buildingName(assessment.building, language, t('common.unnamed')) : '';

  /* ---------- leaving ---------- */

  const leave = useCallback(() => {
    if (!assessment || !user) {
      router.back();
      return;
    }
    const empty = !photos.length && form.damagePercent == null && !notes.trim() && !assessment.serverId;
    const discard = () => {
      cancelPending();
      return rejected ? deleteAssessment(assessment.localId) : discardAssessment(user.id, assessment);
    };
    if (empty) {
      cancelPending();
      void discardAssessment(user.id, assessment)
        .catch(() => undefined)
        .finally(() => router.back());
      return;
    }
    void dialog({
      title: t('assess.leaveTitle', { name }),
      message: t('assess.leaveBody'),
      icon: FilePen,
      tone: 'neutral',
      actions: [
        { id: 'keep', label: t('assess.keepDraft'), variant: 'primary' },
        { id: 'discard', label: t('assess.discardAssessment'), variant: 'destructive' },
        { id: 'cancel', label: t('assess.continueEditing'), variant: 'cancel' },
      ],
    }).then((choice) => {
      if (choice === 'keep') router.back();
      else if (choice === 'discard')
        void discard()
          .catch(() => undefined)
          .finally(() => router.back());
    });
  }, [assessment, user, photos.length, rejected, t, form.damagePercent, notes, cancelPending, dialog, name]);

  /* ---------- photos ---------- */

  const addPhotos = async (source: 'camera' | 'gallery') => {
    if (!localId) return;
    const left = MAX_PHOTOS - kept.length;
    if (left <= 0) {
      setMessage({ tone: 'warning', text: t('assess.maxPhotos', { max: MAX_PHOTOS }) });
      return;
    }
    setMessage(null);
    if (!(await gate(source))) return;
    setPhotoBusy(true);
    const result = source === 'camera' ? await takePhoto(localId) : await pickPhotos(localId, left);
    setPhotoBusy(false);
    if ('denied' in result) {
      haptic.warning();
      toast({
        tone: 'warning',
        message: t(source === 'camera' ? 'assess.cameraDenied' : 'assess.galleryDenied'),
        action: { label: t('common.openSettings'), onPress: openSystemSettings },
      });
    } else if ('failed' in result) {
      toast({ tone: 'danger', message: t('assess.photoFailed'), action: { label: t('common.retry'), onPress: () => void addPhotos(source) } });
    } else if (result.added) {
      haptic.success();
      resetAi();
    }
  };

  const chooseSource = async () => {
    const choice = await sheet({
      icon: ImagePlus,
      tone: 'accent',
      title: t('assess.addPhotoTitle'),
      message: t('assess.photoCount', { count: kept.length, max: MAX_PHOTOS }),
      options: [
        { id: 'camera', label: t('assess.camera'), description: t('assess.cameraHint'), icon: Camera },
        { id: 'gallery', label: t('assess.gallery'), description: t('assess.galleryHint'), icon: Images, tone: 'neutral' },
      ],
      cancelLabel: t('common.cancel'),
    });
    if (choice === 'camera' || choice === 'gallery') void addPhotos(choice);
  };

  const askRemovePhoto = async (photo: LocalPhoto, position: number) => {
    const choice = await dialog({
      title: t('assess.removePhotoTitle', { index: position }),
      message: t('assess.removePhotoBody'),
      icon: Trash2,
      tone: 'danger',
      actions: [
        { id: 'cancel', label: t('common.cancel'), variant: 'cancel' },
        { id: 'remove', label: t('assess.removePhotoConfirm'), variant: 'destructive' },
      ],
    });
    if (choice === 'remove') {
      haptic.tap();
      void removePhoto(photo).then(resetAi);
    }
  };

  /**
   * Removing a refused photo puts an assessment that sync held back ("Needs attention") back to a draft being edited:
   * leaving with "Keep draft" then keeps a draft, and Save / Submit queue it again.
   */
  const removeRejected = async (photo: LocalPhoto) => {
    await removePhoto(photo);
    if (localId && assessment?.syncState === 'blocked' && assessment.lastError === NOT_A_BUILDING)
      await updateAssessment(localId, { syncState: 'editing', lastError: null }, false);
  };
  /** A photo the building gate refused: removed from the phone, then the camera opens for a new one. */
  const retakePhoto = async (photo: LocalPhoto) => {
    haptic.tap();
    setMessage(null);
    await removeRejected(photo);
    resetAi();
    void addPhotos('camera');
  };
  const dropRejected = (photo: LocalPhoto) => {
    haptic.tap();
    void removeRejected(photo);
  };

  /* ---------- AI ---------- */

  /**
   * "Offline" is shown only when the reachability check fails: before starting, or again right after a request got
   * no answer (the connection dropped midway). Every other failure (an HTTP error, a timeout while the server is
   * reachable, a request the phone could not send) is shown as an error with its status and a Retry button.
   * Each run has a number; a run that was superseded (photos changed, Retry, Cancel) does not overwrite the newer state.
   */
  const aiRun = useRef(0);
  const preselectedRun = useRef<number | null>(null);
  const resetAi = useCallback(() => {
    aiRun.current += 1;
    setAi({ kind: 'idle' });
    setAiFromSync(false);
  }, []);
  const cancelAi = useCallback(() => {
    aiRun.current += 1;
    setAi({ kind: 'cancelled' });
    setAiFromSync(false);
    haptic.tap();
  }, []);
  const runAi = useCallback(async () => {
    if (!localId) return;
    const run = ++aiRun.current;
    setAiFromSync(false);
    const show = (phase: AiPhase) => {
      if (run === aiRun.current) setAi(phase);
    };
    const failure = async (error: unknown): Promise<AiPhase> => {
      if (error instanceof ApiError && error.network && !(await checkServer())) return { kind: 'offline' };
      return { kind: 'failed', error: friendlyError(error) };
    };
    show({ kind: 'running', done: 0, total: 0 });
    // Ask our server directly rather than trusting the last known state.
    if (!(await checkServer())) {
      show({ kind: 'offline' });
      return;
    }
    try {
      const status = await refreshAiStatus();
      if (run !== aiRun.current) return;
      setThreshold(status.confidenceThreshold);
      if (!status.available) {
        show({ kind: 'noModel' });
        return;
      }
      // Creates the assessment on the server first if needed, uploads the photos (the server classifies each one).
      const result = await analysePhotos(localId, (done, total) => show({ kind: 'running', done, total }));
      if (run !== aiRun.current) return;
      // Photos the building gate refused are flagged on the photos step and left out of the suggestion.
      const refused = rejectedPhotos(result.assessment.photos).length;
      if (result.kept === 0) {
        show({ kind: 'idle' });
        setStep('photos');
        setMessage({ tone: 'danger', text: t('gate.noneKept') });
        haptic.warning();
        return;
      }
      show({ kind: 'done', suggestion: result.suggestion });
      if (refused > 0) {
        setMessage({ tone: 'warning', text: t('gate.leftOut', { count: refused }) });
        haptic.warning();
      } else haptic.success();
    } catch (error) {
      show(await failure(error));
    }
  }, [localId, t]);

  const back = useCallback(() => {
    if (index === 0) {
      leave();
      return;
    }
    haptic.tap();
    const target = STEPS[index - 1];
    // A resumed draft opens on the damage step: going back to the AI step fetches the suggestion then.
    if (target === 'ai' && ai.kind === 'idle') void runAi();
    setStep(target);
  }, [index, leave, ai.kind, runAi]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  }, [back]);

  /* ---------- damage ---------- */

  // Stable handlers (they read the latest values from refs), so the memoised fields below re-render only when
  // their own value changes.
  const stepPercent = useCallback(
    (delta: number) => {
      edit({ damagePercent: Math.max(0, Math.min(100, Math.round((formRef.current.damagePercent ?? 0) + delta))) });
      setPreselected(false);
    },
    [edit],
  );
  const pickLevel = useCallback(
    (value: number) => {
      const defaults = defaultsFor(value);
      edit({ damagePercent: value, condition: defaults.condition, status: defaults.status });
      setPreselected(false);
    },
    [edit],
  );
  const pickCondition = useCallback((value: string) => edit({ condition: value }), [edit]);
  const pickStatus = useCallback((value: string) => edit({ status: value }), [edit]);
  const changeLevels = useCallback((value: number | null) => edit({ levels: value }), [edit]);

  /* ---------- estimate (review step) ---------- */

  // Calculated by the server with the values on the phone now; offline it is calculated when the assessment syncs.
  const estimateRun = useRef(0);
  const runEstimate = useCallback(async () => {
    if (!localId) return;
    const run = ++estimateRun.current;
    const show = (state: EstimateState) => {
      if (run === estimateRun.current) setEstimate(state);
    };
    show({ kind: 'loading' });
    if (!(await checkServer())) {
      show({ kind: 'offline' });
      return;
    }
    try {
      show({ kind: 'result', result: await previewEstimate(localId, { damagePercent: formRef.current.damagePercent, levels: formRef.current.levels }) });
    } catch (error) {
      if (error instanceof ApiError && error.network && !(await checkServer())) show({ kind: 'offline' });
      else show({ kind: 'failed' });
    }
  }, [localId]);
  useEffect(() => {
    if (step === 'review') void runEstimate();
  }, [step, runEstimate]);
  const changeNotes = useCallback(
    (text: string) => {
      notesRef.current = text;
      setNotes(text);
      persist({ notes: text });
    },
    [persist],
  );
  const toggleNote = useCallback(
    (text: string) => {
      const parts = notesRef.current.split(/\s*[·\n]\s*/).filter(Boolean);
      changeNotes((parts.includes(text) ? parts.filter((part) => part !== text) : [...parts, text]).join(' · '));
    },
    [changeNotes],
  );

  /* ---------- steps ---------- */

  const next = () => {
    setMessage(null);
    if (step === 'photos' && !kept.length) {
      setMessage({ tone: 'warning', text: t(flagged.length ? 'gate.noneKept' : 'assess.needPhoto') });
      haptic.warning();
      return;
    }
    // Pre-select only a confident suggestion, once per AI result, and never over a level the engineer chose.
    if (step === 'ai' && formRef.current.damagePercent == null && suggestion?.confident && preselectedRun.current !== aiRun.current) {
      preselectedRun.current = aiRun.current;
      const value = PRESELECT[suggestion.label];
      const defaults = defaultsFor(value);
      edit({ damagePercent: value, condition: formRef.current.condition ?? defaults.condition, status: formRef.current.status ?? defaults.status });
      setPreselected(true);
    }
    if (step === 'damage' && form.damagePercent == null) {
      setMessage({ tone: 'warning', text: t('assess.needDamage') });
      haptic.warning();
      return;
    }
    haptic.tap();
    const target = STEPS[Math.min(index + 1, STEPS.length - 1)];
    // The AI step runs (again) after the photos changed; otherwise the earlier result stays.
    if (target === 'ai' && ai.kind !== 'done' && ai.kind !== 'running') void runAi();
    setStep(target);
  };

  const save = async (intent: 'draft' | 'submit') => {
    if (!assessment || !localId || !user) return;
    if (!kept.length) {
      setStep('photos');
      setMessage({ tone: 'warning', text: t('assess.needPhoto') });
      return;
    }
    if (intent === 'submit' && flagged.length) {
      setStep('photos');
      setMessage({ tone: 'danger', text: t('gate.submitBlocked') });
      haptic.warning();
      return;
    }
    if (intent === 'submit' && form.damagePercent == null) {
      setStep('damage');
      setMessage({ tone: 'warning', text: t('assess.needDamage') });
      return;
    }
    setSaving(intent);
    const finalIntent = intent === 'submit' && otherPending ? 'draft' : intent;
    // One write with everything (what was waiting for the debounce included).
    cancelPending();
    await updateAssessment(localId, {
      ...formRef.current,
      notes: notesRef.current,
      intent: finalIntent,
      syncState: 'pending',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: null,
    });
    haptic.success();
    void syncNow(user.id);
    setSaving(null);
    // Back to the tabs (pops the picker and this screen), then to My assessments with a "saved" note.
    router.dismissAll();
    router.navigate({ pathname: '/assessments', params: { tab: finalIntent === 'submit' ? 'pending' : 'drafts', saved: finalIntent, at: String(Date.now()) } });
  };

  /* ---------- render ---------- */

  const title = t(rejected || params.localId ? 'assess.editTitle' : 'assess.title');
  if (assessment === undefined)
    return (
      <Screen header={<TopBar title={t('assess.title')} onBack={() => router.back()} />}>
        <View style={{ gap: space.s3, paddingTop: space.s2 }} accessibilityLabel={t('assess.creating')}>
          <Skeleton height={8} />
          <Skeleton height={220} radius={radius.lg} />
          <Skeleton height={56} radius={radius.md} />
        </View>
      </Screen>
    );
  if (assessment === null)
    return (
      <Screen header={<TopBar title={t('assess.title')} onBack={() => router.back()} />}>
        <EmptyState
          icon={CircleAlert}
          title={t('assess.loadFailed')}
          body={t('building.notFound')}
          action={<Button variant="secondary" label={t('common.back')} onPress={() => router.back()} />}
        />
      </Screen>
    );

  const level = form.damagePercent != null ? levelOf(form.damagePercent) : null;
  const agreement = suggestion?.confident && form.damagePercent != null ? aiClassOf(form.damagePercent) === suggestion.label : null;

  // Back sits on the start side and Next / Submit on the end side (StepActions follows the language). The first
  // step has no Back in the footer: closing the flow is the top bar's job.
  const hasBack = index > 0;
  const footer =
    step === 'review' ? (
      <View style={{ gap: space.s2 }}>
        {otherPending && (
          <Txt variant="caption" color={colors.warning}>
            {t('assess.pendingOther')}
          </Txt>
        )}
        <Button
          variant="secondary"
          icon={Save}
          label={t('assess.saveDraft')}
          loadingLabel={t('assess.savingDraft')}
          onPress={() => void save('draft')}
          loading={saving === 'draft'}
          disabled={saving === 'submit'}
        />
        <StepActions
          back={hasBack ? { label: t('common.back'), onPress: back, disabled: saving !== null } : undefined}
          next={{
            size: 'lg',
            iconEnd: Send,
            label: t(rejected ? 'assess.resubmit' : 'assess.submit'),
            loadingLabel: t('assess.submitting'),
            onPress: () => void save('submit'),
            loading: saving === 'submit',
            disabled: otherPending || saving === 'draft',
          }}
        />
      </View>
    ) : (
      <StepActions
        back={hasBack ? { label: t('common.back'), onPress: back } : undefined}
        next={{
          label: step === 'ai' && !suggestion && ai.kind !== 'running' ? t('assess.continueWithout') : t('common.next'),
          onPress: next,
          disabled: step === 'ai' && ai.kind === 'running',
        }}
      />
    );

  return (
    <Screen
      edges={['top']}
      gap={space.s4}
      footer={footer}
      header={
        <>
          <TopBar
            title={title}
            subtitle={name}
            onBack={back}
            backLabel={index === 0 ? t('common.close') : t('common.back')}
            trailing={<IconButton icon={X} label={t('assess.closeFlow')} onPress={leave} />}
          />
          <Stepper index={index} saveState={saveState} />
        </>
      }
    >
      {rejected && assessment.rejectionReason && (
        <Banner tone="danger" icon={MessageSquareWarning} title={t('assess.rejectedBecause')}>
          {assessment.rejectionReason}
        </Banner>
      )}
      {message && (
        <Banner tone={message.tone} onDismiss={() => setMessage(null)} dismissLabel={t('common.dismiss')}>
          {message.text}
        </Banner>
      )}

      {step === 'photos' && (
        <PhotosStep
          photos={photos}
          busy={photoBusy}
          onAdd={() => void chooseSource()}
          onCamera={() => void addPhotos('camera')}
          onRemove={(photo, position) => void askRemovePhoto(photo, position)}
          onRetake={(photo) => void retakePhoto(photo)}
          onDrop={dropRejected}
        />
      )}

      {step === 'ai' && (
        <>
          <StepTitle title={t('assess.aiTitle')} hint={t('assess.aiHint')} />
          {ai.kind === 'running' || ai.kind === 'idle' ? (
            <AiProgress done={ai.kind === 'running' ? ai.done : 0} total={ai.kind === 'running' ? ai.total : 0} onCancel={cancelAi} />
          ) : ai.kind === 'offline' ? (
            <StateCard
              icon={CloudOff}
              tone="info"
              title={t('assess.aiOfflineTitle')}
              body={t('assess.aiSkippedOffline')}
              action={<Button variant="secondary" icon={RefreshCw} label={t('common.retry')} onPress={() => void runAi()} />}
            />
          ) : ai.kind === 'noModel' ? (
            <StateCard icon={BotOff} tone="info" title={t('assess.aiNoModelTitle')} body={t('assess.aiSkippedModel')} />
          ) : ai.kind === 'cancelled' ? (
            <StateCard
              icon={X}
              tone="neutral"
              title={t('assess.aiCancelledTitle')}
              body={t('assess.aiCancelled')}
              action={<Button variant="secondary" icon={RefreshCw} label={t('assess.aiRunAgain')} onPress={() => void runAi()} />}
            />
          ) : ai.kind === 'failed' ? (
            <StateCard
              icon={CircleAlert}
              tone="warning"
              title={t('assess.aiFailedTitle')}
              body={`${t(ai.error.key)} ${t('assess.aiFailed')}`}
              detail={ai.error.detail}
              action={<Button variant="secondary" icon={RefreshCw} label={t('common.retry')} onPress={() => void runAi()} />}
            />
          ) : ai.suggestion ? (
            <>
              <SuggestionCard suggestion={ai.suggestion} threshold={threshold} />
              {aiFromSync && (
                <Txt variant="caption" muted>
                  {t('assess.aiStored')}
                </Txt>
              )}
            </>
          ) : (
            <StateCard icon={Sparkles} tone="neutral" title={t('assess.aiNoResultTitle')} body={t('assess.aiNoResult')} />
          )}
          {ai.kind === 'done' && <PhotoResults photos={keptPhotos(assessment.photos)} />}
        </>
      )}

      {step === 'damage' && (
        <>
          <StepTitle title={t('assess.damageTitle')} hint={t('assess.levelHint')} />
          {preselected && suggestion && (
            <Banner tone="info" icon={Sparkles}>
              {t('assess.aiPreselected')}
            </Banner>
          )}
          {suggestion && !suggestion.confident && (
            <Badge
              tone="warning"
              icon={HardHat}
              label={`${t('assess.needsJudgement')} · ${t('assess.severeProbability', { value: formatPercent(suggestion.severeProbability * 100) })}`}
            />
          )}
          <LevelPicker selected={level?.key ?? null} onPick={pickLevel} />
          <PercentCard percent={form.damagePercent} onStep={stepPercent} />
          <ConditionField selected={form.condition} onSelect={pickCondition} />
          <StatusField selected={form.status} onSelect={pickStatus} />
          {buildingLevels === null && <FloorsField value={form.levels} onChange={changeLevels} />}
          <QuickNotes notes={notes} onToggle={toggleNote} />
          <NotesField notes={notes} onChange={changeNotes} />
        </>
      )}

      {step === 'review' && (
        <>
          <StepTitle title={t('assess.reviewTitle')} hint={t('assess.reviewHint')} />
          <Card>
            <Row gap={space.s3}>
              <View style={{ flex: 1, gap: 2 }}>
                <Txt variant="caption" muted>
                  {t('assess.building')}
                </Txt>
                <Txt variant="headline">{name}</Txt>
              </View>
              <Button variant="ghost" size="sm" label={t('common.edit')} onPress={() => setStep('photos')} />
            </Row>
            <ScrollThumbs photos={kept} />
            <View style={{ gap: space.s2 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt variant="label" muted>
                  {t('assess.damageTitle')}
                </Txt>
                <DamageChip value={form.damagePercent} size="lg" />
              </Row>
              <DamageMeter value={form.damagePercent} />
            </View>
            {form.condition && <KeyValue label={t('assess.condition')} value={t(`enum.${form.condition}` as 'enum.OTHER')} />}
            {form.status && <KeyValue label={t('assess.status')} value={t(`enum.${form.status}` as 'enum.OTHER')} />}
            {form.levels != null && <KeyValue label={t('estimate.floors')} value={String(form.levels)} ltr />}
            <KeyValue
              label={t('assess.location')}
              value={
                <Row gap={space.s1}>
                  <Icon icon={MapPin} size={14} color={assessment.lat != null ? colors.success : colors.muted} />
                  <Txt variant="bodySm" weight="medium">
                    {assessment.lat != null
                      ? t('assess.locationOk', { accuracy: Math.round(assessment.accuracy ?? 0) })
                      : locating
                        ? t('assess.locationWaiting')
                        : t('assess.locationOff')}
                  </Txt>
                </Row>
              }
            />
            <View style={{ gap: space.s1 }}>
              <Txt variant="bodySm" muted>
                {t('assess.notesLabel')}
              </Txt>
              <Txt variant="bodySm">{notes.trim() || t('assess.notesNone')}</Txt>
            </View>
          </Card>
          <EstimateCard state={estimate} onRetry={() => void runEstimate()} />
          {suggestion && <SuggestionCard suggestion={suggestion} threshold={threshold} compact />}
          {agreement !== null && suggestion && (
            <Banner tone={agreement ? 'success' : 'warning'} icon={agreement ? Check : HardHat}>
              {agreement ? t('assess.agrees') : t('assess.overridden', { label: t(`damage.ai.${suggestion.label}`) })}
            </Banner>
          )}
        </>
      )}
    </Screen>
  );
}

/* ---------- pieces ---------- */

function StepTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <View style={{ gap: space.s1 }}>
      <Txt variant="title" accessibilityRole="header">
        {title}
      </Txt>
      {hint ? (
        <Txt variant="bodySm" muted>
          {hint}
        </Txt>
      ) : null}
    </View>
  );
}

/**
 * The photos taken so far. A photo the server's building gate refused stays in the grid with a red scrim (it is not
 * part of the assessment and does not count), and a full-width banner below says why, with Retake and Remove: the
 * tile is too small for the sentence, especially in Arabic.
 */
const PhotosStep = memo(function PhotosStep({
  photos,
  busy,
  onAdd,
  onCamera,
  onRemove,
  onRetake,
  onDrop,
}: {
  photos: LocalPhoto[];
  busy: boolean;
  onAdd: () => void;
  onCamera: () => void;
  onRemove: (photo: LocalPhoto, position: number) => void;
  onRetake: (photo: LocalPhoto) => void;
  onDrop: (photo: LocalPhoto) => void;
}) {
  const { t, colors } = useSettings();
  const kept = photos.filter((photo) => !photo.rejected);
  const full = kept.length >= MAX_PHOTOS;
  return (
    <>
      <StepTitle title={t('assess.photosTitle')} hint={t('assess.photosHint')} />
      {!photos.length ? (
        <Press
          onPress={onCamera}
          disabled={busy}
          accessibilityLabel={t('assess.captureTitle')}
          accessibilityHint={t('assess.captureBody')}
          style={[styles.capture, { borderColor: colors.accent, backgroundColor: colors.accentTint }]}
          pressedStyle={{ opacity: 0.85 }}
        >
          <View style={[styles.captureIcon, { backgroundColor: colors.accent }]}>
            <Camera size={32} color={colors.onAccent} strokeWidth={1.75} />
          </View>
          <Txt variant="headline" align="center">
            {busy ? t('assess.photoSaving') : t('assess.captureTitle')}
          </Txt>
          <Txt variant="bodySm" muted align="center">
            {t('assess.captureBody')}
          </Txt>
        </Press>
      ) : (
        <View style={styles.grid}>
          {photos.map((photo, position) => (
            <View
              key={photo.localId}
              style={[
                styles.thumb,
                {
                  borderColor: photo.rejected ? colors.danger : colors.border,
                  borderWidth: photo.rejected ? 2 : StyleSheet.hairlineWidth,
                  backgroundColor: colors.sunken,
                },
              ]}
            >
              <Image source={{ uri: photo.remote ? apiUrl(photo.uri) : photo.uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} />
              {photo.rejected ? (
                <View
                  style={[StyleSheet.absoluteFill, styles.rejectedScrim, { backgroundColor: MEDIA.scrim }]}
                  accessible
                  accessibilityLabel={`${t('gate.photoLabel', { index: position + 1 })}: ${t('gate.notBuilding')}`}
                >
                  <ImageOff size={24} color={MEDIA.on} strokeWidth={1.75} />
                  <Txt variant="caption" weight="semibold" color={MEDIA.on} align="center" numberOfLines={2}>
                    {t('gate.notBuildingShort')}
                  </Txt>
                </View>
              ) : (
                <View style={styles.thumbRemove}>
                  <IconButton
                    icon={X}
                    tone="overlay"
                    size={40}
                    label={t('assess.removePhoto', { index: position + 1 })}
                    onPress={() => onRemove(photo, position + 1)}
                  />
                </View>
              )}
              <View style={[styles.thumbIndex, { backgroundColor: photo.rejected ? colors.danger : MEDIA.scrim }]}>
                <Txt variant="caption" weight="semibold" color={MEDIA.on} tabular>
                  {String(position + 1)}
                </Txt>
              </View>
            </View>
          ))}
          {!full && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('assess.addPhotoTitle')}
              onPress={onAdd}
              disabled={busy}
              style={({ pressed }) => [
                styles.thumb,
                styles.addTile,
                { borderColor: colors.borderStrong, backgroundColor: pressed ? colors.pressed : colors.surface },
              ]}
            >
              <Plus size={28} color={colors.accentText} strokeWidth={1.75} />
              <Txt variant="caption" weight="medium" color={colors.accentText} align="center">
                {busy ? t('assess.photoSaving') : t('assess.addPhoto')}
              </Txt>
            </Pressable>
          )}
        </View>
      )}
      {photos.map((photo, position) =>
        photo.rejected ? (
          <Banner
            key={`rejected-${photo.localId}`}
            tone="danger"
            icon={ImageOff}
            title={t('gate.photoLabel', { index: position + 1 })}
            action={
              <Row gap={space.s2} wrap>
                <Button variant="secondary" size="sm" icon={Camera} label={t('gate.retake')} onPress={() => onRetake(photo)} disabled={busy} />
                <Button variant="destructiveGhost" size="sm" icon={Trash2} label={t('gate.remove')} onPress={() => onDrop(photo)} disabled={busy} />
              </Row>
            }
          >
            {t('gate.notBuilding')}
          </Banner>
        ) : null,
      )}
      <View style={{ gap: space.s2 }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Txt variant="label" muted>
            {t('assess.photoCount', { count: kept.length, max: MAX_PHOTOS })}
          </Txt>
          {!photos.length && <Button variant="ghost" size="sm" icon={Images} label={t('assess.gallery')} onPress={onAdd} disabled={busy} />}
        </Row>
        <View style={{ flexDirection: 'row', gap: space.s1 }}>
          {Array.from({ length: MAX_PHOTOS }, (_, slot) => (
            <View key={slot} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: slot < kept.length ? colors.accent : colors.sunken }} />
          ))}
        </View>
      </View>
    </>
  );
});

function AiProgress({ done, total, onCancel }: { done: number; total: number; onCancel: () => void }) {
  const { t, colors } = useSettings();
  const uploading = total > 0 && done < total;
  return (
    <Card>
      <Row gap={space.s3}>
        <IconTile icon={Sparkles} tone="accent" size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant="body" weight="medium">
            {uploading ? t('assess.aiUploading') : t('assess.analysing')}
          </Txt>
          <Txt variant="caption" muted>
            {total ? t('assess.aiWorking', { done, total }) : t('assess.aiChecking')}
          </Txt>
        </View>
      </Row>
      {total > 0 ? <ProgressBar value={done / total} /> : <Skeleton height={6} radius={3} />}
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt variant="caption" muted style={{ flex: 1 }}>
          {t('assess.aiKeepsGoing')}
        </Txt>
        <Button variant="ghost" size="sm" label={t('common.cancel')} onPress={onCancel} />
      </Row>
      <View accessibilityLiveRegion="polite" style={{ height: 0, overflow: 'hidden' }}>
        <Txt variant="caption" color={colors.muted}>
          {t('assess.aiWorking', { done, total })}
        </Txt>
      </View>
    </Card>
  );
}

function StateCard({
  icon,
  tone,
  title,
  body,
  detail,
  action,
}: {
  icon: typeof Camera;
  tone: 'info' | 'warning' | 'neutral';
  title: string;
  body: string;
  detail?: string | null;
  action?: React.ReactNode;
}) {
  const { t } = useSettings();
  return (
    <Card>
      <Row gap={space.s3} align="flex-start">
        <IconTile icon={icon} tone={tone} size={44} />
        <View style={{ flex: 1, gap: space.s1 }}>
          <Txt variant="body" weight="medium">
            {title}
          </Txt>
          <Txt variant="bodySm" muted>
            {body}
          </Txt>
          {detail ? (
            <Txt variant="caption" subtle ltr selectable>
              {t('common.detailsLine', { detail })}
            </Txt>
          ) : null}
        </View>
      </Row>
      {action && <View style={{ alignItems: 'flex-start' }}>{action}</View>}
    </Card>
  );
}

function ScrollThumbs({ photos }: { photos: LocalPhoto[] }) {
  const { colors } = useSettings();
  return (
    <Row gap={space.s2} wrap>
      {photos.slice(0, MAX_PHOTOS).map((photo) => (
        <Image
          key={photo.localId}
          source={{ uri: photo.remote ? apiUrl(photo.uri) : photo.uri }}
          style={[styles.mini, { borderColor: colors.border, backgroundColor: colors.sunken }]}
          contentFit="cover"
        />
      ))}
    </Row>
  );
}

/* ---------- step 3 fields: memoised, so a tap re-renders only the field it changes ---------- */

const LEVEL_RANGE: Record<LevelKey, string> = { none: '0%', light: '1–24%', moderate: '25–49%', heavy: '50–74%', severe: '75–99%', destroyed: '100%' };

const LevelPicker = memo(function LevelPicker({ selected, onPick }: { selected: LevelKey | null; onPick: (value: number) => void }) {
  const { t, colors, scheme } = useSettings();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t('assess.damageTitle')} style={styles.levels}>
      {LEVELS.map((item) => {
        const active = selected === item.key;
        const step = LEVEL_STEP[item.key];
        return (
          <Press
            key={item.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${t(`damage.levels.${item.key}`)}, ${LEVEL_RANGE[item.key]}`}
            onPress={() => {
              haptic.select();
              onPick(item.value);
            }}
            scaleTo={0.97}
            style={[
              styles.levelCard,
              elevation('card', scheme),
              {
                backgroundColor: active ? colors.accentTint : colors.surface,
                borderColor: active ? colors.accent : colors.border,
                borderWidth: active ? 2 : StyleSheet.hairlineWidth,
              },
            ]}
          >
            <View style={[styles.levelSwatch, { backgroundColor: step >= 0 ? DAMAGE_COLORS[step] : colors.raised, borderColor: SWATCH_EDGE }]}>
              {active && <Check size={16} color={step >= 0 ? ON_DAMAGE[step] : colors.text} strokeWidth={2.5} />}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt variant="label" weight="semibold" numberOfLines={1}>
                {t(`damage.levels.${item.key}`)}
              </Txt>
              <Txt variant="caption" muted tabular>
                {LEVEL_RANGE[item.key]}
              </Txt>
            </View>
          </Press>
        );
      })}
    </View>
  );
});

const PercentCard = memo(function PercentCard({ percent, onStep }: { percent: number | null; onStep: (delta: number) => void }) {
  const { t } = useSettings();
  const level = percent != null ? levelOf(percent) : null;
  return (
    <Card>
      <Txt variant="label" muted>
        {t('assess.percent')}
      </Txt>
      <Row style={{ justifyContent: 'space-between' }}>
        <StepButton icon={Minus} label={t('assess.decrease')} onPress={() => onStep(-5)} disabled={percent == null || percent <= 0} />
        <View style={{ alignItems: 'center', gap: space.s1 }} accessibilityLiveRegion="polite">
          <Txt variant="display" tabular align="center" style={{ fontSize: 40, lineHeight: 48 }}>
            {percent == null ? '—' : formatPercent(percent)}
          </Txt>
          {level && (
            <Txt variant="bodySm" muted>
              {t(`damage.levels.${level.key}`)}
            </Txt>
          )}
        </View>
        <StepButton icon={Plus} label={t('assess.increase')} onPress={() => onStep(5)} disabled={percent != null && percent >= 100} />
      </Row>
      <DamageMeter value={percent} />
    </Card>
  );
});

function StepButton({ icon, label, onPress, disabled }: { icon: typeof Minus; label: string; onPress: () => void; disabled?: boolean }) {
  const { colors } = useSettings();
  return (
    <Press
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      scaleTo={0.92}
      style={[styles.step5, { borderColor: colors.borderStrong, backgroundColor: colors.surface, opacity: disabled ? 0.4 : 1 }]}
      pressedStyle={{ backgroundColor: colors.pressed }}
    >
      <Icon icon={icon} size={26} />
    </Press>
  );
}

const ConditionField = memo(function ConditionField({ selected, onSelect }: { selected: string | null; onSelect: (value: string) => void }) {
  const { t } = useSettings();
  return (
    <View style={{ gap: space.s2 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt variant="label">{t('assess.condition')}</Txt>
        <Chip label={t('enum.UNKNOWN')} selected={selected === 'UNKNOWN'} onPress={() => onSelect('UNKNOWN')} />
      </Row>
      <Segmented<string>
        label={t('assess.condition')}
        value={selected}
        onChange={onSelect}
        options={CONDITION_SCALE.map((value) => ({ value, label: t(`enum.${value}`) }))}
      />
      {selected === 'EXCELLENT' && (
        <Txt variant="caption" muted>
          {t('enum.EXCELLENT')}
        </Txt>
      )}
    </View>
  );
});

const StatusField = memo(function StatusField({ selected, onSelect }: { selected: string | null; onSelect: (value: string) => void }) {
  const { t } = useSettings();
  return (
    <View style={{ gap: space.s2 }}>
      <Txt variant="label">{t('assess.status')}</Txt>
      <Row wrap gap={space.s2}>
        {STATUS_CHOICES.map((value) => (
          <Chip key={value} label={t(`enum.${value}` as 'enum.OTHER')} selected={selected === value} onPress={() => onSelect(value)} />
        ))}
      </Row>
    </View>
  );
});

/** Floors, only for a building with none on record. Kept as text while typing; a valid whole number is saved. */
const FloorsField = memo(function FloorsField({ value, onChange }: { value: number | null; onChange: (value: number | null) => void }) {
  const { t } = useSettings();
  const [text, setText] = useState(value == null ? '' : String(value));
  const [error, setError] = useState('');
  const check = (raw: string) => {
    const clean = toLatinDigits(raw).trim();
    if (!clean) return { ok: true, value: null };
    const number = Number(clean);
    return Number.isInteger(number) && number >= 1 && number <= 200 ? { ok: true, value: number } : { ok: false, value: null };
  };
  return (
    <Field
      label={t('estimate.floorsLabel')}
      help={t('estimate.floorsHelp')}
      error={error || undefined}
      value={text}
      keyboardType="number-pad"
      inputMode="numeric"
      maxLength={3}
      ltr
      onChangeText={(raw) => {
        setText(raw);
        const result = check(raw);
        if (result.ok) {
          setError('');
          onChange(result.value);
        }
      }}
      onBlur={() => setError(check(text).ok ? '' : t('estimate.floorsInvalid'))}
    />
  );
});

const QuickNotes = memo(function QuickNotes({ notes, onToggle }: { notes: string; onToggle: (text: string) => void }) {
  const { t } = useSettings();
  return (
    <View style={{ gap: space.s2 }}>
      <Txt variant="label">{t('assess.quickNotes')}</Txt>
      <Row wrap gap={space.s2}>
        {NOTE_CHIPS.map((key) => {
          const text = t(`assess.noteChips.${key}`);
          return <Chip key={key} label={text} selected={notes.includes(text)} icon={notes.includes(text) ? Check : undefined} onPress={() => onToggle(text)} />;
        })}
      </Row>
    </View>
  );
});

const NotesField = memo(function NotesField({ notes, onChange }: { notes: string; onChange: (text: string) => void }) {
  const { t } = useSettings();
  return (
    <Field
      label={t('assess.notes')}
      placeholder={t('assess.notesPlaceholder')}
      value={notes}
      onChangeText={onChange}
      multiline
      maxLength={4000}
      help={t('assess.notesCount', { count: notes.length, max: 4000 })}
    />
  );
});

const styles = StyleSheet.create({
  capture: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.s2,
    minHeight: 240,
    padding: space.s6,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  captureIcon: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: space.s2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s2 },
  thumb: { width: '31.8%', aspectRatio: 1, borderRadius: radius.md, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  thumbIndex: {
    position: 'absolute',
    top: space.s2,
    start: space.s2,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.s1,
  },
  thumbRemove: { position: 'absolute', top: space.s1, end: space.s1 },
  rejectedScrim: { alignItems: 'center', justifyContent: 'center', gap: space.s1, padding: space.s2 },
  addTile: { alignItems: 'center', justifyContent: 'center', gap: space.s1, borderStyle: 'dashed', borderWidth: 1.5 },
  levels: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s2 },
  levelCard: {
    flexBasis: '48%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s3,
    minHeight: 64,
    padding: space.s3,
    borderRadius: radius.lg,
  },
  levelSwatch: { width: 32, height: 32, borderRadius: radius.sm, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  step5: { width: 64, height: 64, borderRadius: radius.lg, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  mini: { width: 56, height: 56, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth },
});
