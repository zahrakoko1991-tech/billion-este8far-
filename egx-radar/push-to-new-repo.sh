#!/usr/bin/env bash
# ==============================================================================
# EGX RADAR — Standalone Repository Push Script
# ينقل مجلد egx-radar إلى مستودع مستقل جديد على حسابك في GitHub بضغطة واحدة
# ==============================================================================
set -e

TARGET_REPO="${1:-https://github.com/zahrakoko1991-tech/egx-radar.git}"

echo "=================================================="
echo "🚀 جاري تحضير ورفع EGX RADAR إلى المستودع المستقل:"
echo "   $TARGET_REPO"
echo "=================================================="

TMP_DIR=$(mktemp -d)
cp -r . "$TMP_DIR/"
cd "$TMP_DIR"

# حذف أي ملفات ربط سابقة
rm -rf .git

# تهيئة مستودع Git نظيف ومستقل تمامًا
git init -b main
git add .
git commit -m "feat: initial commit of standalone EGX RADAR quantitative platform"
git remote add origin "$TARGET_REPO"

echo "📌 جاري الرفع إلى GitHub..."
git push -u origin main

echo "✅ تم رفع المشروع بنجاح إلى المستودع المستقل!"
rm -rf "$TMP_DIR"
