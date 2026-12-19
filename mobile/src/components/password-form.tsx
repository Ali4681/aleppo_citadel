/**
 * The one password form, used by the forced "Update your password" screen and by Settings → Account → Change password.
 *
 * Current, new and confirmation fields, each with a show/hide eye at the inline end (the Field's trailing slot: a
 * flex sibling of the input, so text never runs under it; left in Arabic, right in English). Under the new password:
 * a three-step strength bar and a live checklist with the API's rules (lib/password mirrors them). Under the
 * confirmation: a live "passwords match" line. The button stays disabled until everything is met; server refusals
 * come back translated, on the field they belong to, and "too many attempts" counts down.
 */
import { Check, Circle, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { Banner, Button, Field, haptic, Icon, IconButton, Row, Txt } from '@/components/ui';
import { useAuth, type PasswordChanged, type PasswordProblem } from '@/lib/auth';
import type { MessageKey } from '@/lib/i18n';
import { meetsPolicy, passwordRules, passwordStrength, type PasswordRules } from '@/lib/password';
import { useSettings } from '@/lib/settings';
import { radius, space } from '@/lib/theme';

type Form = { currentPassword: string; newPassword: string; confirmPassword: string };
type Key = keyof Form;

const RULES: { key: keyof PasswordRules; label: MessageKey }[] = [
  { key: 'length', label: 'password.ruleLength' },
  { key: 'common', label: 'password.ruleCommon' },
  { key: 'name', label: 'password.ruleName' },
  { key: 'different', label: 'password.ruleDifferent' },
];

export function PasswordForm({ onDone }: { onDone: (result: PasswordChanged) => void }) {
  const { t, colors } = useSettings();
  const { user, changePassword } = useAuth();
  const [form, setForm] = useState<Form>({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [visible, setVisible] = useState<Record<Key, boolean>>({ currentPassword: false, newPassword: false, confirmPassword: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  /** Seconds left before the server accepts another try (its Retry-After). */
  const [cooldown, setCooldown] = useState(0);
  const currentRef = useRef<ComponentRef<typeof TextInput>>(null);
  const newRef = useRef<ComponentRef<typeof TextInput>>(null);
  const confirmRef = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const rules = passwordRules(form.newPassword, user, form.currentPassword);
  const strength = passwordStrength(form.newPassword, rules);
  const matches = form.confirmPassword !== '' && form.confirmPassword === form.newPassword;
  const valid = form.currentPassword !== '' && meetsPolicy(rules) && matches;

  const set = (key: Key) => (value: string) => {
    setForm((old) => ({ ...old, [key]: value }));
    // An answer about a field goes away as soon as that field is edited.
    if (problem?.kind === 'refused' && (problem.field === null || (problem.field === 'current') === (key === 'currentPassword'))) setProblem(null);
  };

  const submit = async () => {
    if (!valid || busy || cooldown > 0) return;
    setBusy(true);
    setProblem(null);
    const outcome = await changePassword(form);
    setBusy(false);
    if (outcome.ok) {
      haptic.success();
      onDone(outcome.result);
      return;
    }
    haptic.error();
    setProblem(outcome.problem);
    if (outcome.problem.kind === 'rateLimited') setCooldown(outcome.problem.seconds ?? 60);
    if (outcome.problem.kind === 'refused' && outcome.problem.field) (outcome.problem.field === 'current' ? currentRef : newRef).current?.focus();
  };

  const fieldError = (field: 'current' | 'new') => (problem?.kind === 'refused' && problem.field === field ? t(problem.key) : undefined);
  const banner =
    !problem || (problem.kind === 'refused' && problem.field)
      ? null
      : problem.kind === 'refused'
        ? t(problem.key)
        : problem.kind === 'rateLimited'
          ? cooldown > 0
            ? t('password.errors.rateLimited', { seconds: cooldown })
            : t('password.errors.rateLimitedSoon')
          : problem.kind === 'locked'
            ? t('password.errors.locked', { minutes: problem.minutes })
            : problem.kind === 'network'
              ? t('password.errors.network')
              : problem.kind === 'session'
                ? t('password.errors.session')
                : t('password.errors.server');

  const eye = (key: Key) => (
    <IconButton
      icon={visible[key] ? EyeOff : Eye}
      label={t(visible[key] ? 'password.hide' : 'password.show')}
      color={colors.muted}
      size={40}
      onPress={() => setVisible((old) => ({ ...old, [key]: !old[key] }))}
    />
  );
  const common = (key: Key) => ({
    value: form[key],
    onChangeText: set(key),
    secureTextEntry: !visible[key],
    ltr: true,
    autoCapitalize: 'none' as const,
    autoCorrect: false,
    editable: !busy,
    trailing: eye(key),
    leading: key === 'currentPassword' ? Lock : KeyRound,
  });

  return (
    <View style={{ gap: space.s5 }}>
      {banner && (
        <Banner tone={problem?.kind === 'network' ? 'warning' : 'danger'}>
          <Txt variant="bodySm">{banner}</Txt>
          {problem?.kind === 'server' ? (
            <Txt variant="caption" subtle ltr selectable>
              {t('common.detailsLine', { detail: problem.detail })}
            </Txt>
          ) : null}
        </Banner>
      )}

      <Field
        ref={currentRef}
        {...common('currentPassword')}
        label={t('password.current')}
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => newRef.current?.focus()}
        error={fieldError('current')}
      />

      <View style={{ gap: space.s3 }}>
        <Field
          ref={newRef}
          {...common('newPassword')}
          label={t('password.new')}
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => confirmRef.current?.focus()}
          error={fieldError('new')}
        />
        <StrengthBar strength={strength} />
        <View style={[styles.rules, { backgroundColor: colors.raised }]} accessibilityLabel={t('password.rulesTitle')}>
          {RULES.map((rule) => (
            <RuleRow key={rule.key} met={rules[rule.key]} label={t(rule.label)} />
          ))}
        </View>
      </View>

      <View style={{ gap: space.s2 }}>
        <Field
          ref={confirmRef}
          {...common('confirmPassword')}
          label={t('password.confirm')}
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
        {form.confirmPassword !== '' && (
          <Row gap={space.s2} style={{ paddingHorizontal: space.s1 }}>
            <Icon icon={matches ? Check : Circle} size={16} color={matches ? colors.success : colors.subtle} />
            <Txt variant="bodySm" color={matches ? colors.success : colors.muted} accessibilityRole="text">
              {t(matches ? 'password.match' : 'password.noMatch')}
            </Txt>
          </Row>
        )}
      </View>

      <Button
        size="lg"
        icon={ShieldCheck}
        label={t('password.submit')}
        loadingLabel={t('password.submitting')}
        loading={busy}
        disabled={!valid || cooldown > 0}
        onPress={() => void submit()}
      />
      <Txt variant="caption" muted align="center">
        {t('password.otherDevices')}
      </Txt>
    </View>
  );
}

function RuleRow({ met, label }: { met: boolean; label: string }) {
  const { colors, t } = useSettings();
  return (
    <View style={styles.rule} accessible accessibilityLabel={`${label}: ${t(met ? 'password.ruleMet' : 'password.ruleNotMet')}`}>
      <View style={[styles.ruleIcon, { backgroundColor: met ? colors.success : 'transparent', borderColor: met ? colors.success : colors.borderStrong }]}>
        {met && <Check size={12} color={colors.surface} strokeWidth={3} />}
      </View>
      <Txt variant="bodySm" color={met ? colors.text : colors.muted} style={{ flex: 1 }}>
        {label}
      </Txt>
    </View>
  );
}

/** Three segments filled from the reading start: weak (danger), fair (warning), strong (success). */
function StrengthBar({ strength }: { strength: 'none' | 'weak' | 'fair' | 'strong' }) {
  const { colors, t } = useSettings();
  const filled = { none: 0, weak: 1, fair: 2, strong: 3 }[strength];
  const color = strength === 'strong' ? colors.success : strength === 'fair' ? colors.warning : colors.danger;
  return (
    <View
      style={{ gap: space.s1 }}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={strength === 'none' ? undefined : t('password.strength', { level: t(`password.${strength}`) })}
      accessibilityValue={{ min: 0, max: 3, now: filled }}
    >
      <View style={styles.segments}>
        {[0, 1, 2].map((index) => (
          <View key={index} style={[styles.segment, { backgroundColor: index < filled ? color : colors.sunken }]} />
        ))}
      </View>
      {strength !== 'none' && (
        <Txt variant="caption" color={color} weight="medium">
          {t('password.strength', { level: t(`password.${strength}`) })}
        </Txt>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  rules: { borderRadius: radius.md, padding: space.s3, gap: space.s2 },
  rule: { flexDirection: 'row', alignItems: 'center', gap: space.s2, minHeight: 24 },
  ruleIcon: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  segments: { flexDirection: 'row', gap: space.s1 },
  segment: { flex: 1, height: 6, borderRadius: radius.full },
});
