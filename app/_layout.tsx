import { DarkTheme, ThemeProvider } from '@react-navigation/native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { PaperProvider } from 'react-native-paper';
import {
  TourGuideProvider,
  TourGuideOverlay,
} from '@wrack/react-native-tour-guide';
import LoadingScreen from '@/components/loading-screen';
import FarmFormModal from '@/components/farm/FarmFormModal';
import ToastHost from '@/components/ui/toast-host';
import { useAppInitialization } from '@/hooks/use-app-initialization';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useEffect } from 'react';

export const unstable_settings = {
  anchor: '(tabs)',
};

export default function RootLayout() {
  const { loadPhase, error, ready, showFarmForm, setShowFarmForm } = useAppInitialization();
  useEffect(() => {
    async function lockOrientation() {
      await ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.PORTRAIT_UP
      );
    }
    lockOrientation();
  }, []);

  if (!ready) {
    return (
      <>
        <LoadingScreen message={loadPhase} error={error} />
        <StatusBar style="auto" />
      </>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <TourGuideProvider>
        <PaperProvider>
          <ThemeProvider value={DarkTheme}>
            <Stack>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            </Stack>
            <FarmFormModal visible={showFarmForm} onClose={() => setShowFarmForm(false)} />
            <ToastHost />
            <StatusBar style="auto" />
          </ThemeProvider>
        </PaperProvider>
        <TourGuideOverlay />
      </TourGuideProvider>
    </GestureHandlerRootView>
  );
}
