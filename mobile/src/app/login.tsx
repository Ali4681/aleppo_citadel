/** Sign in: brand, server status, e-mail and password with visible labels, errors that say what to do. */
import { Eye, EyeOff, Lock, LogIn, Mail, Server } from 'lucide-react-native';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View, TextInput } from 'react-native';
import { useOverlay } from '@/components/overlays';
import { BrandMark } from '@/components/animated-splash';
import { useAddressSheet } from '@/components/server-sheet';
import { useOnline } from '@/components/sync-manager';
import { Banner, Button, Field, haptic, IconButton, Press, Screen, Segmented, Txt, Icon } from '@/components/ui';
import { useAuth, type LoginProblem } from '@/lib/auth';
import type { Language } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import { elevation, radius, space } from '@/lib/theme';

export default function Login() {
  const { t, colors, scheme, language, setLanguage, serverUrl, setServerUrl, customServer } = useSettings();
  const { login, expired, lastEmail } = useAuth();
  const { dialog, toast } = useOverlay();
  const online = useOnline();
  const editAddress = useAddressSheet();
  const [email, setEmail] = useState(lastEmail ?? '');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<LoginProblem | { kind: 'required' } | null>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);

  const submit = async () => {
    if (!email.trim() || !password) {
      setProblem({ kind: 'required' });
      haptic.error();
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await login(email, password);
    setBusy(false);
    if (result) {
      setProblem(result);
      haptic.error();
    } else haptic.success();
  };

  const switchLanguage = async (next: Language) => {
    const choice = await dialog({
      title: t('settings.languageSwitchTitle'),
      message: t('settings.languageSwitchBody'),
      tone: 'info',
      actions: [
        { id: 'cancel', label: t('common.cancel'), variant: 'cancel' },
        { id: 'switch', label: t('settings.languageSwitchConfirm'), variant: 'primary' },
      ],
    });
    if (choice === 'switch') await setLanguage(next);
  };

  const changeServer = async () => {
    const saved = await editAddress({ kind: 'server', current: serverUrl, custom: customServer });
    if (saved === undefined) return;
    setServerUrl(saved);
    toast({ tone: 'success', message: t('settings.serverSaved') });
  };

  const message = !problem
    ? null
    : problem.kind === 'required'
      ? t('login.errors.required')
      : problem.kind === 'invalid'
        ? t('login.errors.invalid')
        : problem.kind === 'locked'
          ? t('login.errors.locked', { minutes: problem.minutes })
          : problem.kind === 'network'
            ? t('login.errors.network', { url: serverUrl })
            : problem.kind === 'notAllowed'
              ? t('login.errors.notAllowed')
              : t('login.errors.server');
  const detail = problem?.kind === 'server' && problem.message ? problem.message : null;

  return (
    <Screen edges={['top', 'bottom']} gap={space.s6}>
      <View style={styles.topRow}>
        <View style={[styles.mark, { backgroundColor: BRAND_TILE }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <BrandMark width={30} />
        </View>
        <View style={{ width: 168 }}>
          <Segmented<Language>
            size="sm"
            label={t('settings.language')}
            value={language}
            onChange={(next) => void switchLanguage(next)}
            options={[
              { value: 'ar', label: 'العربية' },
              { value: 'en', label: 'English' },
            ]}
          />
        </View>
      </View>

      <View style={{ gap: space.s2, marginTop: space.s4 }}>
        <Txt variant="label" muted>
          {t('app.org')}
        </Txt>
        <Txt variant="display" accessibilityRole="header">
          {t('app.name')}
        </Txt>
        <Txt variant="body" muted>
          {t('login.subtitle')}
        </Txt>
      </View>

      <View style={[styles.card, elevation('card', scheme), { backgroundColor: colors.surface, borderColor: colors.border }]}>
        {expired && !problem && (
          <Banner tone="info" title={t('login.expiredTitle')}>
            {t('login.expired')}
          </Banner>
        )}
        {message && (
          <Banner tone={problem?.kind === 'notAllowed' ? 'warning' : 'danger'}>
            <Txt variant="bodySm">{message}</Txt>
            {detail ? (
              <Txt variant="caption" subtle ltr selectable>
                {t('common.detailsLine', { detail })}
              </Txt>
            ) : null}
          </Banner>
        )}
        <Field
          label={t('login.email')}
          leading={Mail}
          value={email}
          onChangeText={(value) => {
            setEmail(value);
            if (problem?.kind === 'required') setProblem(null);
          }}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="username"
          autoCorrect={false}
          returnKeyType="next"
          onSubmitEditing={() => passwordRef.current?.focus()}
          submitBehavior="submit"
          ltr
          error={problem?.kind === 'required' && !email.trim() ? t('login.errors.emailRequired') : undefined}
        />
        <Field
          ref={passwordRef}
          label={t('login.password')}
          leading={Lock}
          value={password}
          onChangeText={(value) => {
            setPassword(value);
            if (problem?.kind === 'required') setProblem(null);
          }}
          secureTextEntry={!show}
          autoComplete="password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          ltr
          error={problem?.kind === 'required' && !password ? t('login.errors.passwordRequired') : undefined}
          trailing={
            <IconButton
              icon={show ? EyeOff : Eye}
              label={t(show ? 'login.hide' : 'login.show')}
              onPress={() => setShow(!show)}
              color={colors.muted}
              size={40}
            />
          }
        />
        <Button size="lg" icon={LogIn} mirrorIcon label={t('login.submit')} loadingLabel={t('login.signingIn')} onPress={() => void submit()} loading={busy} />
      </View>

      <Press
        onPress={() => void changeServer()}
        accessibilityLabel={`${t('login.server')}: ${serverUrl}. ${t('login.editServer')}`}
        style={[styles.server, { backgroundColor: colors.surface, borderColor: colors.border }]}
        pressedStyle={{ backgroundColor: colors.pressed }}
      >
        <Icon icon={Server} size={18} color={colors.muted} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt variant="caption" muted>
            {t('login.server')}
          </Txt>
          <Txt variant="bodySm" ltr numberOfLines={1}>
            {serverUrl}
          </Txt>
        </View>
        <View style={[styles.status, { backgroundColor: online ? colors.successTint : colors.warningTint }]}>
          <View style={[styles.statusDot, { backgroundColor: online ? colors.success : colors.warning }]} />
          <Txt variant="caption" weight="medium" color={online ? colors.success : colors.warning}>
            {t(online ? 'login.serverOnline' : 'login.serverOffline')}
          </Txt>
        </View>
        <Txt variant="label" color={colors.accentText}>
          {t('login.editServer')}
        </Txt>
      </Press>
    </Screen>
  );
}

/** The app icon's graphite (assets/images/icon.png), in both themes: it is the brand, not a surface. */
const BRAND_TILE = '#111214';

const styles = StyleSheet.create({
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: space.s2 },
  mark: { width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  card: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, padding: space.s5, gap: space.s5 },
  server: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s3,
    minHeight: 64,
    paddingHorizontal: space.s4,
    paddingVertical: space.s3,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
  },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.s1, paddingHorizontal: space.s2, minHeight: 24, borderRadius: radius.full },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
});
