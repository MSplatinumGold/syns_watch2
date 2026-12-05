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
    allowMixedContent: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
