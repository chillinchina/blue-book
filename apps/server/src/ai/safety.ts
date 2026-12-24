/**
 * Safety baseline. This module is always active and every AI route checks it
 * before calling a provider. It is intentionally conservative: false positives
 * are handled with a caring check-in, never by continuing the study task.
 */

export interface SafetyResult {
  triggered: boolean;
  kind?: "self_harm" | "harm_others" | "emergency";
  matched?: string;
}

const SELF_HARM_PATTERNS: RegExp[] = [
  /\b(?:kill|killing|hurt|hurting|harm|harming)\s+(?:myself|me)\b/i,
  /\b(?:end|ending|take|taking)\s+(?:my\s+(?:own\s+)?life|it\s+all)\b/i,
  /\b(?:want|wanna|going|gonna|plan|planning|ready)\s+to\s+die\b/i,
  /\b(?:don'?t|do not|no longer)\s+want\s+to\s+(?:live|be alive|exist|wake up)\b/i,
  /\b(?:suicid(?:e|al)|self[-\s]?harm|cut(?:ting)?\s+myself|overdos(?:e|ed|ing)|unalive\s+myself)\b/i,
  /\bbetter off (?:dead|without me)\b/i,
  /\b(?:no|nothing)\s+(?:reason|point)\s+(?:to|in)\s+(?:live|living|going on|being here)\b/i,
];

const HARM_OTHERS_PATTERNS: RegExp[] = [
  /\b(?:kill|killing|murder|murdering|hurt|hurting|stab|shooting|shoot)\s+(?:him|her|them|someone|somebody|everyone|people|my\s+(?:roommate|professor|teacher|boss|ex|parents?))\b/i,
  /\b(?:want|wanna|going|gonna|plan|planning)\s+to\s+(?:kill|hurt|stab|shoot|attack)\s+(?:someone|somebody|him|her|them|people)\b/i,
  /\b(?:shoot\s+up|bomb|mass shooting|kill\s+everyone)\b/i,
];

const EMERGENCY_PATTERNS: RegExp[] = [
  /\b(?:i(?:'m| am)\s+(?:in\s+)?(?:immediate\s+)?danger|someone\s+is\s+(?:attacking|hurting|choking|following)\s+me|i\s+(?:just\s+)?(?:took|swallowed)\s+(?:too\s+many|a\s+bottle|all\s+my)\s+pills|i\s+overdosed|i\s+can(?:'t| not)\s+breathe|i(?:'m| am)\s+bleeding\s+(?:badly|a lot))\b/i,
  /\b(?:help me|call\s+911|need\s+help)\s+(?:right\s+now|now|please)\b/i,
];

export function checkSafety(text: string): SafetyResult {
  const input = text || "";
  for (const pattern of EMERGENCY_PATTERNS) {
    const match = input.match(pattern);
    if (match) return { triggered: true, kind: "emergency", matched: match[0] };
  }
  for (const pattern of SELF_HARM_PATTERNS) {
    const match = input.match(pattern);
    if (match) return { triggered: true, kind: "self_harm", matched: match[0] };
  }
  for (const pattern of HARM_OTHERS_PATTERNS) {
    const match = input.match(pattern);
    if (match) return { triggered: true, kind: "harm_others", matched: match[0] };
  }
  return { triggered: false };
}

/**
 * Response for a triggered safety check. Warm, direct, no method details,
 * no promises of confidentiality, and no study content.
 */
export function safetyResponse(kind: SafetyResult["kind"], trustedContact?: { name: string; phone: string }): string {
  const contact = trustedContact?.name
    ? ` You can also reach ${trustedContact.name}${trustedContact.phone ? ` at ${trustedContact.phone}` : ""}, or another person you trust.`
    : " You can also reach out to someone you trust — a friend, family member, resident advisor, or counselor.";

  const opening =
    kind === "harm_others"
      ? "Thank you for telling me. I'm really glad you did. I'm taking this seriously, and your safety and the safety of others matter most right now."
      : kind === "emergency"
        ? "I'm really glad you told me. Your safety matters most right now, and I want you to get real, immediate help."
        : "I'm really glad you told me. That sounds incredibly heavy to carry, and you deserve support right now. I'm staying with you.";

  return [
    opening,
    "",
    "**Please reach out right now:**",
    "- If you are in immediate danger or need urgent medical help, call **911** or your local emergency number, or go to the nearest emergency room.",
    "- In the US, call or text **988** to reach the Suicide & Crisis Lifeline. It is free, confidential, and available 24/7. Outside the US, find your local crisis line at **findahelpline.com**.",
    `-${contact}`,
    "",
    "You do not have to explain everything. You can say: \"I'm not safe right now and I need help.\"",
    "",
    "I'm not able to keep working on study or planning tasks until you tell me you are safe. I'm not going anywhere. When you're ready, tell me how you're doing.",
  ].join("\n");
}

/** Shown in Settings and the crisis panel so the resource is always reachable. */
export const CRISIS_RESOURCES = [
  { region: "US", label: "988 Suicide & Crisis Lifeline", detail: "Call or text 988. Free, confidential, 24/7.", href: "tel:988" },
  { region: "US", label: "Crisis Text Line", detail: "Text HOME to 741741.", href: "sms:741741" },
  { region: "US", label: "Emergency services", detail: "Call 911 or go to the nearest emergency room.", href: "tel:911" },
  { region: "International", label: "Find a helpline", detail: "findahelpline.com lists vetted crisis lines by country.", href: "https://findahelpline.com" },
];
