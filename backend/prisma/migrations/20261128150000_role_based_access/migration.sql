-- Role-based access control, the assessment workflow, the security log and sample-data markers.

-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');

-- AlterEnum: assessment workflow actions in the change log
ALTER TYPE "AuditAction" ADD VALUE 'SUBMIT';
ALTER TYPE "AuditAction" ADD VALUE 'APPROVE';
ALTER TYPE "AuditAction" ADD VALUE 'REJECT';

-- AlterTable
ALTER TABLE "AuditEvent" ADD COLUMN     "actorId" UUID,
ADD COLUMN     "actorRole" TEXT;

-- AlterTable
ALTER TABLE "Building" ADD COLUMN     "heritageNotes" TEXT,
ADD COLUMN     "photos" JSONB;

-- AlterTable
ALTER TABLE "NetworkNode" ADD COLUMN     "district" TEXT,
ADD COLUMN     "source" TEXT;

-- AlterTable
ALTER TABLE "NetworkSegment" ADD COLUMN     "source" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "allAreas" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lockedUntil" TIMESTAMP(3),
ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "UtilityNetwork" ADD COLUMN     "source" TEXT;

-- CreateTable
CREATE TABLE "permissions" (
    "key" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "descriptionAr" TEXT,
    "descriptionEn" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "landing" TEXT NOT NULL DEFAULT 'dashboard',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "roleId" UUID NOT NULL,
    "permissionKey" TEXT NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("roleId","permissionKey")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("userId","roleId")
);

-- CreateTable
CREATE TABLE "neighborhoods" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "neighborhoods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_areas" (
    "userId" UUID NOT NULL,
    "neighborhoodId" UUID NOT NULL,

    CONSTRAINT "user_areas_pkey" PRIMARY KEY ("userId","neighborhoodId")
);

-- CreateTable
CREATE TABLE "assessments" (
    "id" UUID NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" UUID NOT NULL,
    "buildingId" UUID,
    "district" TEXT,
    "status" "AssessmentStatus" NOT NULL DEFAULT 'DRAFT',
    "changes" JSONB NOT NULL,
    "baseline" JSONB,
    "authorId" UUID NOT NULL,
    "reviewerId" UUID,
    "rejectionReason" TEXT,
    "submittedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_events" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "actorId" UUID,
    "actorEmail" TEXT,
    "actorRole" TEXT,
    "targetId" TEXT,
    "email" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "roles_key_key" ON "roles"("key");

-- CreateIndex
CREATE INDEX "user_roles_roleId_idx" ON "user_roles"("roleId");

-- CreateIndex
CREATE UNIQUE INDEX "neighborhoods_name_key" ON "neighborhoods"("name");

-- CreateIndex
CREATE INDEX "assessments_status_submittedAt_idx" ON "assessments"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "assessments_entityType_entityId_status_idx" ON "assessments"("entityType", "entityId", "status");

-- CreateIndex
CREATE INDEX "assessments_authorId_status_idx" ON "assessments"("authorId", "status");

-- CreateIndex
CREATE INDEX "assessments_district_idx" ON "assessments"("district");

-- CreateIndex
CREATE INDEX "security_events_createdAt_idx" ON "security_events"("createdAt");

-- CreateIndex
CREATE INDEX "security_events_type_createdAt_idx" ON "security_events"("type", "createdAt");

-- CreateIndex
CREATE INDEX "security_events_email_createdAt_idx" ON "security_events"("email", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_actorId_createdAt_idx" ON "AuditEvent"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "NetworkNode_district_idx" ON "NetworkNode"("district");

-- CreateIndex
CREATE INDEX "User_isActive_idx" ON "User"("isActive");

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permissionKey_fkey" FOREIGN KEY ("permissionKey") REFERENCES "permissions"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_areas" ADD CONSTRAINT "user_areas_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_areas" ADD CONSTRAINT "user_areas_neighborhoodId_fkey" FOREIGN KEY ("neighborhoodId") REFERENCES "neighborhoods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_buildingId_fkey" FOREIGN KEY ("buildingId") REFERENCES "Building"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "UtilityNetwork_minLongitude_minLatitude_maxLongitude_maxLatitud" RENAME TO "UtilityNetwork_minLongitude_minLatitude_maxLongitude_maxLat_idx";


-- ---------------------------------------------------------------------------------------------------------------
-- Data: the permission catalog and the seven system roles (src/access/catalog.ts; kept in sync at API startup).
-- ---------------------------------------------------------------------------------------------------------------
INSERT INTO "permissions" ("key", "area", "nameEn", "nameAr", "sortOrder") VALUES
  ('dashboard.view', 'overview', 'View the dashboard', 'عرض لوحة المعلومات', 0),
  ('map.view', 'overview', 'View the 3D map', 'عرض الخريطة ثلاثية الأبعاد', 1),
  ('buildings.view', 'data', 'View buildings', 'عرض المباني', 2),
  ('buildings.edit', 'data', 'Create and edit buildings (all fields)', 'إنشاء المباني وتعديلها (كل الحقول)', 3),
  ('roads.view', 'data', 'View roads', 'عرض الطرق', 4),
  ('roads.edit', 'data', 'Create and edit roads', 'إنشاء الطرق وتعديلها', 5),
  ('networks.view', 'data', 'View utility networks', 'عرض شبكات المرافق', 6),
  ('networks.edit', 'data', 'Create and edit networks, nodes and segments', 'إنشاء الشبكات والعقد والمقاطع وتعديلها', 7),
  ('notes.view', 'data', 'See internal notes', 'رؤية الملاحظات الداخلية', 8),
  ('records.delete', 'data', 'Delete and restore records', 'حذف السجلات واستعادتها', 9),
  ('areas.all', 'data', 'Every neighbourhood (no area limit)', 'كل الأحياء (دون تقييد بالمنطقة)', 10),
  ('costs.edit', 'fields', 'Edit repair cost fields', 'تعديل حقول تكلفة الإصلاح', 11),
  ('heritage.edit', 'fields', 'Edit heritage fields', 'تعديل حقول التراث', 12),
  ('assessments.submit', 'workflow', 'Submit damage assessments', 'تقديم كشوفات الأضرار', 13),
  ('assessments.approve', 'workflow', 'Approve or reject assessments', 'اعتماد الكشوفات أو رفضها', 14),
  ('export', 'reports', 'Export data (CSV, GeoJSON)', 'تصدير البيانات (CSV وGeoJSON)', 15),
  ('export.costs', 'reports', 'Export cost reports', 'تصدير تقارير التكاليف', 16),
  ('audit.view', 'reports', 'View the whole change log', 'عرض سجل التغييرات كاملًا', 17),
  ('audit.view_own', 'reports', 'View own changes in the change log', 'عرض تغييراتي في سجل التغييرات', 18),
  ('users.manage', 'admin', 'Manage users', 'إدارة المستخدمين', 19),
  ('roles.manage', 'admin', 'Manage roles and permissions', 'إدارة الأدوار والصلاحيات', 20),
  ('security.view', 'admin', 'View the security log', 'عرض سجل الأمان', 21),
  ('settings.manage', 'admin', 'Manage system settings and neighbourhoods', 'إدارة إعدادات النظام والأحياء', 22);
INSERT INTO "roles" ("id", "key", "nameAr", "nameEn", "descriptionAr", "descriptionEn", "isSystem", "landing", "updatedAt") VALUES
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'system_admin', 'مدير النظام', 'System administrator', 'كل شيء، بما في ذلك المستخدمون والأدوار والأحياء وسجل الأمان والإعدادات.', 'Everything, including users, roles, neighbourhoods, the security log and settings.', true, 'dashboard', CURRENT_TIMESTAMP),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'director', 'مدير / صاحب قرار', 'Director', 'يطّلع على كل البيانات، ويعتمد الكشوفات أو يرفضها، ويصدّر التقارير ويقرأ سجل التغييرات.', 'Sees all data, approves or rejects assessments, exports reports and reads the change log.', true, 'dashboard', CURRENT_TIMESTAMP),
  ('570f4767-a78a-5eff-9516-2272399be365', 'field_engineer', 'مهندس كشف ميداني', 'Field engineer', 'يقدّم كشوفات الأضرار لسجلات أحيائه؛ وتنتظر التغييرات المراجعة.', 'Submits damage assessments for records in their neighbourhoods; changes wait for review.', true, 'buildings', CURRENT_TIMESTAMP),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'reviewer', 'مراجع / مدقق', 'Reviewer', 'يقرأ كل البيانات ويعتمد الكشوفات المقدّمة أو يرفضها (مع سبب إلزامي للرفض).', 'Reads all data and approves or rejects submitted assessments (a reason is required to reject).', true, 'review', CURRENT_TIMESTAMP),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'cost_estimator', 'مقدّر تكاليف', 'Cost estimator', 'يقرأ كل البيانات ويعدّل حقول تكلفة الإصلاح فقط؛ ويصدّر تقارير التكاليف.', 'Reads all data and edits only the repair cost fields; exports cost reports.', true, 'costs', CURRENT_TIMESTAMP),
  ('9659c026-054e-5657-acad-9bcc813648a6', 'heritage_specialist', 'خبير آثار وتراث', 'Heritage specialist', 'يقرأ كل البيانات ويعدّل حقول التراث فقط.', 'Reads all data and edits only the heritage fields.', true, 'heritage', CURRENT_TIMESTAMP),
  ('1e273257-6507-56e3-9f6e-5f371d02d807', 'read_only_official', 'مسؤول للاطلاع', 'Read-only official', 'يطّلع على لوحة المعلومات والخريطة والقوائم. الملاحظات الداخلية مخفية.', 'Views the dashboard, the map and the lists. Internal notes are hidden.', true, 'dashboard', CURRENT_TIMESTAMP);
INSERT INTO "role_permissions" ("roleId", "permissionKey") VALUES
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'dashboard.view'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'map.view'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'buildings.view'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'buildings.edit'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'roads.view'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'roads.edit'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'networks.view'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'networks.edit'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'notes.view'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'records.delete'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'areas.all'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'costs.edit'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'heritage.edit'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'assessments.submit'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'assessments.approve'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'export'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'export.costs'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'audit.view'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'audit.view_own'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'users.manage'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'roles.manage'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'security.view'),
  ('4caf0e57-8cf1-5868-ad26-55385d76c7bf', 'settings.manage'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'dashboard.view'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'map.view'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'buildings.view'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'roads.view'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'networks.view'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'areas.all'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'notes.view'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'assessments.approve'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'export'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'export.costs'),
  ('49db3f47-4482-5136-9f9c-b79820628c46', 'audit.view'),
  ('570f4767-a78a-5eff-9516-2272399be365', 'dashboard.view'),
  ('570f4767-a78a-5eff-9516-2272399be365', 'map.view'),
  ('570f4767-a78a-5eff-9516-2272399be365', 'buildings.view'),
  ('570f4767-a78a-5eff-9516-2272399be365', 'roads.view'),
  ('570f4767-a78a-5eff-9516-2272399be365', 'networks.view'),
  ('570f4767-a78a-5eff-9516-2272399be365', 'notes.view'),
  ('570f4767-a78a-5eff-9516-2272399be365', 'assessments.submit'),
  ('570f4767-a78a-5eff-9516-2272399be365', 'audit.view_own'),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'dashboard.view'),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'map.view'),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'buildings.view'),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'roads.view'),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'networks.view'),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'areas.all'),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'notes.view'),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'assessments.approve'),
  ('750270cc-4eb1-5d33-94f5-7a15e2914a5e', 'audit.view'),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'dashboard.view'),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'map.view'),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'buildings.view'),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'roads.view'),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'networks.view'),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'areas.all'),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'notes.view'),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'costs.edit'),
  ('be0bac15-b6aa-5344-82de-07415e865d93', 'export.costs'),
  ('9659c026-054e-5657-acad-9bcc813648a6', 'dashboard.view'),
  ('9659c026-054e-5657-acad-9bcc813648a6', 'map.view'),
  ('9659c026-054e-5657-acad-9bcc813648a6', 'buildings.view'),
  ('9659c026-054e-5657-acad-9bcc813648a6', 'roads.view'),
  ('9659c026-054e-5657-acad-9bcc813648a6', 'networks.view'),
  ('9659c026-054e-5657-acad-9bcc813648a6', 'areas.all'),
  ('9659c026-054e-5657-acad-9bcc813648a6', 'notes.view'),
  ('9659c026-054e-5657-acad-9bcc813648a6', 'heritage.edit'),
  ('1e273257-6507-56e3-9f6e-5f371d02d807', 'dashboard.view'),
  ('1e273257-6507-56e3-9f6e-5f371d02d807', 'map.view'),
  ('1e273257-6507-56e3-9f6e-5f371d02d807', 'buildings.view'),
  ('1e273257-6507-56e3-9f6e-5f371d02d807', 'roads.view'),
  ('1e273257-6507-56e3-9f6e-5f371d02d807', 'networks.view'),
  ('1e273257-6507-56e3-9f6e-5f371d02d807', 'areas.all');

-- Neighbourhoods: every district already written on a record, plus the two OSM neighbourhood places in the map data.
INSERT INTO "neighborhoods" ("id", "name", "nameEn", "updatedAt")
SELECT gen_random_uuid(), d.name, NULL, CURRENT_TIMESTAMP FROM (
  SELECT btrim(district) AS name FROM "Building" UNION SELECT btrim(district) FROM "Road"
  UNION SELECT btrim(district) FROM "UtilityNetwork" UNION SELECT btrim(district) FROM "NetworkSegment"
) d WHERE nullif(d.name, '') IS NOT NULL ON CONFLICT ("name") DO NOTHING;
INSERT INTO "neighborhoods" ("id", "name", "nameEn", "updatedAt") VALUES
  (gen_random_uuid(), 'حي الكلاسة', 'Kallaseh district', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'حي ابن يعقوب', 'Ibn Yaqoub district', CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

-- Existing accounts: ADMIN becomes system_admin; EDITOR becomes field_engineer with every neighbourhood assigned and
-- the all-neighbourhoods flag, so records that have no district stay visible to them.
INSERT INTO "user_roles" ("userId", "roleId")
SELECT u.id, r.id FROM "User" u JOIN "roles" r ON r.key = CASE u.role WHEN 'ADMIN' THEN 'system_admin' ELSE 'field_engineer' END;
UPDATE "User" SET "allAreas" = true WHERE role = 'EDITOR';
INSERT INTO "user_areas" ("userId", "neighborhoodId")
SELECT u.id, n.id FROM "User" u CROSS JOIN "neighborhoods" n WHERE u.role = 'EDITOR';

-- The single-role column is replaced by user_roles.
DROP INDEX "User_role_isActive_idx";
ALTER TABLE "User" DROP COLUMN "role";
DROP TYPE "UserRole";
