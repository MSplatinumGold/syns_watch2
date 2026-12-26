const config = {
  appId: 'app.syncwatch.party',
  appName: 'SyncWatch Party',
  webDir: 'dist',
  server: {
    // Use HTTPS inside Capacitor WebView so WebRTC P2P, crypto.subtle, and HTTPS Render servers work without mixed-content blocks
    androidScheme: 'https',
    allowNavigation: ['*'],
  },
  android: {
    backgroundColor: '#0a0a0a',
    allowMixedContent: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    CapacitorUpdater: {
      autoUpdate: false,
    },
  },
};

export default config;
