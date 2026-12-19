/**
 * "Change server" (sign-in and Settings) and "Change dashboard address" (Settings): one bottom sheet with a labelled
 * address field, validation on save, and "Use default". Saving uses the same validBaseUrl + setter as before.
 */
import { Server } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useOverlay } from '@/components/overlays';
import { Button, Field, haptic } from '@/components/ui';
import { validBaseUrl } from '@/lib/api';
import { useSettings } from '@/lib/settings';
import { space } from '@/lib/theme';

export function useAddressSheet() {
  const { sheet } = useOverlay();
  const { t } = useSettings();
  /** Resolves with the saved address, null for "Use default", undefined when closed without saving. */
  return (options: { kind: 'server' | 'web'; current: string; custom: boolean }) =>
    new Promise<string | null | undefined>((resolve) => {
      let result: string | null | undefined;
      void sheet({
        icon: Server,
        tone: 'neutral',
        title: t(options.kind === 'server' ? 'settings.serverSheetTitle' : 'settings.webSheetTitle'),
        message: t(options.kind === 'server' ? 'settings.serverHelp' : 'settings.webHelp'),
        content: (close) => (
          <AddressForm
            current={options.current}
            custom={options.custom}
            kind={options.kind}
            onSave={(value) => {
              result = value;
              close('saved');
            }}
          />
        ),
      }).then(() => resolve(result));
    });
}

function AddressForm({ current, custom, kind, onSave }: { current: string; custom: boolean; kind: 'server' | 'web'; onSave: (value: string | null) => void }) {
  const { t } = useSettings();
  const [value, setValue] = useState(current);
  const [error, setError] = useState('');
  const save = () => {
    if (!validBaseUrl(value)) {
      setError(t('settings.serverInvalid'));
      haptic.error();
      return;
    }
    onSave(value);
  };
  return (
    <View style={{ gap: space.s4 }}>
      <Field
        label={t(kind === 'server' ? 'settings.server' : 'settings.web')}
        value={value}
        autoFocus
        onChangeText={(next) => {
          setValue(next);
          if (error && validBaseUrl(next)) setError('');
        }}
        onBlur={() => {
          if (value && !validBaseUrl(value)) setError(t('settings.serverInvalid'));
        }}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="done"
        onSubmitEditing={save}
        error={error}
        ltr
      />
      <Button size="lg" label={t('settings.serverSave')} onPress={save} disabled={value.trim() === current} />
      {custom && <Button variant="ghost" label={t('settings.serverReset')} onPress={() => onSave(null)} />}
    </View>
  );
}
