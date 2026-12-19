/** Settings → Account → Change password. The same form as the forced update; back to Settings on success. */
import { router } from 'expo-router';
import { View } from 'react-native';
import { useOverlay } from '@/components/overlays';
import { PasswordForm } from '@/components/password-form';
import { Screen, TopBar, Txt } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useSettings } from '@/lib/settings';
import { space } from '@/lib/theme';

export default function ChangePassword() {
  const { t } = useSettings();
  const { user } = useAuth();
  const { toast } = useOverlay();
  return (
    <Screen header={<TopBar title={t('password.changeTitle')} onBack={() => router.back()} backLabel={t('common.back')} />} gap={space.s5}>
      <View style={{ gap: space.s2 }}>
        <Txt variant="body" muted>
          {t('password.changeIntro', { email: user?.email ?? '' })}
        </Txt>
      </View>
      <PasswordForm
        onDone={(result) => {
          toast({
            tone: result.signedIn ? 'success' : 'info',
            message: t(!result.signedIn ? 'password.doneSignIn' : result.otherSessionsSignedOut ? 'password.done' : 'password.doneThisOnly'),
          });
          if (result.signedIn && router.canGoBack()) router.back();
        }}
      />
    </Screen>
  );
}
