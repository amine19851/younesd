<div dir="rtl">

# مرجع تطبيق الهاتف (`mobile/`) — YounesPOS Mobile

تم استبدال معمارية Capacitor القديمة الموثقة تاريخياً باعتماد **Expo React Native (`mobile/`)** رسمياً وفق `ADR-MOBILE-BUILD-01` و`ADR-MOBILE-M0-01`.

## التقنيات الأساسية (Expo SDK 57)

- **إطار العمل:** Expo SDK `57.0.x`، React Native `0.86.3`، React `19.2.3`، Expo Router، TypeScript.
- **العتاد المستهدف (M0–M4):** هواتف Android العادية (الكاميرا المدمجة + كشاف الفلاش + الاهتزاز `expo-haptics`).
- **التصوير وضغط الفواتير:** `expo-camera` (`recordAudioAndroid: false`)، `expo-image-manipulator`، `expo-image-picker`.
- **تخزين المصادقة:** `expo-secure-store` (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
- **الشبكة المحلية (LAN HTTP):** `expo-build-properties` (`android.usesCleartextTraffic: true`) + إضافة `mobile/plugins/withAndroidHardening.js` (`allowBackup=false`, `supportsRtl=true`) + إعداد `NSAllowsLocalNetworking` لـ iOS.
- **إدارة الحالة والمخزون المحلي:** Zustand + `@react-native-async-storage/async-storage@2.2.0` (في الموجة M0، وترحيل الكتالوج إلى `expo-sqlite` مجدول في الموجة M1).

## الشاشات الحالية (`mobile/src/app/`)

- `index.tsx`: الماسح الموحد (وضع الجرد المستمر + وضع الكاشير المباشر Live + كشاف الفلاش + اهتزاز + إدخال يدوي عشري وحرفي).
- `review.tsx`: مراجعة قراءات الجرد، الفلاتر، التعديل المباشر للكمية، تأكيد الحذف، وسحب الكتالوج التفاضلي/الكامل.
- `ocr.tsx`: تصوير فواتير الموردين (أو اختيار من المعرض/نص) مع ضغط محلي قبل الإرسال إلى `/api/phone/ocr` وحفظ دائم في جدول `pending_ocr_drafts`.
- `settings.tsx`: الاقتران عبر QR أو الإدخال اليدوي، التحقق المصادَق عبر `/api/mobile/verify`، وسحب إعدادات الميزان والعملة عبر `/api/mobile/config`.

## بناء ملف APK للأندرويد

- يتم البناء عبر **GitHub Actions** في `.github/workflows/mobile-build.yml` (`expo prebuild --platform android` + Gradle `assembleRelease`) لإنتاج `YounesPOS.apk` بدون الحاجة لتثبيت Android Studio محلياً.
- بوابة `ci.yml` تشغّل `typecheck:mobile`، `test:mobile`، `expo export --platform android`، وتدقيق التبعيات.

## خارطة الطريق (`ADR-MOBILE-M0-01`)

`M0` (الإسعاف الحرج وأول APK) ← `M1` (`expo-sqlite` + دخول الموظفين PIN/JWT + جلسات الجرد) ← `M2` (المستودع والاستلام ورادار FEFO) ← `M3` (الكاشير المتنقل وفك الازدحام) ← `M4` (مركز قيادة المالك والقفل عن بُعد والذكاء الاصطناعي).

</div>
