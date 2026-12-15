# سياسة الخصوصية — BILLION ESTE8FAR / Privacy Policy

**السريان:** 2026-12-08 · **التطبيق:** BILLION ESTE8FAR (أندرويد / ويب)
**Effective:** 2026-12-08 · **App:** BILLION ESTE8FAR (Android / Web)

---

## العربية

### ما الذي نجمعه؟

- **الحسابات:** عند التسجيل نجمع البريد الإلكتروني وكلمة المرور، ونخزّن كلمة المرور بصيغة مشتقة/مجزّأة آمنة لا كنص صريح، إضافةً إلى بيانات الجلسة اللازمة للمصادقة. يمكنك تغيير كلمة المرور وتسجيل الخروج من الجلسات.
- **معرّف الحساب:** ينشئ الخادم معرّفًا داخليًا للحساب؛ معرّفات الأجهزة التي يرسلها العميل لا تُستخدم لإثبات الهوية أو الوصول إلى بيانات الحساب.
- **عدادات الذِّكر** (عدد التسبيحات) وأهدافك اليومية وانضمامك إلى مجموعات (رمز الانضمام فقط) — تُرسل إلى خادم التطبيق لتُعرض لك ومجموعك اليومي للمجتمع.
- **لا نجمع:** الموقع الجغرافي، جهات الاتصال، الصور، الملفات، الإعلانات، بيانات الدفع (لا توجد مدفوعات أصلًا).

### كيف نستخدم البيانات؟

لعرض عداداتك ومجموعك اليومي وسجل تصديرك فقط. لا تُباع، ولا تُشارك مع طرف ثالث، ولا تُستخدم للإعلانات أو التتبع.

### هل هناك خدمات طرف ثالث أو متتبعات؟

**لا.** لا Google Analytics، لا إعلانات، لا SDK للتتبع، لا اشتراكات مدفوعة. الاتصال الوحيد هو خادم التطبيق نفسه عبر HTTPS.

### أين تُخزَّن البيانات وكم تبقى؟

على خادم التطبيق في قاعدة بيانات محلية (SQLite) مع نسخ احتياطية مجدولة. تبقى ما دام التطبيق قائمًا؛ يمكنك حذفها في أي وقت.

### حقوقك

- **تصدير:** الملف ← «تصدير بياناتي» (JSON كامل لعداداتك).
- **حذف:** امسح بيانات التطبيق من إعدادات الهاتف (يُزيل المعرّف والعدادات المحلية)، أو اطلب الحذف من الخادم عبر Issues في المستودع.
- **دون إنترنيت:** كل وظائف العد تعمل محليًا دون اتصال وتُزامَن لاحقًا.

### أمان النقل

HTTPS إجباري في الإنتاج، مع ترويسات أمان (CSP, X-Frame-Options, nosniff) وتحديد معدّل الطلبات. تُخزَّن كلمات المرور بصيغ مشتقة آمنة ولا تُحفظ كنص صريح.

### الأطفال

لا نجمع عن قصد أي بيانات من الأطفال، ولا التطبيق موجّه لجمع بيانات شخصية عمومًا.

### التغييرات

أي تعديل لهذه السياسة يُنشر في مستودع التطبيق مع تاريخ السريان.

### التواصل

عبر Issues في مستودع التطبيق.

---

## English

### What we collect

- **Accounts:** registration collects an email address and password. Passwords are stored as securely derived hashes, not plaintext; the service also stores session data required for authentication. Users can change passwords and revoke sessions.
- **Account identity:** the server creates an internal account ID. Client-supplied device IDs do not authenticate users or grant access to account data.
- **Dhikr counters** (tasbih counts), your daily goal, and group join codes you choose to use — sent to the app server so your counts and the community daily total can be displayed.
- **We do NOT collect:** location, contacts, photos, files, payment data (the app has no payments).

### How data is used

Solely to display your counters, the community total, and your export file. Data is never sold, never shared with third parties, and never used for advertising or tracking.

### Third parties & trackers

**None.** No analytics, no ads, no tracking SDKs, no paid subscriptions. The only network destination is the app server itself over HTTPS.

### Storage & retention

Stored on the app server in a local SQLite database with scheduled backups, for as long as the app operates. You can delete your data at any time.

### Your rights

- **Export:** Profile → “Export my data” (full JSON of your counters).
- **Delete:** clear the app’s storage in Android settings (removes the local UUID and counters), or request server-side deletion via the repository’s Issues.
- **Offline:** counting works fully offline and syncs later.

### Transport security

HTTPS is mandatory in production, with security headers (CSP, X-Frame-Options, nosniff) and rate limiting. Passwords are stored as securely derived hashes, never in plaintext.

### Children

We do not knowingly collect data from children; the app is not designed to collect personal data from anyone.

### Changes

Any change to this policy is published in the app repository with its effective date.

### Contact

Via Issues in the app repository.
