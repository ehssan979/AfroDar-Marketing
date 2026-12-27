# AFRODAR Marketing

منظومة لإعداد المحتوى التسويقي لشركة AFRODAR FOR MULTI ACTIVITIES CO. LTD. باستخدام Gemini وGitHub Actions، مع مراجعة بشرية قبل النشر.

## مسار العمل الحالي
1. يعمل GitHub Actions يومياً ويفحص آخر مسودة؛ لا ينشئ مسودة جديدة قبل مرور 48 ساعة.
2. يقرأ `scripts/generate-content.mjs` الملف المعتمد `content/company-profile.md` ويطلب من Gemini مسودة عربية وإنجليزية ضمن القطاعات الاثني عشر فقط.
3. تُحفظ المسودة في `content/drafts/` بحالة `pending_review`.
4. يراجعها المسؤول عبر Workflow `Review AFRODAR draft`. لا يسمح النظام بتغيير سجل قيد النشر أو منشور.
5. النشر على Facebook حالياً يبدأ يدوياً عبر Workflow `Publish approved AFRODAR Facebook draft`، ويتطلب اختيار ملف المسودة وتأكيد `publish`.
6. بعد استجابة Facebook، يحفظ النظام معرّف المنشور أولاً ثم يتحقق من الرابط الرسمي. إذا فشل التحقق، يحتفظ بمعرّف المنشور ويستأنف التحقق دون إعادة إرسال المنشور.

## ما هو مؤتمت وما ليس مؤتمتاً
- مؤتمت: فحص الجدول اليومي، إنشاء مسودة Gemini عند استحقاق 48 ساعة، حفظها، وتسجيل قرارات المراجعة.
- يتطلب تدخلاً بشرياً: مراجعة المسودة واعتمادها، وتشغيل Workflow النشر وتأكيده.
- غير منفذ في هذا الإصدار: النشر المجدول التلقائي كل 48 ساعة، الرد الآلي على رسائل Facebook، والردود عبر البريد الإلكتروني.

## GitHub Actions Secrets
- `GEMINI_API_KEY` لتوليد المسودات.
- `META_PAGE_ID` لمعرّف صفحة Facebook.
- `META_PAGE_ACCESS_TOKEN` لرمز وصول الصفحة، وليس رمز المستخدم.

لا تضع أي مفاتيح أو رموز وصول داخل ملفات الموقع أو المستودع. لا يمكن استنتاج صحة الأسرار من وجود أسمائها؛ يجب تشغيل اختبارات الاتصال والتحقق من نتائجها.

## لوحة التحكم
افتح `index.html` عبر GitHub Pages أو محلياً. الواجهة تقرأ ملفات المسودات العامة من GitHub API. أي بيانات محلية في المتصفح ليست قاعدة بيانات مشتركة.

## الخصوصية والأمان
راجع `privacy-policy.html` و`data-deletion.html` و`terms-of-service.html`. لا تحفظ بيانات اعتماد المستخدمين أو رموز Meta في الواجهة الأمامية.

## AFRODAR Messenger auto-reply (Cloudflare Worker)
- Endpoint: `https://afrodar-messenger-replies.<your-workers-subdomain>.workers.dev/webhook`.
- Deploy with `Deploy AFRODAR Messenger auto-reply` after adding GitHub secrets `CLOUDFLARE_WORKERS_API_TOKEN`, `META_APP_SECRET`, and `META_VERIFY_TOKEN`.
- Create a Cloudflare Workers KV namespace named `MESSENGER_EVENTS`, then bind it to this Worker with the same variable name. The binding is required for webhook event de-duplication.
- In Meta App Dashboard, configure Webhooks for the Page object, callback URL above, and the exact verify token; subscribe to `messages`. The app needs `pages_messaging` and `pages_manage_metadata`, and the Page must be subscribed to the app.
- The Page access token must have the `MESSAGING` task and `pages_messaging` permission. Public use requires relevant Meta App Review / access level. Development-mode testing is limited to app-role users.
- The Worker replies only to inbound user messages, ignores echoes, verifies Meta request signatures, and deduplicates message IDs. Replies use Gemini and the approved company profile. It does not send unsolicited marketing messages.
- Messenger replies are subject to Meta's Standard Messaging Window (normally 24 hours after a person messages the Page).
