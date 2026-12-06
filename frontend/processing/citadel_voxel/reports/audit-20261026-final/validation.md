# نتائج التحقق الفعلية

> **سجلّ لعمل بتاريخ 26 أكتوبر 2026.** القياسات أدناه من ذلك التشغيل. قد تكون الأوامر والمسارات تغيّرت منذ ذلك الحين: صفحة `/` الأصلية أُزيلت، والخريطة على `/aleppo-3d` وتحتاج تسجيل الدخول، والشبكات تأتي من قاعدة البيانات، والأمر `npm run test:simulation` لم يعد موجودًا.

- `processing/.venv/Scripts/python processing/citadel_voxel/preflight.py --output processing/citadel_voxel/reports/audit-20261026-final`: نجح الفحص خلال **6.549 ثانية**؛ الحالة `registration_required`، وليست نجاح دمج.
- `processing/.venv/Scripts/python -m pytest -c processing/pytest.ini -q`: **33 passed in 2.34s**، وتشمل الاختبارات القديمة و11 حالة جديدة للفحص: الملفات المفقودة/الفارغة/التالفة، تطبيق تحولات العقد على الحدود، الأسطح المفتوحة، التفريق بين شقوق فصل الرؤوس والثقوب الحقيقية، منع قبول مجسم مغلق غير معاير كبيانات مترية، حماية التقارير السابقة، التجزئات، وقراءة ملف GLB المطلوب نفسه.
- `npm run typecheck`: نجح، رمز خروج 0.
- `npm run test:simulation`: نجح، 19,324 مقطع طريق و17,881 عقدة، رمز خروج 0.
- طلب HTTP فعلي إلى `http://127.0.0.1:3000/aleppo-3d`: **200**. طلب manifest دقة 2 م أعاد **16,016 مبنى و998,056 voxel**. هذا فحص للرابط والبيانات الحالية، وليس ادعاء اختبار دمج أو عرض Voxels قلعة جديدة.
- تحميل ملفات NPZ الفعلية: **126 ملفاً لكل دقة**. 1 م: 1,318,159 عمود و7,984,607 voxel؛ 2 م: 329,511 عمود و998,056 voxel؛ 5 م: 52,693 عمود و105,889 voxel. النتائج مطابقة لكل manifest.
- مقارنة SHA-256 قبل الفحص وبعده: **806 ملفات محمية، صفر تغيير، صفر حذف، صفر إضافة ضمن المدخلات المحمية**. البيانات المفصلة في `preservation.json`.
- `git diff --check`: نجح، دون أخطاء whitespace. تنبيهات Git المتعلقة بتحويل LF/CRLF موجودة وليست إخفاق اختبار.

لم تُجرَ في هذه الجولة عملية voxelization للقلعة، ولا تعبئة حجمية، ولا دمج، ولا اختبار 1 م/2 م على مقياس مفترض. لم يُجرَ build أو اختبار متصفح تفاعلي جديد لأن ملفات Next.js وبيانات العرض لم تتغير؛ لم يُدّعَ نجاحهما في هذه الجولة. لا يوجد أمر lint مهيأ في المشروع.

الملفات المضافة لهذه الجولة فقط:

```text
processing/citadel_voxel/__init__.py
processing/citadel_voxel/preflight.py
processing/citadel_voxel/README.md
processing/tests/test_citadel_voxel_preflight.py
processing/citadel_voxel/reports/audit-20261026-final/REPORT.md
processing/citadel_voxel/reports/audit-20261026-final/inspection.json
processing/citadel_voxel/reports/audit-20261026-final/preservation.json
processing/citadel_voxel/reports/audit-20261026-final/validation.md
```

توجد أيضاً نسخة أولية من التقرير في `reports/audit-20261026T201915635349Z/` محفوظة دون استبدال. لم تتغير ملفات الواجهة أو المدينة أو المصدر؛ لا توجد ملفات نهائية تحتاج إلى استعادة من نسخة احتياطية لهذه الجولة.
