import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.medexam.quiz',
  appName: '医考智练',
  webDir: 'dist',
  backgroundColor: '#F5F7FA',
  android: {
    allowMixedContent: false,
    backgroundColor: '#F5F7FA',
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
