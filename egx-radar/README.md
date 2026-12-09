# EGX RADAR — رادار البورصة المصرية
### نظام تداول كمي ذكي وإدارة محفظة مضاربة 140,000 جنيه

مشروع مستقل وخفيف للبورصة المصرية، يراقب السيولة الكبيرة، يحدد التجميع والتصريف، ويتخذ القرارات الصارمة الأربعة:
1. BUY — شراء
2. SELL — خروج
3. HOLD — احتفاظ
4. WAIT — انتظار

---

## 🚀 طريقة التثبيت والتشغيل المستقل

```bash
cd egx-radar
npm install
npm test            # تشغيل 19 اختبارًا تلقائيًا
npm run build       # بناء واجهة React
npm start           # تشغيل الخادم والواجهة على http://localhost:8787
```

## 📦 رفع المشروع إلى مستودع جديد على GitHub

```bash
cd egx-radar
git init
git add .
git commit -m "feat: initial commit of standalone EGX RADAR"
git branch -M main
git remote add origin https://github.com/zahrakoko1991-tech/egx-radar.git
git push -u origin main
```
