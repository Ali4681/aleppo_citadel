import { IBMPlexSans_400Regular, IBMPlexSans_500Medium, IBMPlexSans_600SemiBold } from '@expo-google-fonts/ibm-plex-sans';
import { IBMPlexSansArabic_400Regular, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_600SemiBold, useFonts } from '@expo-google-fonts/ibm-plex-sans-arabic';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AnimatedSplash } from '@/components/animated-splash';
import { OverlayProvider } from '@/components/overlays';
import { SyncManager } from '@/components/sync-manager';
import { AuthProvider, useAuth } from '@/lib/auth';
import { SettingsProvider, useSettings } from '@/lib/settings';

// The native splash stays until fonts, the saved session and the settings are loaded (global scope, not awaited, as
// the expo-splash-screen docs recommend). Then the animated splash takes over: see components/animated-splash.
void SplashScreen.preventAutoHideAsync();
SplashScreen.setOptions({ duration: 200, fade: true });
/** The animated splash plays once per JS start (a cold start, or a reload in Expo Go), not on fast refresh. */
let splashPlayed = false;

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    IBMPlexSansArabic_400Regular,
    IBMPlexSansArabic_500Medium,
    IBMPlexSansArabic_600SemiBold,
    IBMPlexSans_400Regular,
    IBMPlexSans_500Medium,
    IBMPlexSans_600SemiBold,
  });
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <SettingsProvider>
          <AuthProvider>
            <Root fontsReady={fontsLoaded || Boolean(fontError)} />
          </AuthProvider>
        </SettingsProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Root({ fontsReady }: { fontsReady: boolean }) {
  const settings = useSettings();
  const auth = useAuth();
  // settings.ready waits for the native direction check (lib/rtl), so the first frame is already in the right direction.
  const ready = fontsReady && settings.ready && auth.ready;
  const [splash, setSplash] = useState(!splashPlayed);
  // With the animated splash, the native one hides on its first frame (same mark, same place); without, when ready.
  useEffect(() => {
    if (ready && !splash) SplashScreen.hide();
  }, [ready, splash]);
  const shown = useCallback(() => SplashScreen.hide(), []);
  const finished = useCallback(() => {
    splashPlayed = true;
    setSplash(false);
  }, []);
  if (!ready) return null;

  const { colors, scheme, rtl } = settings;
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const navTheme = {
    ...base,
    colors: { ...base.colors, primary: colors.accent, background: colors.bg, card: colors.surface, text: colors.text, border: colors.border },
  };
  const signedIn = Boolean(auth.user);
  // A required password change keeps the session but opens nothing else until it is done (the API refuses the rest).
  const inApp = signedIn && !auth.mustChange;

  return (
    <ThemeProvider value={navTheme}>
      <View style={{ flex: 1, backgroundColor: colors.bg, direction: rtl ? 'rtl' : 'ltr' }}>
        <OverlayProvider>
          <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
          {inApp && <SyncManager />}
          {/* New screens come in from the reading end: from the left in Arabic, from the right in English. */}
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.bg },
              animation: rtl ? 'slide_from_left' : 'slide_from_right',
              animationDuration: 240,
            }}
          >
            <Stack.Protected guard={inApp}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="building/[id]" />
              <Stack.Screen name="map/[id]" />
              <Stack.Screen name="pick-building" options={{ animation: 'slide_from_bottom' }} />
              <Stack.Screen name="assess/[buildingId]" options={{ gestureEnabled: false }} />
              <Stack.Screen name="assessment/[id]" />
              <Stack.Screen name="change-password" />
            </Stack.Protected>
            <Stack.Protected guard={signedIn && auth.mustChange}>
              <Stack.Screen name="password" options={{ animation: 'fade', gestureEnabled: false }} />
            </Stack.Protected>
            <Stack.Protected guard={!signedIn}>
              <Stack.Screen name="login" options={{ animation: 'fade' }} />
            </Stack.Protected>
          </Stack>
          {splash && <AnimatedSplash onShown={shown} onDone={finished} />}
        </OverlayProvider>
      </View>
    </ThemeProvider>
  );
}
