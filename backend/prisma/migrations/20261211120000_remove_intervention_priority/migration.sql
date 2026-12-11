-- Removes the intervention priority feature (AHP + SAW). These three tables were used by nothing else.
-- Building data, assessments, settings and the change log (including past priority_config / priority_evaluation
-- entries) are left as they are.

-- DropTable
DROP TABLE "priority_evaluations";

-- DropTable
DROP TABLE "priority_scores";

-- DropTable
DROP TABLE "priority_configs";
