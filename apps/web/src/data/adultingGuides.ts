import type { AdultingGuide } from "./adultingGuideTypes";
import { MONEY_GUIDES } from "./guidesMoney";
import { HOUSING_GUIDES } from "./guidesHousing";
import { FOOD_GUIDES } from "./guidesFood";
import { HEALTH_GUIDES } from "./guidesHealth";
import { WORK_GUIDES } from "./guidesWork";
import { SCHOOL_GUIDES } from "./guidesSchool";
import { DIGITAL_GUIDES } from "./guidesDigital";
import { RELATIONSHIP_GUIDES } from "./guidesRelationships";
import { CIVIC_GUIDES } from "./guidesCivic";
import { LIFE_GUIDES } from "./guidesLife";

/** 200 adulting guides, grouped by category. */
export const ADULTING_GUIDES: AdultingGuide[] = [
  ...MONEY_GUIDES,
  ...HOUSING_GUIDES,
  ...FOOD_GUIDES,
  ...HEALTH_GUIDES,
  ...WORK_GUIDES,
  ...SCHOOL_GUIDES,
  ...DIGITAL_GUIDES,
  ...RELATIONSHIP_GUIDES,
  ...CIVIC_GUIDES,
  ...LIFE_GUIDES,
];

export { CATEGORY_LABELS } from "./adultingGuideTypes";
export type { AdultingGuide, GuideIconKey } from "./adultingGuideTypes";
