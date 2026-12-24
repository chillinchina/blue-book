/** Data helpers for the adulting guide library. */

export type GuideIconKey =
  | "wallet" | "receipt" | "fileText" | "piggyBank" | "creditCard" | "landmark" | "repeat" | "shieldAlert" | "calculator"
  | "home" | "key" | "camera" | "users" | "plug" | "wrench" | "bug" | "scale" | "sparkles" | "paintbrush"
  | "basket" | "chefHat" | "thermometer" | "utensils" | "package" | "tag" | "cookingPot" | "leaf" | "coffee"
  | "heart" | "stethoscope" | "pill" | "moon" | "bed" | "brain" | "smile" | "shield" | "syringe"
  | "briefcase" | "idCard" | "message" | "search" | "handshake" | "clock" | "star" | "door" | "calendar"
  | "listChecks" | "bookOpen" | "target" | "alarm" | "lock" | "phone" | "hardDrive" | "wifi" | "alert"
  | "flag" | "vote" | "gavel" | "shirt" | "trash" | "timer" | "bike" | "zap" | "hammer" | "map" | "party";

export interface AdultingGuide {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  icon: GuideIconKey;
  readMinutes: number;
  accent: string;
  steps: { title: string; body: string }[];
}

export const CATEGORY_LABELS: Record<string, string> = {
  money: "Money",
  housing: "Housing",
  food: "Food & kitchen",
  health: "Health",
  work: "Work & career",
  school: "School",
  digital: "Digital safety",
  relationships: "Relationships",
  civic: "Civic & admin",
  life: "Life maintenance",
};

export const CATEGORY_ACCENTS: Record<string, string> = {
  money: "bg-primary/10 text-primary",
  housing: "bg-coral/15 text-coral",
  food: "bg-lemon text-[#12151f]",
  health: "bg-mint/50 text-ink",
  work: "bg-primary/10 text-primary",
  school: "bg-lemon text-[#12151f]",
  digital: "bg-coral/15 text-coral",
  relationships: "bg-mint/50 text-ink",
  civic: "bg-primary/10 text-primary",
  life: "bg-lemon text-[#12151f]",
};

/** Compact guide builder: six or more [title, body] steps become a full guide. */
export function g(
  id: string,
  title: string,
  subtitle: string,
  category: keyof typeof CATEGORY_LABELS,
  icon: GuideIconKey,
  steps: [string, string][],
): AdultingGuide {
  const words = steps.reduce((sum, [, body]) => sum + body.split(/\s+/).length + 2, 0);
  return {
    id,
    title,
    subtitle,
    category,
    icon,
    readMinutes: Math.max(4, Math.ceil(words / 85)),
    accent: CATEGORY_ACCENTS[category] ?? "bg-primary/10 text-primary",
    steps: steps.map(([stepTitle, body]) => ({ title: stepTitle, body })),
  };
}
