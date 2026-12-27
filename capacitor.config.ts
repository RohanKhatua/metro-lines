import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.rohankhatua.metro',
  appName: 'Metro Lines',
  webDir: 'dist',
  // Without this, Android stops location updates after five minutes in the background.
  android: { useLegacyBridge: true },
  plugins: {
    LocalNotifications: { smallIcon: 'ic_nudge', iconColor: '#8E2C9A', presentationOptions: ['sound', 'banner', 'list'] },
  },
};

export default config;
