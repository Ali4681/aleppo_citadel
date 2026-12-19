/**
 * "Update your password": the only screen a signed-in account sees while the server requires a password change
 * (a policy change or a temporary password). No back, no tabs, no sync; the one way out is signing out. On success
 * the root layout's guard opens the app with the new token.
 */
import { LogOut, ShieldAlert } from 'lucide-react-native';
import { View } from 'react-native';
import { useOverlay } from '@/components/overlays';
import { PasswordForm } from '@/components/password-form';
import { Button, IconTile, Screen, Txt } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useSettings } from '@/lib/settings';
import { space } from '@/lib/theme';

export default function UpdatePassword() {
  const { t } = useSettings();
  const { user, logout } = useAuth();
  const { toast } = useOverlay();
  return (
    <Screen edges={['top', 'bottom']} gap={space.s6}>
      <View style={{ gap: space.s3, paddingTop: space.s4 }}>
        <IconTile icon={ShieldAlert} tone="warning" size={48} />
        <Txt variant="title" accessibilityRole="header">
          {t('password.updateTitle')}
        </Txt>
        <Txt variant="body" muted>
          {t('password.updateIntro', { name: user?.name ?? '' })}
        </Txt>
      </View>
      <PasswordForm
        onDone={(result) =>
          toast({
            tone: result.signedIn ? 'success' : 'info',
            message: t(!result.signedIn ? 'password.doneSignIn' : result.otherSessionsSignedOut ? 'password.done' : 'password.doneThisOnly'),
          })
        }
      />
      <Button variant="ghost" icon={LogOut} mirrorIcon label={t('password.signOut')} onPress={() => void logout()} />
    </Screen>
  );
}
