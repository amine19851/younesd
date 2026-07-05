import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.younespos.ai',
  appName: 'YounesPOS AI',
  webDir: 'dist',
  bundledWebRuntime: false,
  // 🔒 في الإنتاج يُحمَّل التطبيق من dist (webDir). لا تثبّت IP هنا حتى لا ينكسر على شبكات أخرى.
  // عنوان خادم الكاشير يُضبط ديناميكيًا من إعدادات التطبيق (younes_server_ip في localStorage).
  server: {
    cleartext: true, // للسماح بالاتصال بخادم Node.js المحلي عبر HTTP داخل الشبكة الداخلية
  },
  plugins: {
    BarcodeScanner: {
      // إعدادات اختيارية لتسريع محرك ML Kit
    },
  },
};

export default config;
