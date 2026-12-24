import type {
  AIProvider,
  AIMessage,
  ChatOptions,
  StructuredOptions,
  TranscriptionResult,
  SpeechScore,
  SpeechAudio,
  ExtractedText,
  EmbedOptions,
} from "./types";
import { checkSafety } from "./safety";
import { splitSentences, keyTerms, stripMarkdown, normalizeWhitespace, htmlToText } from "../text";
import { extractPdfText } from "./pdf";

/* ------------------------------------------------------------------ */
/* Deterministic text helpers                                          */
/* ------------------------------------------------------------------ */

export interface MockFact {
  term: string;
  definition: string;
  sentence: string;
}

const DEFINITION_RE =
  /^(?:the\s+|a\s+|an\s+)?([A-Za-z][A-Za-z0-9\s\-/()]{2,58}?)\s+(?:is|are|means|refers to|is defined as|describes|occurs when|happens when|can be defined as)\s+(.{14,320})$/i;

/** Pull "X is Y" style facts out of a passage. Used by cards, quizzes and guides. */
export function extractFacts(text: string, limit = 12): MockFact[] {
  const clean = normalizeWhitespace(stripMarkdown(text));
  const sentences = splitSentences(clean).filter((s) => s.length >= 28);
  const facts: MockFact[] = [];
  const seenTerms = new Set<string>();

  for (const sentence of sentences) {
    const trimmed = sentence.replace(/^[-*\d.)\s]+/, "").trim();
    const colon = trimmed.match(/^([A-Za-z][A-Za-z0-9\s\-/()]{2,48}):\s+(.{16,320})$/);
    if (colon) {
      const term = cleanupTerm(colon[1]);
      if (term && isGoodTerm(term) && !seenTerms.has(term.toLowerCase())) {
        seenTerms.add(term.toLowerCase());
        facts.push({ term, definition: endSentence(colon[2]), sentence: trimmed });
        if (facts.length >= limit) break;
        continue;
      }
    }
    const match = trimmed.match(DEFINITION_RE);
    if (match) {
      const term = cleanupTerm(match[1]);
      const definition = endSentence(match[2]);
      if (term && isGoodTerm(term) && term.split(" ").length <= 6 && !seenTerms.has(term.toLowerCase())) {
        seenTerms.add(term.toLowerCase());
        facts.push({ term, definition, sentence: trimmed });
        if (facts.length >= limit) break;
      }
    }
  }

  // Fall back to key terms with the sentence that contains them.
  if (facts.length < limit) {
    for (const term of keyTerms(clean, 20)) {
      if (facts.length >= limit) break;
      if (seenTerms.has(term.toLowerCase())) continue;
      const sentence = sentences.find((s) => s.toLowerCase().includes(term.toLowerCase()));
      if (!sentence) continue;
      seenTerms.add(term.toLowerCase());
      facts.push({ term, definition: sentence, sentence });
    }
  }
  return facts;
}

function cleanupTerm(raw: string): string {
  return raw
    .replace(/^(the|a|an)\s+/i, "")
    .replace(/\s+/g, " ")
    .replace(/[.,;:]$/, "")
    .trim();
}

/** Reject clause openers like "Today we" or "In this" that look like "X is Y" but are not concepts. */
function isGoodTerm(term: string): boolean {
  if (!term || term.length < 3) return false;
  if (term.split(/\s+/).length > 5) return false;
  if (/^(today|in this|in the|this|that|these|those|there|here|now|next|first|second|third|then|so|but|and|also|finally|we|you|they|it|he|she|i|our|my|your|its|his|her|their|one|some|many|most|each|every|when|while|after|before|because|keep|remember|imagine|suppose|consider)\b/i.test(term)) return false;
  // Colon-introduced clauses ("Mitosis itself has four stages: ...") are sentences, not concepts.
  if (/\b(has|have|had|was|were|are|is|can|could|will|would|should|do|does|did|means|refers|describes|occurs|happens|includes|involves|shows|gives|makes|takes|uses)\b/i.test(term)) return false;
  return true;
}

function endSentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function simpleTitle(text: string, fallback: string): string {
  const first = splitSentences(text)[0] ?? "";
  const fromHeading = text.match(/^\s*#\s+(.+)$/m)?.[1];
  if (fromHeading) return fromHeading.trim().slice(0, 80);
  if (first) {
    const words = first.split(" ").slice(0, 8).join(" ").replace(/[.,;:!?]$/, "");
    return words.length > 8 ? words : `${words}`;
  }
  return fallback;
}

function pickTopic(text: string): string {
  return keyTerms(text, 1)[0] ?? "this topic";
}

/* ------------------------------------------------------------------ */
/* Flashcards                                                          */
/* ------------------------------------------------------------------ */

export interface GeneratedCard {
  type: "basic" | "cloze" | "multiple_choice";
  front: string;
  back: string;
  data?: Record<string, unknown>;
  tags: string[];
}

export function generateFlashcardsFromText(
  text: string,
  options: { count?: number; tags?: string[] } = {},
): GeneratedCard[] {
  const count = Math.max(1, Math.min(30, options.count ?? 8));
  const tags = options.tags ?? [];
  const facts = extractFacts(text, Math.max(count * 2, 12));
  const cards: GeneratedCard[] = [];
  const seen = new Set<string>();
  const sentences = splitSentences(text).filter((s) => s.length >= 30);

  const push = (card: GeneratedCard) => {
    const key = `${card.type}:${card.front.toLowerCase()}`;
    if (seen.has(key) || cards.length >= count) return;
    seen.add(key);
    cards.push({ ...card, tags });
  };

  // Definitions become basic cards; alternate with cloze cards for variety.
  for (const fact of facts) {
    if (cards.length >= count) break;
    if (cards.length % 2 === 0) {
      push({ type: "basic", front: `What is ${fact.term}?`, back: fact.definition, tags });
    } else {
      const cloze = makeCloze(fact.sentence, fact.term);
      if (cloze) push({ type: "cloze", front: cloze, back: fact.term, tags });
      else push({ type: "basic", front: `What is ${fact.term}?`, back: fact.definition, tags });
    }
  }

  // Fill the rest with cloze cards built from the remaining sentences.
  for (const sentence of sentences) {
    if (cards.length >= count) break;
    const lowered = sentence.toLowerCase();
    const covered = cards.some((card) => lowered.includes(card.back.toLowerCase().replace(/\.$/, "")));
    const terms = keyTerms(sentence, 12).filter((t) => t.length >= 4);
    const term = terms.find((t) => !covered) ?? terms[0];
    if (!term) continue;
    const cloze = makeCloze(sentence, term);
    if (cloze) {
      push({ type: "cloze", front: cloze, back: term, tags });
    } else {
      push({ type: "basic", front: `What does the lecture say about "${term}"?`, back: sentence, tags });
    }
  }

  // Last resort for very short passages: turn the main sentence into a card.
  if (cards.length < count && sentences[0]) {
    push({
      type: "basic",
      front: "What is the main idea of this passage?",
      back: sentences[0],
      tags,
    });
  }
  return cards.slice(0, count);
}

function makeCloze(sentence: string, term: string): string | null {
  if (!term) return null;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`\\b${escaped}\\b`, "i");
  if (!regex.test(sentence)) return null;
  const replaced = sentence.replace(regex, `{{c1::${term}}}`);
  return replaced.trim();
}

/* ------------------------------------------------------------------ */
/* Quizzes                                                             */
/* ------------------------------------------------------------------ */

export interface GeneratedQuestion {
  type: "multiple_choice" | "short_answer" | "essay";
  prompt: string;
  options?: string[];
  correctIndex?: number;
  answer: string;
  explanation: string;
  optionRationales?: string[];
  rubric?: { criterion: string; weight: number; detail: string }[];
  topic: string;
  points: number;
}

const GENERIC_DISTRACTORS = [
  "It has no effect on the outcome being studied.",
  "It only applies outside the context covered in the course.",
  "It is the opposite of the process described in the notes.",
  "It is a minor detail that is never tested.",
];

export function generateQuizFromText(
  text: string,
  options: { count?: number; difficulty?: string; title?: string } = {},
): { title: string; questions: GeneratedQuestion[] } {
  const count = Math.max(3, Math.min(20, options.count ?? 6));
  const facts = extractFacts(text, 20);
  const sentences = splitSentences(text).filter((s) => s.length >= 30);
  const clean = normalizeWhitespace(stripMarkdown(text));
  const difficulty = options.difficulty ?? "medium";
  const title = options.title || simpleTitle(clean, "Practice quiz");

  if (facts.length === 0 && sentences.length === 0) {
    return { title, questions: [] };
  }

  const questions: GeneratedQuestion[] = [];
  const mcCount = Math.max(1, Math.round(count * 0.6));
  const shortCount = Math.max(1, Math.round(count * 0.2));
  const termPool = facts.map((f) => f.term);

  // Multiple choice questions built from definitions and cloze sentences.
  for (let i = 0; i < mcCount; i += 1) {
    const fact = facts[i % Math.max(1, facts.length)];
    if (fact) {
      const correct = fact.definition;
      const others = facts.filter((f) => f.term !== fact.term).map((f) => f.definition);
      const distractors: string[] = [];
      for (const candidate of others) {
        if (candidate.toLowerCase() !== correct.toLowerCase() && !distractors.includes(candidate)) {
          distractors.push(candidate);
        }
      }
      let g = 0;
      while (distractors.length < 3 && g < GENERIC_DISTRACTORS.length) {
        if (!distractors.includes(GENERIC_DISTRACTORS[g])) distractors.push(GENERIC_DISTRACTORS[g]);
        g += 1;
      }
      const raw = [correct, ...distractors.slice(0, 3)];
      // Deterministic shuffle so the right answer is not always first.
      const shift = (i + raw.length) % raw.length;
      const choices = [...raw.slice(shift), ...raw.slice(0, shift)];
      const correctIndex = choices.indexOf(correct);
      const optionRationales = choices.map((choice, index) =>
        index === correctIndex
          ? `Correct. ${choice}`
          : `Not quite. This does not match the definition in your notes. The notes describe ${fact.term} as: ${correct}`,
      );
      questions.push({
        type: "multiple_choice",
        prompt: `Which of the following best describes ${fact.term}?`,
        options: choices,
        correctIndex,
        answer: correct,
        explanation: `${fact.term} is defined as: ${correct} The other choices either describe a different idea from the notes or are not supported by the source.`,
        optionRationales,
        topic: fact.term,
        points: 1,
      });
      continue;
    }
    // Cloze multiple choice when the text has no clear definitions.
    const sentence = sentences[i % sentences.length];
    const terms = keyTerms(sentence, 6);
    const answer = terms[0] ?? "the main idea";
    const blanked = makeCloze(sentence, answer) ?? sentence;
    const distractors = [...new Set([...terms.slice(1), ...termPool, "mitochondria", "photosynthesis", "inflation", "opportunity cost"])]
      .filter((t) => t.toLowerCase() !== answer.toLowerCase())
      .slice(0, 3);
    while (distractors.length < 3) distractors.push(["hypothesis", "variable", "equilibrium", "catalyst"][distractors.length] ?? "none of these");
    const choices = [answer, ...distractors];
    const correctIndex = 0;
    questions.push({
      type: "multiple_choice",
      prompt: `Which word or phrase best completes this statement from your notes?\n\n"${blanked.replace(/\{\{c1::([^}]+)\}\}/g, "____")}"`,
      options: choices,
      correctIndex,
      answer,
      explanation: `The complete statement is: "${sentence}"`,
      optionRationales: choices.map((choice, index) =>
        index === correctIndex
          ? `Correct — it completes the statement as written in your notes.`
          : `Not quite. "${choice}" is a related term, but it does not fit the meaning of this statement.`,
      ),
      topic: answer,
      points: 1,
    });
  }

  // Short answer questions.
  for (let i = questions.length; i < mcCount + shortCount && i < count; i += 1) {
    const fact = facts[i % Math.max(1, facts.length)];
    if (fact) {
      questions.push({
        type: "short_answer",
        prompt: `Explain ${fact.term} in your own words. Then name one example or detail from your notes.`,
        answer: fact.definition,
        explanation: `A strong answer captures the core idea: ${fact.definition}`,
        topic: fact.term,
        points: 2,
      });
    } else {
      const sentence = sentences[i % sentences.length];
      const topic = keyTerms(sentence, 1)[0] ?? "the passage";
      questions.push({
        type: "short_answer",
        prompt: `In 2–3 sentences, explain the role of ${topic} in this material.`,
        answer: sentence,
        explanation: `Look for the main claim in the notes: ${sentence}`,
        topic,
        points: 2,
      });
    }
  }

  // Essay question with a rubric.
  while (questions.length < count) {
    const a = facts[0]?.term ?? termPool[0] ?? pickTopic(clean);
    const b = facts[1]?.term ?? termPool[1] ?? "a second key idea from the unit";
    questions.push({
      type: "essay",
      prompt: `Discuss how ${a} and ${b} connect in this unit. Use at least two pieces of evidence from your notes and explain why they matter.`,
      answer: `A complete essay explains ${a}, explains ${b}, and builds a clear argument about how they relate, using evidence from the source.`,
      explanation: "Use the rubric to check that you defined both ideas, connected them, and supported the connection with evidence.",
      rubric: [
        { criterion: "Accuracy", weight: 40, detail: `Correctly explains ${a} and ${b} without major errors.` },
        { criterion: "Connection", weight: 30, detail: "Builds an explicit, logical link between the two ideas." },
        { criterion: "Evidence", weight: 20, detail: "Uses at least two specific details or examples from the material." },
        { criterion: "Clarity", weight: 10, detail: "Organized with a short introduction and clear paragraphs." },
      ],
      topic: `${a} & ${b}`,
      points: 5,
    });
  }

  return { title, questions: questions.slice(0, count) };
}

/* ------------------------------------------------------------------ */
/* Study guide / summary / outline / concept map                       */
/* ------------------------------------------------------------------ */

export function generateStudyGuide(text: string): {
  keyTerms: { term: string; definition: string }[];
  examQuestions: { question: string; type: string; why: string }[];
  summary: string;
} {
  const clean = normalizeWhitespace(stripMarkdown(text));
  const facts = extractFacts(clean, 10);
  const sentences = splitSentences(clean);

  const keyTerms = facts.slice(0, 8).map((f) => ({ term: f.term, definition: f.definition }));
  for (const term of keyTerms.length < 6 ? keyTermsPool(clean, 6 - keyTerms.length) : []) {
    if (!keyTerms.some((k) => k.term.toLowerCase() === term.term.toLowerCase())) keyTerms.push(term);
  }

  const examQuestions = keyTerms.slice(0, 5).map((item, index) => ({
    question:
      index % 2 === 0
        ? `Define ${item.term} and explain why it matters in this unit.`
        : `How would you use the idea of ${item.term} to explain a real example?`,
    type: index % 2 === 0 ? "Short answer" : "Application",
    why: `Your notes define ${item.term} as: ${item.definition}`,
  }));
  if (examQuestions.length < 4) {
    examQuestions.push({
      question: "Summarize the main argument of this lecture in three sentences.",
      type: "Essay",
      why: "Tests whether you can connect the details into one picture.",
    });
  }

  const summarySentences = sentences.slice(0, Math.min(4, Math.max(1, sentences.length)));
  const summary =
    summarySentences.join(" ") ||
    clean.slice(0, 480) ||
    "Add a transcript or notes to generate a summary.";

  return { keyTerms, examQuestions, summary };
}

function keyTermsPool(text: string, limit: number): { term: string; definition: string }[] {
  const sentences = splitSentences(text);
  const existing = new Set(extractFacts(text, 10).map((f) => f.term.toLowerCase()));
  const out: { term: string; definition: string }[] = [];
  for (const term of keyTerms(text, 20)) {
    if (out.length >= limit) break;
    if (existing.has(term.toLowerCase())) continue;
    const sentence = sentences.find((s) => s.toLowerCase().includes(term.toLowerCase())) ?? sentences[0];
    if (sentence) out.push({ term, definition: sentence });
  }
  return out;
}

export function generateConceptMap(text: string): {
  nodes: { id: string; label: string; group: number }[];
  edges: { source: string; target: string; label: string }[];
} {
  const clean = normalizeWhitespace(stripMarkdown(text));
  const terms = keyTerms(clean, 7);
  const nodes = terms.map((label, index) => ({ id: `n${index}`, label, group: index % 3 }));
  if (nodes.length === 0) {
    return { nodes: [{ id: "n0", label: "Main idea", group: 0 }], edges: [] };
  }
  const sentences = splitSentences(clean);
  const edges: { source: string; target: string; label: string }[] = [];
  for (let i = 1; i < nodes.length; i += 1) {
    const source = nodes[0];
    const target = nodes[i];
    const sentence = sentences.find(
      (s) => s.toLowerCase().includes(source.label.toLowerCase()) && s.toLowerCase().includes(target.label.toLowerCase()),
    );
    edges.push({
      source: source.id,
      target: target.id,
      label: sentence && /because|causes|leads|results|produces|requires/i.test(sentence) ? "linked in your notes" : "related",
    });
  }
  return { nodes, edges };
}

export function generateOutline(text: string): { sections: { heading: string; points: string[] }[] } {
  const facts = extractFacts(text, 12);
  const sentences = splitSentences(text);
  const sections: { heading: string; points: string[] }[] = [];
  const chunks: string[][] = [];
  for (let i = 0; i < sentences.length; i += 3) chunks.push(sentences.slice(i, i + 3));
  if (chunks.length === 0) {
    return { sections: [{ heading: "Main idea", points: stripMarkdown(text).split("\n").filter(Boolean).slice(0, 5) }] };
  }
  chunks.forEach((group, index) => {
    const fact = facts[index];
    sections.push({
      heading: fact ? fact.term.charAt(0).toUpperCase() + fact.term.slice(1) : `Key idea ${index + 1}`,
      points: group.map((point) => point.replace(/\s+/g, " ").slice(0, 220)),
    });
  });
  return { sections: sections.slice(0, 8) };
}

export function summarizeText(text: string, depth: "short" | "deep" = "short"): string {
  const sentences = splitSentences(text);
  const facts = extractFacts(text, 6);
  if (sentences.length === 0) return stripMarkdown(text).slice(0, 400) || "There is not enough text to summarize yet.";
  if (depth === "short") {
    return sentences.slice(0, 2).join(" ");
  }
  const points = facts.slice(0, 5).map((f) => `- **${f.term}:** ${f.definition}`);
  return [
    sentences.slice(0, 2).join(" "),
    "",
    "Key ideas:",
    ...(points.length ? points : sentences.slice(1, 5).map((s) => `- ${s}`)),
    "",
    `In short: ${sentences[sentences.length - 1]}`,
  ].join("\n");
}

/* ------------------------------------------------------------------ */
/* Lecture transcripts                                                 */
/* ------------------------------------------------------------------ */

interface ScriptSegment {
  text: string;
}

function lectureScript(title: string, className: string): string[] {
  const t = `${title} ${className}`.toLowerCase();
  if (/mitos|cell|meios|biolog|chromosome/.test(t)) {
    return [
      "Today we are going to walk through mitosis, the process that divides one cell's copied DNA into two genetically identical daughter cells. Keep the big question in mind: how does a cell copy everything accurately and then split it evenly?",
      "First, the cell cycle has two broad parts: interphase and the mitotic phase. Interphase is the growth and preparation period, and it includes G1, S, and G2. DNA replication happens during S phase, so by the time mitosis starts, each chromosome has two identical sister chromatids joined at the centromere.",
      "Mitosis itself has four main stages: prophase, metaphase, anaphase, and telophase. In prophase, chromatin condenses into visible chromosomes, the nucleolus disappears, and the mitotic spindle begins to form from centrosomes. The nuclear envelope breaks down later in prometaphase.",
      "Metaphase is the stage where chromosomes line up along the metaphase plate, the imaginary plane midway between the two spindle poles. The spindle checkpoint happens here. It is a quality-control pause: the cell will not move on until every kinetochore is attached to spindle fibers and under tension.",
      "During anaphase, sister chromatids separate and are pulled toward opposite poles by shortening kinetochore microtubules. This is the moment when each chromatid becomes its own chromosome. In telophase, two new nuclei form, the chromosomes decondense, and the spindle breaks down.",
      "Cytokinesis is different from mitosis. Mitosis divides the nucleus, while cytokinesis divides the cytoplasm. In animal cells, a contractile ring of actin and myosin pinches the cell into two. In plant cells, a cell plate forms instead because the rigid cell wall cannot pinch inward.",
      "Cancer is closely connected to this topic. Proto-oncogenes normally promote controlled cell division, while tumor suppressor genes, such as p53, stop the cycle when DNA is damaged. When these controls fail, cells can divide without stopping. That is why the spindle checkpoint matters so much.",
      "For the exam, practice drawing each stage and labeling the spindle, centromere, and sister chromatids. Also be ready to compare mitosis with meiosis: mitosis makes two identical diploid cells, while meiosis makes four genetically different haploid gametes. Does that distinction make sense so far?",
    ];
  }
  if (/psych|memory|learning|condition|behavior/.test(t)) {
    return [
      "Today's topic is learning and memory in psychology. We will focus on classical conditioning, operant conditioning, and how memory is encoded, stored, and retrieved.",
      "Classical conditioning is learning in which a neutral stimulus comes to trigger a response after it is paired with a stimulus that already produces that response. Pavlov's dogs are the classic example: a tone was paired with food until the tone alone caused salivation.",
      "In classical conditioning, the unconditioned stimulus is the food, and the unconditioned response is salivation to food. The conditioned stimulus is the tone after learning, and the conditioned response is salivation to the tone. Acquisition is the initial learning phase, and extinction happens when the conditioned stimulus is repeatedly presented without the unconditioned stimulus.",
      "Operant conditioning is learning based on consequences. Reinforcement increases the likelihood of a behavior, while punishment decreases it. Positive means adding something, and negative means removing something. So negative reinforcement is not punishment: it strengthens a behavior by taking away an unpleasant state.",
      "Schedules of reinforcement matter. Continuous reinforcement is fastest for initial learning, but partial reinforcement, especially variable ratio, produces behavior that is very resistant to extinction. That is one reason slot machines are so compelling.",
      "Memory has three processes: encoding, storage, and retrieval. Encoding is getting information into memory, storage is keeping it over time, and retrieval is getting it back out. Attention and elaboration during encoding strongly predict later recall.",
      "The working memory model separates short-term storage from active manipulation. Short-term memory holds only a few items for a short time unless they are rehearsed or chunked. Long-term memory has essentially unlimited capacity, and retrieval cues are often what decide whether we remember something.",
      "For exam questions, practice identifying which process or consequence is operating in a new scenario. Ask yourself: what behavior changed, what came before it, and what came after it? That will keep the terminology straight."
    ];
  }
  if (/econ|supply|demand|market|macro|micro|finance/.test(t)) {
    return [
      "Today we are covering supply, demand, and market equilibrium. The goal is to predict how a market changes when a condition shifts, without confusing a movement along a curve with a shift of the curve.",
      "Demand is the relationship between the price of a good and the quantity consumers are willing and able to buy, holding everything else constant. The law of demand says that as price rises, quantity demanded falls, other things being equal.",
      "A change in price causes a movement along the demand curve. A change in a non-price factor, such as income, tastes, the price of substitutes, or expectations, causes the demand curve itself to shift. This distinction is the most common exam trap.",
      "Supply is the relationship between price and the quantity producers are willing to sell. A supply curve shifts when input prices, technology, taxes, or the number of sellers change. An improvement in technology typically shifts supply to the right.",
      "Market equilibrium occurs where quantity supplied equals quantity demanded. At a price above equilibrium, there is a surplus, which pushes price down. At a price below equilibrium, there is a shortage, which pushes price up.",
      "Elasticity measures how responsive quantity is to a change in price. Demand is elastic when a one percent price increase causes a larger percentage drop in quantity demanded. Demand tends to be more elastic when close substitutes exist or when the good takes a large share of the budget.",
      "When both curves shift, the effect on one variable is certain and the other is ambiguous. For example, if demand and supply both increase, equilibrium quantity definitely rises, but the effect on price depends on which shift is larger.",
      "For the problem set, always draw the initial equilibrium, shift the correct curve, mark the new equilibrium, and then state the predicted change in price and quantity. Label every axis."
    ];
  }
  if (/chem|thermo|enthalpy|entropy|reaction|atom|bond/.test(t)) {
    return [
      "Today we are introducing thermodynamics in chemistry. Thermodynamics lets us predict whether a reaction can happen and how much energy it releases or absorbs, without tracking every individual collision.",
      "The first law of thermodynamics is conservation of energy: energy cannot be created or destroyed, only transferred or transformed. The change in internal energy of a system equals heat added to the system plus work done on the system.",
      "Enthalpy is the heat content of a system at constant pressure. An exothermic reaction has a negative enthalpy change because it releases heat to the surroundings. An endothermic reaction has a positive enthalpy change because it absorbs heat.",
      "Entropy is a measure of the number of ways energy and particles can be arranged in a system. The second law of thermodynamics says that the total entropy of an isolated system never decreases. Reactions tend to favor states with more microstates, which we often describe as more disorder.",
      "Gibbs free energy combines enthalpy and entropy into one criterion. The equation is delta G equals delta H minus T delta S. A negative delta G means the reaction is spontaneous under those conditions, but spontaneous does not mean fast.",
      "Activation energy is the energy barrier a reaction must overcome to proceed. A catalyst lowers the activation energy without being consumed and without changing the overall enthalpy or free energy change of the reaction.",
      "Equilibrium is reached when the forward and reverse reaction rates are equal, so concentrations stop changing. The equilibrium constant K describes the ratio of products to reactants at equilibrium, and it depends on temperature.",
      "For problems, first identify what is being held constant, then check the sign of enthalpy, entropy, and temperature. Use units throughout, and remember that spontaneity can change when temperature changes."
    ];
  }
  return [
    `Today's lecture is about ${title || "our current topic"}${className ? ` in ${className}` : ""}. We will build the big picture first, then work through the details you need for the exam.`,
    `${title || "This topic"} is best understood as a system with a few core ideas that connect to each other. A system is a set of related parts that work together, and a model is a simplified way to describe how those parts behave.`,
    `The first core idea is context. Context is the set of conditions that shape how ${title || "the topic"} works in a particular case. When you study, always ask what conditions are being assumed, because changing them can change the conclusion.`,
    `The second core idea is evidence. Evidence is information that supports or challenges a claim. In this unit, every explanation should be tied to a specific example or observation rather than to a general impression.`,
    `A common mistake is to memorize isolated facts without connecting them. Instead, build a cause-and-effect chain: what starts the process, what changes next, and what the result looks like. That chain is what exam questions usually test.`,
    `We also looked at a method for solving problems in this area. First, restate the question in your own words. Second, list what is known and what is unknown. Third, choose the principle that links them. Fourth, check whether the answer has sensible units and magnitude.`,
    `Finally, connect this lecture to the previous one. The earlier material gives you the vocabulary, and today's material gives you the process. Your study guide should show both the definitions and one worked example for each key term.`,
    `Before the next class, review the key terms and try one application question without looking at your notes. If you can explain the main idea to a classmate in two minutes, you are ready. Write down anything that still feels fuzzy and bring it to office hours.`,
  ];
}

function buildTranscript(title: string, className: string, durationSec: number): TranscriptionResult {
  const script = lectureScript(title, className);
  // Give later, denser segments a little more time while keeping timestamps monotonic.
  const weights = script.map((_, index) => 0.8 + (index % 3) * 0.15);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const duration = durationSec > 0 ? durationSec : 600;
  let cursor = 0;
  const segments = script.map((text, index) => {
    const share = (weights[index] / totalWeight) * duration;
    const start = Math.round(cursor * 10) / 10;
    const end = Math.min(duration, Math.round((cursor + share) * 10) / 10);
    cursor += share;
    return { start, end, text, speaker: "Instructor" };
  });
  return {
    text: segments.map((s) => s.text).join(" "),
    segments,
    language: "en",
    mock: true,
  };
}

/* ------------------------------------------------------------------ */
/* Chat responses                                                      */
/* ------------------------------------------------------------------ */

const MINI_EXPLANATIONS: Record<string, string[]> = {
  mitosis: [
    "Mitosis is how one cell splits its copied DNA into two identical cells. Think of it as copying a document, then splitting the copies into two folders at the same time.",
    "The stages are prophase (chromosomes condense), metaphase (they line up at the middle), anaphase (sister chromatids pull apart), and telophase (two nuclei form). Cytokinesis then splits the cytoplasm.",
    "Check yourself: why does the spindle checkpoint pause the cell at metaphase? Because the cell waits until every chromosome is attached correctly before pulling them apart.",
  ],
  photosynthesis: [
    "Photosynthesis is how plants use light energy to turn carbon dioxide and water into glucose and oxygen. Think of chloroplasts as tiny solar kitchens.",
    "It has two linked phases: the light-dependent reactions make ATP and NADPH, and the Calvin cycle uses them to fix CO₂ into sugar.",
    "Check yourself: what happens to the oxygen made in the light reactions? It comes from splitting water, not from carbon dioxide.",
  ],
  "supply and demand": [
    "Supply and demand is a model of how buyers and sellers set price and quantity in a market.",
    "Draw two curves: demand slopes down, supply slopes up. Where they cross is equilibrium. A shift in a non-price factor moves a whole curve; a price change only moves you along the curve.",
    "Check yourself: if a new study says coffee is good for focus, which curve shifts, and what happens to price and quantity?",
  ],
  derivative: [
    "A derivative is the slope of a curve at one point. It tells you how fast one quantity changes when another changes.",
    "For f(x) = x², the derivative is 2x. At x = 3, the slope is 6 — the curve is rising about 6 units for each extra unit of x at that instant.",
    "Check yourself: use the power rule on f(x) = 3x⁴. What do you get? (Answer: 12x³.)",
  ],
  "p-value": [
    "A p-value is the probability of seeing data at least as extreme as yours if the null hypothesis were true. It is not the probability that the null hypothesis is true.",
    "Small p-value means your data would be surprising under the null. Compare it with your alpha (often 0.05) before you decide whether to reject the null.",
    "Check yourself: if p = 0.20 and alpha = 0.05, do you reject the null? (No — the data are not surprising enough under the null.)",
  ],
  "classical conditioning": [
    "Classical conditioning is learning by association. A neutral cue gets paired with something that already triggers a reflex until the cue triggers the response on its own.",
    "Pavlov's dogs: food (unconditioned stimulus) causes salivation (unconditioned response). Pair a tone with food repeatedly; the tone becomes the conditioned stimulus and salivation to the tone is the conditioned response.",
    "Check yourself: in that example, what is the conditioned stimulus? (The tone.)",
  ],
};

export function mockTutorReply(question: string, contextText = ""): string {
  const lower = question.toLowerCase();
  const matched = Object.keys(MINI_EXPLANATIONS).find((key) => lower.includes(key) || (key === "supply and demand" && lower.includes("supply") && lower.includes("demand")));
  if (matched) {
    const lines = MINI_EXPLANATIONS[matched];
    return [
      `Let's work through **${matched}** together.`,
      "",
      `**The big idea.** ${lines[0]}`,
      "",
      `**A way to picture it.** ${lines[1]}`,
      "",
      `**Your turn.** ${lines[2]}`,
      "",
      "_This is a mock explanation. It covers the core idea, but check your course materials for the exact wording your instructor expects._",
    ].join("\n");
  }

  const queryTerms = keyTerms(question, 4);
  const contextSentences = splitSentences(contextText);
  const relevant = contextSentences.filter((sentence) => {
    const lowered = sentence.toLowerCase();
    return queryTerms.some((term) => lowered.includes(term.toLowerCase()));
  });

  if (relevant.length > 0) {
    const topic = queryTerms[0] ?? "this idea";
    return [
      `Let's unpack **${topic}** using your notes.`,
      "",
      `**What your notes say.** ${relevant[0]}`,
      "",
      "**A way to picture it.** Treat this as a cause-and-effect chain: identify what starts the process, what changes next, and what final result your notes describe. If you can retell that chain without looking, you understand the core idea.",
      "",
      "**Your turn.** Close the note and explain it in one sentence. Then tell me which part still feels fuzzy, and I'll explain that part another way using an analogy or a worked example.",
      "",
      "_Mock tutor: connect this to your instructor's exact terms before the exam._",
    ].join("\n");
  }

  const subject = queryTerms[0] ?? question.replace(/[?.!]/g, "").split(" ").slice(0, 6).join(" ");
  return [
    `Let's break down **${subject}** together.`,
    "",
    `**Start with a working definition.** ${question.trim().replace(/[?.!]$/, "")} — try writing one sentence in your own words before we go further.`,
    "",
    "**A way to picture it.** Think of the idea as a system with inputs, a process, and an outcome. Ask: what starts it, what changes along the way, and what evidence would show the change really happened?",
    "",
    "**Step by step.**",
    "1. Name the key parts and define each one in plain words.",
    "2. Find one example where the idea clearly applies.",
    "3. Find one near-miss example where it does not apply, and say why.",
    "4. Solve one problem from the notes without looking, then compare your reasoning with the source.",
    "",
    "**Your turn.** Which of those four steps feels hardest? Tell me, and I'll explain that piece a different way.",
    "",
    "_Mock tutor: paste the relevant notes or turn on note context for a more specific answer. With a real AI key, this becomes a full Socratic tutor._",
  ].join("\n");
}

function formatFriendlyDate(value: unknown): string {
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function mockChat(mode: string, payload: Record<string, unknown>): string {
  const message = String(payload.message ?? "");
  const contextText = String(payload.contextText ?? "");
  const profile = (payload.profile ?? {}) as Record<string, unknown>;
  const due = (payload.due ?? []) as { title: string; due: string; weight?: number }[];
  const modeName = mode || "tutor";

  if (modeName === "planner") {
    if (due.length === 0) {
      return "Your calendar looks open for the next seven days. A good move: add one small study block and one deadline you already know about. Want help turning a big task into a first 15-minute step?";
    }
    const sorted = [...due].sort((a, b) => new Date(a.due).getTime() - new Date(b.due).getTime());
    const first = sorted[0];
    return [
      "Here is a simple plan for what's coming up:",
      "",
      ...sorted.slice(0, 5).map((item, index) => `${index + 1}. **${item.title}** — due ${formatFriendlyDate(item.due)}${item.weight ? ` (${item.weight}% of the grade)` : ""}`),
      "",
      `**Start with ${first.title}.** It is the nearest deadline. Give it 25 focused minutes today, and write down the very next action before you stop.`,
    ].join("\n");
  }

  if (modeName === "writing_coach") {
    return [
      "Let's make your writing clearer without taking it over. Here are three questions to ask yourself:",
      "",
      "1. **What is the one claim a reader should remember?** Say it in one sentence. If you can't yet, that's your first task — not polishing.",
      "2. **What evidence would make a skeptic believe that claim?** Name the specific example, quote, or data point for each paragraph.",
      "3. **What does each paragraph do?** Give every paragraph one job: set up the claim, give evidence, explain the link, or answer a counterpoint.",
      "",
      "Paste a paragraph you want feedback on and I'll point to the sentence that needs the most work — then ask you a question about it instead of rewriting it for you.",
    ].join("\n");
  }

  if (modeName === "advisor") {
    const parts = ["Let's think this through like an advising appointment."];
    if (profile.major) parts.push(`You've told me your major is **${profile.major}**.`);
    parts.push(
      "",
      "A few things to keep in mind:",
      "- **Check the official audit.** Graduation requirements and deadlines come from your registrar's degree audit, not from me. Use this conversation to prepare questions, then confirm the details with your advisor.",
      "- **Protect your credit load.** If a semester goes above your school's full-time range, check the drop deadline and talk with financial aid before changing anything.",
      "- **Look for prerequisites early.** One missing prerequisite can add a semester, so map those chains first.",
      "",
      "What would you like to work on: choosing next semester's classes, comparing a major or minor, or making a graduation timeline?",
    );
    return parts.join("\n");
  }

  if (modeName === "roleplay") {
    return mockRoleplayTurn(payload);
  }

  if (modeName === "casual") {
    return "Hey — good to see you. No agenda needed here. How is your day going, and is there anything on your mind?";
  }

  if (modeName === "reading") {
    return simplifyPassage(message, contextText);
  }
  return mockTutorReply(message, contextText);
}

function simplifyPassage(passage: string, context = ""): string {
  const text = passage || context;
  const sentences = splitSentences(text);
  if (sentences.length === 0) {
    return "Paste the section you want explained, and I'll rewrite it in plain language without losing the main idea.";
  }
  const simpler = sentences.slice(0, 3).map((sentence) => {
    return sentence
      .replace(/\butilize\b/gi, "use")
      .replace(/\bfacilitate\b/gi, "help")
      .replace(/\bsubsequently\b/gi, "then")
      .replace(/\bapproximately\b/gi, "about")
      .replace(/\bnumerous\b/gi, "many")
      .replace(/\bdemonstrate\b/gi, "show")
      .replace(/\bcommence\b/gi, "start");
  });
  return [
    "**In plain words:**",
    "",
    simpler.join(" "),
    "",
    "**What it means:** The section is mainly saying that " + lowerFirst(sentences[0]).replace(/[.]$/, "") + ". Read it once more slowly and tell me which word still feels unclear.",
  ].join("\n");
}

function mockRoleplayTurn(payload: Record<string, unknown>): string {
  const scenario = String(payload.scenario ?? "Ordering food").toLowerCase();
  const language = String(payload.language ?? "Spanish");
  const level = String(payload.level ?? "beginner");
  const turn = Number(payload.turn ?? 0);
  const lines: Record<string, Record<string, string[]>> = {
    Spanish: {
      "ordering food": ["Camarero: ¡Buenas! ¿Qué te gustaría pedir hoy?", "Camarero: Muy bien. ¿Algo para beber?", "Camarero: Perfecto. ¿Desea algo de postre?", "Camarero: Aquí tiene. ¡Buen provecho!"],
      "asking for directions": ["Vecino: Hola, ¿necesitas ayuda? ¿Adónde quieres ir?", "Vecino: Claro. Sigue todo recto y gira a la izquierda en la segunda calle.", "Vecino: Sí, está enfrente de la farmacia. ¿Lo ves?", "Vecino: De nada. ¡Buen viaje!"],
      "meeting a roommate": ["Compañero: ¡Hola! Soy Alex. ¿Cómo te llamas?", "Compañero: Mucho gusto. ¿De dónde eres?", "Compañero: Yo estudio biología. ¿Y tú qué estudias?", "Compañero: Genial. ¿A qué hora sueles dormir?"],
      "job interview": ["Entrevistador: Gracias por venir. Cuéntame un poco sobre ti.", "Entrevistador: ¿Por qué te interesa este puesto?", "Entrevistador: Describe un reto que hayas resuelto.", "Entrevistador: Muy bien. ¿Tienes alguna pregunta para nosotros?"],
      "doctor visit": ["Médico: Hola, siéntate. ¿Qué te trae hoy?", "Médico: ¿Desde cuándo tienes estos síntomas?", "Médico: ¿Has tomado algún medicamento?", "Médico: De acuerdo. Te voy a revisar."],
    },
    French: {
      "ordering food": ["Serveur : Bonjour ! Qu'est-ce que vous prenez aujourd'hui ?", "Serveur : Très bien. Et comme boisson ?", "Serveur : Vous voulez un dessert ?", "Serveur : Parfait, bon appétit !"],
      "asking for directions": ["Passant : Bonjour ! Vous cherchez quelque chose ?", "Passant : Allez tout droit, puis tournez à gauche.", "Passant : Oui, c'est en face de la pharmacie.", "Passant : Je vous en prie, bonne journée !"],
    },
  };
  const key = Object.keys(lines).find((k) => language.toLowerCase().includes(k.toLowerCase())) ?? "Spanish";
  const scenarioLines = lines[key][scenario] ?? lines[key][Object.keys(lines[key])[0]];
  const line = scenarioLines[Math.min(turn, scenarioLines.length - 1)];
  const hint =
    level === "beginner"
      ? `\n\n_English hint: ${scenarioHint(scenario, turn)}_`
      : "";
  return `${line}${hint}`;
}

function scenarioHint(scenario: string, turn: number): string {
  if (scenario.includes("ordering")) {
    return ["The server greets you and asks what you would like to order.", "They ask if you want something to drink.", "They ask about dessert.", "The food has arrived — enjoy your meal!"][turn] ?? "Keep the conversation going.";
  }
  if (scenario.includes("directions")) return ["Someone offers to help and asks where you are going.", "They give the first directions.", "They point out a landmark.", "They wish you a good trip."][turn] ?? "";
  if (scenario.includes("roommate")) return ["Your roommate introduces themself and asks your name.", "They ask where you are from.", "They ask what you study.", "They ask about your sleep schedule."][turn] ?? "";
  if (scenario.includes("interview")) return ["The interviewer asks you to tell them about yourself.", "They ask why you want the role.", "They ask about a challenge you solved.", "They ask if you have questions."][turn] ?? "";
  if (scenario.includes("doctor")) return ["The doctor asks what brings you in.", "They ask how long you have had symptoms.", "They ask about medication.", "They begin the exam."][turn] ?? "";
  return "Reply in the target language and keep it simple.";
}

/* ------------------------------------------------------------------ */
/* Structured tasks                                                    */
/* ------------------------------------------------------------------ */

export function mockStructured(task: string, payload: Record<string, unknown>): unknown {
  const text = String(payload.text ?? payload.notes ?? payload.transcript ?? "");
  switch (task) {
    case "flashcards":
      return { cards: generateFlashcardsFromText(text, { count: Number(payload.count ?? 8), tags: (payload.tags as string[]) ?? [] }) };
    case "quiz":
      return generateQuizFromText(text, { count: Number(payload.count ?? 6), difficulty: String(payload.difficulty ?? "medium"), title: payload.title as string | undefined });
    case "study_guide":
      return generateStudyGuide(text);
    case "summary":
      return { summary: summarizeText(text, (payload.depth as "short" | "deep") ?? "short") };
    case "outline":
      return generateOutline(text);
    case "concept_map":
      return generateConceptMap(text);
    case "explain":
      return { explanation: simplifyPassage(String(payload.passage ?? text), String(payload.context ?? "")) };
    case "homework":
      return mockHomework(payload);
    case "writing_feedback":
      return mockWritingFeedback(payload);
    case "explain_back":
      return mockExplainBack(payload);
    case "presentation_feedback":
      return mockPresentationFeedback(payload);
    case "paraphrase_check":
      return mockParaphraseCheck(String(payload.source ?? ""), String(payload.paraphrase ?? ""), Boolean(payload.hasCitation));
    case "email":
      return mockEmail(payload);
    case "roleplay_debrief":
      return mockRoleplayDebrief(payload);
    case "interview_turn":
      return mockInterviewTurn(payload);
    case "resume_feedback":
      return mockResumeFeedback(payload);
    case "cover_letter_feedback":
      return mockCoverLetterFeedback(payload);
    case "advisor_questions":
      return mockAdvisorQuestions(payload);
    case "syllabus":
      return mockSyllabus(payload);
    case "degree_audit":
      return mockDegreeAudit(payload);
    case "grade_open":
      return mockGradeOpenAnswer(payload);
    case "essay_grade":
      return mockGradeEssay(payload);
    case "similar_problems":
      return mockSimilarProblems(payload);
    case "placement":
      return { level: "intermediate", note: "Mock placement test result. Use a real AI key for a scored, adaptive test." };
    case "practice_questions":
      return mockPracticeQuestions(payload);
    case "paraphrase":
      return { paraphrase: mockParaphrase(String(payload.source ?? payload.text ?? ""), String(payload.paraphrase ?? "")) };
    case "daily_brief":
      return { brief: mockChat("planner", payload) };
    default:
      return { error: `Unknown mock task: ${task}` };
  }
}

function mockHomework(payload: Record<string, unknown>): Record<string, unknown> {
  const problem = String(payload.problem ?? "").trim();
  const subject = String(payload.subject ?? "math");
  const mode = String(payload.mode ?? "hint_first");
  const hintLevel = Math.max(1, Math.min(3, Number(payload.hintLevel ?? 1)));
  const graded = Boolean(payload.graded);
  const studentWork = String(payload.studentWork ?? "").trim();
  const effectiveMode = graded && mode !== "check_work" ? "hint_first" : mode;

  const concept = subjectConcept(problem, subject);
  const hints = [
    `**Hint 1 — Understand the goal.** ${concept.firstStep}`,
    `**Hint 2 — Choose the tool.** ${concept.tool}`,
    `**Hint 3 — Set it up.** ${concept.setup}`,
  ];
  const steps = concept.steps.map((detail, index) => ({ title: `Step ${index + 1}`, detail }));
  const answer = concept.answer;

  const base = {
    mode: effectiveMode,
    subject,
    concept: concept.name,
    conceptExplanation: concept.explanation,
    integrityNotice: graded
      ? "This assignment is marked as graded. You get hints and concept explanations only — not a full solution."
      : null,
    similarProblems: concept.practice,
    mock: true,
  };

  if (effectiveMode === "hint_first") {
    return {
      ...base,
      hintLevel,
      hints: hints.slice(0, hintLevel),
      hasMoreHints: hintLevel < 3,
      steps: [],
      answer: null,
    };
  }
  if (effectiveMode === "walkthrough") {
    return { ...base, hints, allHints: hints, steps, answer };
  }
  // Check my work: point to the first error without dumping the answer.
  return {
    ...base,
    hints: studentWork ? hints.slice(0, 1) : hints.slice(0, 2),
    steps: [],
    answer: null,
    firstError: studentWork
      ? checkStudentWork(studentWork, concept)
      : "Add your steps first. I can only check work that is written out.",
  };
}

function subjectConcept(problem: string, subject: string): {
  name: string;
  firstStep: string;
  tool: string;
  setup: string;
  explanation: string;
  steps: string[];
  answer: string;
  practice: { problem: string; hint: string }[];
} {
  const lower = problem.toLowerCase();
  if (/derivative|d\/dx|differentiat/.test(lower)) {
    return {
      name: "Derivatives",
      firstStep: "Identify the outer function and the inner function. Ask: is this a power rule, product rule, quotient rule, or chain rule problem?",
      tool: "Use the power rule for each term, or the chain rule when one function sits inside another.",
      setup: "Write the rule you plan to use before touching the algebra. For f(x) = (inner)^n, the derivative is n·(inner)^(n−1)·(inner)′.",
      explanation: "A derivative measures an instantaneous rate of change. The chain rule handles nested functions by multiplying the outer rate by the inner rate.",
      steps: ["Name the outer and inner functions.", "Differentiate the outer function, leaving the inner function untouched.", "Multiply by the derivative of the inner function.", "Simplify and check the domains."],
      answer: "A complete worked answer would show the rule, the substitution, and the simplified derivative. In mock mode, ask for step 1 first and check each step against your class notes.",
      practice: [
        { problem: "Differentiate f(x) = (3x + 1)^4.", hint: "Outer function: u^4. Inner function: u = 3x + 1." },
        { problem: "Differentiate g(x) = x^2 · sin(x).", hint: "This is a product of two functions, not a chain." },
        { problem: "Differentiate h(x) = (x^2 + 2x)^3.", hint: "Inner derivative is 2x + 2." },
      ],
    };
  }
  if (/integral|integrat|∫/.test(lower)) {
    return {
      name: "Integration",
      firstStep: "Ask whether the integrand is a familiar derivative in reverse. Look for an inner function whose derivative also appears.",
      tool: "Try u-substitution. Let u be the inner function, then replace du.",
      setup: "Write u = ..., then du = ... dx. Every x must be replaced before you integrate.",
      explanation: "Integration by substitution reverses the chain rule. Changing variables turns a complicated integral into a basic one.",
      steps: ["Choose u as the inner function.", "Find du and solve for dx.", "Substitute and integrate in u.", "Replace u with the original expression and add C."],
      answer: "A complete solution shows the substitution, the antiderivative, and the back-substitution. Check by differentiating your result.",
      practice: [
        { problem: "Evaluate ∫ 2x(x² + 1)³ dx.", hint: "Let u = x² + 1." },
        { problem: "Evaluate ∫ cos(3x) dx.", hint: "u = 3x, so du = 3 dx." },
        { problem: "Evaluate ∫ (4x + 1)^2 dx.", hint: "u = 4x + 1." },
      ],
    };
  }
  if (/force|newton|accelerat|friction|velocity|kinematic/.test(lower)) {
    return {
      name: "Newton's laws and forces",
      firstStep: "Draw a free-body diagram. Label every force acting on the object — not forces the object exerts on something else.",
      tool: "Use ΣF = ma separately for each direction. On an incline, choose axes along and perpendicular to the surface.",
      setup: "List knowns with units, choose positive directions, and write the net-force equation for the direction of motion.",
      explanation: "Newton's second law connects the net force on an object with its mass and acceleration. Forces that are equal and opposite act on different objects, so they never cancel in the same diagram.",
      steps: ["Sketch the object and every force on it.", "Pick axes and resolve any angled forces into components.", "Write ΣF = ma in each direction.", "Solve for the unknown and check units and sign."],
      answer: "A complete solution includes the free-body diagram, the component equations, and the final value with units. Start by writing the net force in the direction of motion.",
      practice: [
        { problem: "A 4 kg box is pushed with 20 N against 4 N of friction. Find its acceleration.", hint: "Net force = 20 − 4 = 16 N." },
        { problem: "A 2 kg ball hangs from a string at rest. Find the tension.", hint: "Net force is zero, so T = mg." },
        { problem: "A 1200 kg car speeds up from rest to 15 m/s in 6 s. Find the net force.", hint: "Find acceleration first." },
      ],
    };
  }
  if (/mol|molar|reaction|stoich|ph|concentration/.test(lower)) {
    return {
      name: "Stoichiometry",
      firstStep: "Balance the chemical equation first. Everything else depends on the mole ratios.",
      tool: "Convert grams to moles with molar mass, use the balanced-equation ratio, then convert back if needed.",
      setup: "Write: given amount → moles of given → moles of wanted → units of wanted.",
      explanation: "A balanced equation is a recipe in moles. Coefficients tell you how many moles of each substance react or form.",
      steps: ["Balance the equation.", "Convert the given quantity to moles.", "Multiply by the mole ratio from the balanced equation.", "Convert moles of the target to grams or concentration."],
      answer: "A complete answer shows the balanced equation, both conversions, and the final quantity with units. Check that the answer has sensible significant figures.",
      practice: [
        { problem: "How many grams of H₂O form from 2.0 mol of H₂ reacting with excess O₂?", hint: "2H₂ + O₂ → 2H₂O; the ratio is 2:2." },
        { problem: "How many moles of CO₂ form from 44 g of CO₂? (Just convert.)", hint: "Molar mass of CO₂ is 44 g/mol." },
        { problem: "How many grams of O₂ are needed to react with 4 mol of H₂?", hint: "The H₂:O₂ ratio is 2:1." },
      ],
    };
  }
  if (/mean|median|probability|p-value|hypothesis|confidence|standard deviation|statistic/.test(lower)) {
    return {
      name: "Statistics",
      firstStep: "Identify what is being asked: a summary of the sample, a probability, or an inference about a population?",
      tool: "Match the question to the right tool: mean/SD for summaries, z or t procedures for means, proportions for categorical data.",
      setup: "Write down n, the sample statistic, and the null or target value with the correct symbols.",
      explanation: "Statistical procedures separate the signal (the effect you observe) from noise (random variation from sample to sample).",
      steps: ["State the parameter and hypotheses in symbols.", "Check conditions for the chosen test.", "Compute the test statistic and p-value.", "Interpret the result in the context of the problem."],
      answer: "A complete answer states the hypotheses, checks conditions, calculates the statistic, and interprets the p-value in context. The interpretation is worth as many points as the number.",
      practice: [
        { problem: "A sample of 36 students has mean 72 and SD 12. Find the standard error of the mean.", hint: "SE = s / √n." },
        { problem: "With H₀: μ = 50, x̄ = 54, SE = 2, find the z statistic.", hint: "z = (x̄ − μ₀) / SE." },
        { problem: "If p = 0.03 and α = 0.05, what do you conclude?", hint: "Compare p with α before writing the conclusion." },
      ],
    };
  }
  if (/code|python|java|c\+\+|javascript|function|algorithm|loop|array|recurs|program/.test(lower + " " + subject)) {
    return {
      name: "Programming",
      firstStep: "Write one or two example inputs and the expected output by hand. State the pattern in plain English before coding.",
      tool: "Choose the simplest data structure that fits: a loop for scanning, a hash map for lookups, or recursion for self-similar subproblems.",
      setup: "Write the function signature and a base case or stopping condition first.",
      explanation: "Most beginner bugs come from unclear loop boundaries or a missing base case, not from syntax.",
      steps: ["Restate the input, output, and constraints.", "Trace one small example by hand.", "Write the smallest version that handles the example.", "Test edge cases: empty input, one item, duplicates."],
      answer: "A complete answer includes the approach in words, the code, and a trace. For graded work, I can point to the bug and ask guiding questions, but I will not write the solution for you.",
      practice: [
        { problem: "Write a function that returns the sum of all even numbers in a list.", hint: "Initialize a total, loop, and check the remainder." },
        { problem: "Write a function that reverses a string without a built-in reverse.", hint: "Two pointers or build a new string from the end." },
        { problem: "Write a function that checks whether a list has duplicates.", hint: "A set gives O(1) membership checks." },
      ],
    };
  }
  return {
    name: `${subject.charAt(0).toUpperCase() + subject.slice(1)} problem solving`,
    firstStep: "Restate the problem in your own words and write down what is known and what is unknown, with units.",
    tool: "Pick the relationship from your notes that connects the known quantities to the unknown. Write it before substituting numbers.",
    setup: "Rearrange the equation symbolically first, then substitute values. Keep units in every line.",
    explanation: "A reliable method beats guessing: understand, plan, execute, and review. Most lost points come from skipping the plan step.",
    steps: ["Identify the knowns and the unknown.", "Choose the relationship that connects them.", "Rearrange for the unknown before plugging in numbers.", "Calculate, then check units and whether the size makes sense."],
    answer: "A complete solution shows the chosen relationship, the rearrangement, the substitution, and the final value with units. Use the hints to get there yourself first.",
    practice: [
      { problem: `Create your own version of this ${subject} problem with smaller numbers and solve it.`, hint: "Changing the numbers is a real study technique: you can check the method against the original." },
      { problem: "Explain the first step of this problem to a classmate in two sentences.", hint: "If you can explain the first step, you can usually start the rest." },
      { problem: "List one common mistake students make with this type of problem.", hint: "Think about units, signs, or copying the wrong value." },
    ],
  };
}

function checkStudentWork(work: string, concept: ReturnType<typeof subjectConcept>): string {
  const lines = work.split(/\n|;/).map((l) => l.trim()).filter(Boolean);
  // Recognizable, teachable checks rather than pretending to verify every calculation.
  if (lines.length < 2) return "You have one step so far. Write the next step before checking — I can only point to an error once your reasoning is visible.";
  if (/[^a-zA-Z]=\s*$/.test(lines[lines.length - 1])) return `Your last line ends with an equals sign and no value. Finish that calculation, then compare it with the setup: ${concept.setup}`;
  const duplicate = new Set<string>();
  for (const line of lines) {
    const normalized = line.replace(/\s+/g, "").toLowerCase();
    if (duplicate.has(normalized)) return `Step ${lines.indexOf(line) + 1} repeats an earlier line. Check whether you meant to substitute a value there.`;
    duplicate.add(normalized);
  }
  return `I can see ${lines.length} steps. Check step 1 against this: ${concept.firstStep} In mock mode I can only spot structural issues, not verify every calculation — compare your numbers with the notes, or use a real AI key for deeper checking.`;
}

function mockSimilarProblems(payload: Record<string, unknown>): { problems: { problem: string; hint: string }[] } {
  const problem = String(payload.problem ?? "");
  const subject = String(payload.subject ?? "math");
  const concept = subjectConcept(problem, subject);
  return { problems: concept.practice };
}

function mockWritingFeedback(payload: Record<string, unknown>): Record<string, unknown> {
  const text = String(payload.text ?? "").trim();
  const kind = String(payload.kind ?? "paragraph");
  const sentences = splitSentences(text);
  const wordsCount = (text.match(/\b[\w'-]+\b/g) ?? []).length;
  const issues: { excerpt: string; type: string; explanation: string; question: string }[] = [];

  if (wordsCount < 8) {
    return {
      kind,
      summary: "This is still a fragment. Give me a full sentence or paragraph and I can respond with useful feedback.",
      strengths: [],
      questions: ["What is the one idea you want this sentence or paragraph to leave with the reader?"],
      issues: [],
      revisedDraft: null,
      disclaimer: "Mock writing coach: feedback is based on structure and wording patterns, not a full read for meaning.",
    };
  }
  if (kind === "thesis") {
    const hasClaim = /\b(should|must|ought|argu(?:e|es|ed)|because|therefore|although|despite|by\s+\w+ing)\b/i.test(text) || /\b(is|are)\s+(?:a|an|the)?\s*\w+\s+(?:that|because|which|who)\b/i.test(text);
    const hasSoWhat = /\b(because|so that|in order to|therefore|matters|for this reason|By doing this)\b/i.test(text);
    if (!hasClaim) {
      issues.push({
        excerpt: text.slice(0, 120),
        type: "thesis",
        explanation: "This reads more like a topic than an arguable claim. A reader could accept it as a fact without disagreeing.",
        question: "What specific claim about this topic would a reasonable person push back on, and what is your reason?",
      });
    }
    if (!hasSoWhat) {
      issues.push({
        excerpt: "Reason / significance",
        type: "thesis",
        explanation: "The thesis does not yet tell the reader why the claim matters or how you will support it.",
        question: "What 'because' clause or 'so that' result can you add so the reader sees the stakes?",
      });
    }
    return {
      kind,
      summary: issues.length === 0 ? "This thesis makes an arguable claim and suggests a reason. Next, check that your body paragraphs actually follow it." : "Your thesis has a clear topic, but it needs a sharper claim or a clearer reason.",
      strengths: [/because|therefore|so that/i.test(text) ? "It signals a reason, not just an opinion." : "The topic is recognizable and focused."],
      questions: ["Could a reasonable person disagree with this thesis? If not, make the claim sharper.", "Does each body paragraph map to one part of this thesis?"],
      issues,
      revisedDraft: null,
      disclaimer: "Mock writing coach: feedback is based on structure and wording patterns, not a full read for meaning.",
    };
  }

  // Paragraph-level checks.
  for (const sentence of sentences) {
    if (/\bvery\b|\breally\b|\ba lot\b|\bstuff\b|\bthings\b|\bgood\b/i.test(sentence)) {
      issues.push({
        excerpt: sentence.slice(0, 110),
        type: "clarity",
        explanation: "Vague words make the reader guess what you mean. 'Really good' could mean useful, accurate, fair, or something else.",
        question: "What specific quality do you mean here, and what example would show it?",
      });
    }
    if (sentence.split(" ").length > 38 && issues.length < 4) {
      issues.push({
        excerpt: sentence.slice(0, 110),
        type: "clarity",
        explanation: "This sentence is long enough that the main verb and subject are hard to track on a first read.",
        question: "Where could you split it in two, or move the extra detail into its own sentence?",
      });
    }
  }
  if (/\balot\b/i.test(text)) {
    issues.push({ excerpt: "alot", type: "grammar", explanation: "'A lot' is two words.", question: "Can you find every place you wrote 'alot' and split it?" });
  }
  if (/\btheir\s+(?:is|are)\b/i.test(text)) {
    issues.push({ excerpt: "their is / their are", type: "grammar", explanation: "'Their' shows possession. 'There is / there are' points to something existing.", question: "Are you pointing to existence or showing who owns something?" });
  }
  if (/\bits\s+(?=\w)/i.test(text) && /'/.test(text) === false) {
    // Too noisy to flag reliably; skip.
  }
  // Unclear argument: a bare claim or overstatement with no reason or evidence nearby.
  const absolute = sentences.find((sentence) => /\b(obviously|clearly|of course|everybody|everyone knows|all people|no one)\b/i.test(sentence));
  const evidenceMarkers = /\b(because|since|for example|for instance|evidence|research|study|data|which shows|this shows|as a result)\b/i;
  const claimIndex = sentences.findIndex((sentence) => /\b(should|must|need to|needs to|has to|have to|is better|are better|is important|are important|can cause|causes|leads to)\b/i.test(sentence) && !evidenceMarkers.test(sentence));
  const claimSentence = absolute ?? (claimIndex >= 0 && !evidenceMarkers.test(sentences[claimIndex + 1] ?? "") ? sentences[claimIndex] : "");
  if (claimSentence) {
    issues.push({
      excerpt: claimSentence.slice(0, 110),
      type: "unclear_argument",
      explanation: "This is a claim without a reason or evidence on the page yet. A skeptical reader has to take it on trust, so the argument is not clear enough to accept or challenge.",
      question: "Why should the reader accept this? Add a because clause or a specific example, then explain how it supports the claim.",
    });
  }

  // Weak transitions: add-on words or sentences with no clear link between ideas.
  const weakLink = sentences.find((sentence) => /\b(also|and then|plus|another thing|besides that|secondly|just also)\b/i.test(sentence));
  const transitionMarkers = /\b(however|but|therefore|because|for example|for instance|this shows|which shows|as a result|in contrast|similarly|on the other hand|instead)\b/i;
  if (weakLink) {
    issues.push({
      excerpt: weakLink.slice(0, 110),
      type: "weak_transition",
      explanation: "This link only adds another item. It does not show how the idea connects to the previous sentence — for example, whether it is an example, a cause, a contrast, or a result.",
      question: "What is the link: an example, a result, or a contrast? Replace the add-on word with a phrase that names it, such as “For example” or “As a result”.",
    });
  } else if (sentences.length >= 3 && !transitionMarkers.test(text)) {
    issues.push({
      excerpt: "Connection between sentences",
      type: "weak_transition",
      explanation: "The sentences sit next to each other, but the link between them is left for the reader to guess.",
      question: "How does the last sentence support, explain, or complicate the one before it? Add the link in a few words.",
    });
  }

  return {
    kind,
    summary: issues.length === 0 ? "This paragraph is readable and focused. The next step is to check that every sentence supports the main point." : `${issues.length} ${issues.length === 1 ? "area" : "areas"} could make this clearer. These are questions to help you revise, not changes to make blindly.`,
    strengths: [
      sentences.length > 0 ? "It has a complete main idea." : "It is concise.",
      sentences.some((s) => /because|for example|which shows/i.test(s)) ? "You are already using reasons or examples to support the point." : null,
    ].filter(Boolean),
    questions: [
      "What is the one sentence a reader should underline in this paragraph?",
      "Which sentence could be cut or moved without losing that point?",
      "Does the last sentence connect back to your thesis?",
    ],
    issues,
    revisedDraft: null,
    disclaimer: "Mock writing coach: feedback is based on structure and wording patterns, not a full read for meaning.",
  };
}

function mockExplainBack(payload: Record<string, unknown>): Record<string, unknown> {
  const concept = String(payload.concept ?? "this concept").trim() || "this concept";
  const explanation = String(payload.explanation ?? "").trim();
  const reference = String(payload.reference ?? "").trim();
  const explanationCount = explanation.split(/\s+/).filter(Boolean).length;

  if (explanationCount < 4) {
    return {
      summary: "Your explanation is too short to check for gaps yet.",
      strengths: explanationCount > 0 ? ["You made a start."] : [],
      gaps: [{ gap: "Missing explanation", correction: `Write two or three sentences about ${concept} in your own words. Include the main idea and one detail from the card.` }],
      followUp: `What is the main idea of ${concept} in one sentence?`,
    };
  }
  if (!reference) {
    return {
      summary: "Your explanation is recorded. This card has no reference answer to compare it with, so no specific gaps can be checked.",
      strengths: ["You put the idea in your own words."],
      gaps: [],
      followUp: `Can you give one concrete example of ${concept}?`,
    };
  }

  const refSentences = splitSentences(reference);
  const fallbackSentences = refSentences.length > 0 ? refSentences : [reference.replace(/\s+/g, " ").trim()];
  const refTerms = Array.from(new Set(keyTerms(reference, 10)));
  const explanationLower = explanation.toLowerCase();
  const covered = refTerms.filter((term) => explanationLower.includes(term));
  const missing = refTerms.filter((term) => !explanationLower.includes(term)).slice(0, 3);
  const gaps = missing.map((term) => {
    const sentence = fallbackSentences.find((item) => item.toLowerCase().includes(term)) ?? fallbackSentences[0] ?? "";
    return {
      gap: `You did not mention “${term}”.`,
      correction: sentence ? `The card's answer says: “${sentence.slice(0, 200)}${sentence.length > 200 ? "…" : ""}”` : `Add the idea of “${term}” to your explanation.`,
    };
  });

  const strengths: string[] = [];
  if (covered.length > 0) strengths.push(`You included key ideas such as ${covered.slice(0, 4).map((term) => `“${term}”`).join(", ")}.`);
  if (explanationCount >= 12) strengths.push("You wrote a full explanation, not just a label.");
  if (/\b(because|so|therefore|which means|for example|leads to|as a result)\b/i.test(explanation)) strengths.push("You connected ideas with a reason or result.");
  if (strengths.length === 0) strengths.push("You wrote your own version instead of copying the card.");

  const summary = gaps.length === 0
    ? `Your explanation covers the main ideas in the reference answer for ${concept}.`
    : `You have part of ${concept}, but ${gaps.length} key ${gaps.length === 1 ? "idea is" : "ideas are"} missing from the card's answer.`;
  const followUp = missing.length > 0
    ? `In one sentence, how does “${missing[0]}” connect to ${concept}?`
    : `Can you give one example of ${concept} without looking at the card?`;
  return { summary, strengths, gaps, followUp };
}

function mockPresentationFeedback(payload: Record<string, unknown>): Record<string, unknown> {
  const transcript = String(payload.transcript ?? "").trim();
  const wordCount = (transcript.match(/\b[\w'-]+\b/g) ?? []).length;
  const wpm = Math.max(0, Math.round(Number(payload.wpm) || 0));
  const targetWpm = Math.max(60, Math.round(Number(payload.targetWpm) || 130));
  const targetMinutes = Math.max(0.5, Number(payload.targetMinutes) || 3);
  const durationSec = Math.max(0, Math.round(Number(payload.durationSec) || 0));
  const rawFillers = Array.isArray(payload.fillers) ? (payload.fillers as { word?: unknown; count?: unknown }[]) : [];
  const fillers = rawFillers
    .map((item) => ({ word: String(item?.word ?? "").trim(), count: Math.max(0, Math.round(Number(item?.count) || 0)) }))
    .filter((item) => item.word && item.count > 0)
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, 5);
  const fillerTotal = fillers.reduce((sum, item) => sum + item.count, 0);
  // Match the client's pacing bands (apps/web/src/lib/presentation.ts): slow < 110, fast > 160.
  const steadyPace = wpm >= 110 && wpm <= 160;
  const tooFast = wpm > 160;
  const tooSlow = wpm > 0 && wpm < 110;

  const strengths: string[] = [];
  if (steadyPace) strengths.push(`Your pace of ${wpm} words per minute is close to a comfortable presentation pace (about ${targetWpm} wpm is a common target).`);
  if (fillerTotal === 0 && wordCount >= 30) strengths.push("You had no common filler words in the transcript.");
  if (wordCount >= 40) strengths.push("You captured a full attempt, which is long enough for useful pacing feedback.");
  if (splitSentences(transcript).length >= 3) strengths.push("The transcript shows several complete ideas, so there is enough content to shape.");
  if (strengths.length === 0) strengths.push("You finished a practice attempt and wrote down what you said. That is the first step to improving pacing.");

  const summaryParts: string[] = [];
  if (wpm <= 0) summaryParts.push("There was not enough timed speech to measure your pace.");
  else if (tooFast) summaryParts.push(`Your pace was fast at about ${wpm} words per minute (target about ${targetWpm}).`);
  else if (tooSlow) summaryParts.push(`Your pace was slow at about ${wpm} words per minute (target about ${targetWpm}).`);
  else summaryParts.push(`Your pace was steady at about ${wpm} words per minute.`);
  summaryParts.push(fillerTotal > 0 ? `Possible filler words appeared ${fillerTotal} time${fillerTotal === 1 ? "" : "s"}; check them in context.` : "No common filler words stood out.");
  const summary = summaryParts.join(" ");

  const improvements: string[] = [];
  if (tooFast) improvements.push(`Slow down by about ${wpm - targetWpm} words per minute. Pause for one breath at the end of each main point instead of rushing into the next sentence.`);
  else if (tooSlow) improvements.push(`Lift your pace by about ${targetWpm - wpm} words per minute. Practice one section aloud twice with a timer and smooth out long gaps.`);
  else if (wpm <= 0) improvements.push("Record or time a longer attempt so the coach can estimate your words per minute.");
  if (fillers.length > 0) {
    const top = fillers.slice(0, 2).map((item) => `“${item.word}” (${item.count}×)`).join(" and ");
    improvements.push(`Possible filler words: ${top}. When you feel one coming, take a short silent pause instead — the pause sounds more confident than a filler.`);
  }
  if (durationSec > 0 && targetMinutes > 0 && durationSec < targetMinutes * 60 * 0.75) {
    improvements.push(`Your attempt lasted ${Math.max(1, Math.round(durationSec / 60))} minute${Math.round(durationSec / 60) === 1 ? "" : "s"} against a ${targetMinutes}-minute target. Add one section with a concrete example.`);
  } else if (durationSec > targetMinutes * 60 * 1.3) {
    improvements.push(`Your attempt ran over your ${targetMinutes}-minute target. Cut one repeated point and keep the strongest example.`);
  }
  if (improvements.length === 0) improvements.push("Mark two places where you can pause for one second so the key points stand out.");
  if (improvements.length > 3) improvements.length = 3;

  const focus = tooFast
    ? "pausing at the end of each main point"
    : tooSlow
      ? "keeping a steady pace through one section"
      : fillers.length > 0
        ? `replacing “${fillers[0].word}” with a short pause`
        : "varying your pace and pausing at key points";
  const practicePlan = `Do one more ${targetMinutes}-minute run with the same structure. Focus on ${focus}. Record it, compare the words per minute with ${targetWpm}, and note one sentence you can say more clearly.`;
  return { summary, strengths: strengths.slice(0, 4), improvements, practicePlan };
}

function contentWords(text: string): string[] {
  const stop = new Set("the a an and or but if then than that this these those of in on at to for from by with as is are was were be been being it its can could should would may might will just also very more most some such into over under about which who whom whose what when where why how not no do does did have has had they them their there here we our you your i me my he she his her one two three".split(" "));
  return (text.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []).filter((word) => !stop.has(word));
}

function mockParaphrase(source: string, paraphrase: string): string {
  if (!paraphrase.trim()) return "";
  return paraphrase
    .replace(/\b(?:utilize|utilizes|utilized)\b/gi, "use")
    .replace(/\bdemonstrates?\b/gi, "shows")
    .replace(/\bsignificant\b/gi, "important")
    .replace(/\bapproximately\b/gi, "about");
}

function mockParaphraseCheck(source: string, paraphrase: string, hasCitation: boolean): Record<string, unknown> {
  const srcWords = contentWords(source);
  const paraWords = contentWords(paraphrase);
  const srcSet = new Set(srcWords);
  if (paraWords.length === 0) {
    return { tooClose: false, similarity: 0, sharedPhrases: [], citationPresent: hasCitation, verdict: "Add a paraphrase to check.", suggestions: ["Write your paraphrase first."] };
  }
  // Count five-word windows shared with the source.
  const windows = (wordsArr: string[]) => {
    const set = new Set<string>();
    for (let i = 0; i + 4 < wordsArr.length; i += 1) set.add(wordsArr.slice(i, i + 5).join(" "));
    return set;
  };
  const srcWindows = windows(contentWords(source));
  const sharedPhrases = [...windows(paraWords)].filter((w) => srcWindows.has(w));
  const overlap = paraWords.filter((word) => srcSet.has(word)).length / new Set(paraWords).size;
  const similarity = Math.round(Math.min(1, overlap * 0.65 + sharedPhrases.length * 0.18) * 100);
  const tooClose = sharedPhrases.length >= 1 || similarity >= 68;
  const suggestions: string[] = [];
  if (tooClose) suggestions.push("Rephrase the ideas in your own sentence structure. Read the source, look away, then write it from memory.");
  if (sharedPhrases.length > 0) suggestions.push(`Change or quote these exact phrases: "${sharedPhrases.slice(0, 2).map((p) => `…${p}…`).join('", "')}".`);
  if (!hasCitation) suggestions.push("Add an in-text citation that points to the source (author, year, page or paragraph).");
  if (suggestions.length === 0) suggestions.push("This looks like a genuine restatement with a citation. Double-check that you kept the author's meaning accurate.");
  const sentenceStart = paraphrase.trim().split(/\s+/).slice(0, 5).join(" ");
  return {
    tooClose,
    similarity,
    sharedPhrases,
    citationPresent: hasCitation,
    verdict: tooClose ? "Too close to the original" : hasCitation ? "Looks like a reasonable paraphrase" : "Wording looks separate, but it still needs a citation",
    suggestions,
    sourceStart: source.trim().split(/\s+/).slice(0, 6).join(" ") + "…",
    paraphraseStart: sentenceStart + "…",
    method: "Mock check uses word overlap and shared five-word phrases. It cannot judge whether you kept the exact meaning — compare with the source yourself.",
  };
}

const SIGNATURES: Record<string, { close: string; signoff: string; hints: string[] }> = {
  extension: {
    close: "I would be grateful for your understanding and any guidance on how to manage the remaining work.",
    signoff: "Sincerely",
    hints: ["State the specific deadline and course.", "Give a brief, honest reason — no over-explaining.", "Propose a concrete new date and a plan to catch up."],
  },
  office_hours: {
    close: "Please let me know if another time would work better for you.",
    signoff: "Best regards",
    hints: ["Say which class and section you are in.", "Ask one or two focused questions.", "Suggest two times you are free."],
  },
  recommendation: {
    close: "Thank you for considering this request. I am happy to provide any materials that would be helpful, such as my resume or a draft personal statement.",
    signoff: "With appreciation",
    hints: ["Ask early — at least 3–4 weeks before the deadline.", "Include a bullet list of relevant work and deadlines.", "Offer to meet or send supporting materials."],
  },
  registrar: {
    close: "Could you please confirm whether this is correct and let me know the next step?",
    signoff: "Thank you",
    hints: ["Include your student ID and the exact course or form name.", "Ask one clear question.", "Attach or reference the relevant document."],
  },
  housing: {
    close: "I would appreciate your help in resolving this. Please let me know if you need any more information from me.",
    signoff: "Thank you",
    hints: ["Describe the issue briefly and factually.", "Include dates, building, and room number if relevant.", "Ask for a specific next step."],
  },
};

export function draftEmail(payload: Record<string, unknown>): { subject: string; body: string; tips: string[] } {
  const type = String(payload.type ?? "extension");
  const tone = String(payload.tone ?? "Professional");
  const recipient = String(payload.recipient ?? "").trim();
  const sender = String(payload.sender ?? "").trim() || "[Your name]";
  const course = String(payload.course ?? "").trim();
  const details = String(payload.details ?? "").trim();
  const config = SIGNATURES[type] ?? SIGNATURES.extension;
  const greetingName = recipient || (type === "extension" || type === "office_hours" || type === "recommendation" ? "Professor [Last name]" : "Housing Office");
  const greeting = type === "housing" || type === "registrar" ? `Dear ${greetingName} Team,` : `Dear ${greetingName},`;
  const subjects: Record<string, string> = {
    extension: `Extension request — ${course || "[Course name]"}`,
    office_hours: `Office hours question — ${course || "[Course name]"}`,
    recommendation: `Recommendation request — ${details.split(/[.\n]/)[0] || "[Program or opportunity]"}`,
    registrar: `Question about ${details.split(/[.\n]/)[0] || "my record"}`,
    housing: `Question about ${details.split(/[.\n]/)[0] || "my housing assignment"}`,
  };
  const toneOpeners: Record<string, string> = {
    Professional: `I hope this message finds you well. My name is ${sender}${course ? `, and I am a student in your ${course} section` : ""}.`,
    Warm: `I hope you are having a good week. I'm ${sender}${course ? `, from your ${course} section` : ""}.`,
    Brief: `I'm ${sender}${course ? ` from ${course}` : ""}.`,
  };
  const opener = toneOpeners[tone] ?? toneOpeners.Professional;
  const bodyCore = details.trim() || "[Add the specific facts here: what happened, what you have done so far, and what you are asking for.]";
  const body = [greeting, "", opener, "", bodyCore, "", config.close, "", config.signoff, sender].join("\n");
  const lengthNote =
    tone === "Brief"
      ? "Keep it short. The draft above is already close to the right length."
      : tone === "Warm"
        ? "Warm tone, same clear ask. Remove any detail you would not want forwarded."
        : "Professional and direct. Add the specific facts in the bracketed section.";
  return { subject: subjects[type] ?? "Quick question", body, tips: [...config.hints, lengthNote, "You are in control: edit every line before you copy or send. Blue Book never sends email for you."] };
}

function mockEmail(payload: Record<string, unknown>) {
  return draftEmail(payload);
}

function mockRoleplayDebrief(payload: Record<string, unknown>): Record<string, unknown> {
  const transcript = String(payload.transcript ?? "");
  const language = String(payload.language ?? "Spanish");
  const scenario = String(payload.scenario ?? "Ordering food");
  const studentTurns = transcript
    .split("\n")
    .filter((line) => /^you:/i.test(line.trim()))
    .map((line) => line.replace(/^you:\s*/i, "").trim())
    .filter(Boolean);
  const average = studentTurns.length > 0 ? Math.round(studentTurns.reduce((sum, t) => sum + t.split(/\s+/).length, 0) / studentTurns.length) : 0;
  const bank: Record<string, { phrases: { phrase: string; meaning: string }[]; correction: { original: string; fixed: string; why: string } }> = {
    Spanish: {
      phrases: [
        { phrase: "Quisiera…", meaning: "I would like… (polite way to order)" },
        { phrase: "¿Me trae la cuenta, por favor?", meaning: "Could you bring me the check, please?" },
        { phrase: "¿Puede repetirlo más despacio?", meaning: "Could you repeat that more slowly?" },
      ],
      correction: { original: "Yo quiero un café, por favor.", fixed: "Quisiera un café, por favor.", why: "Quisiera is softer and more polite when ordering." },
    },
    French: {
      phrases: [
        { phrase: "Je voudrais…", meaning: "I would like…" },
        { phrase: "L'addition, s'il vous plaît.", meaning: "The check, please." },
        { phrase: "Pouvez-vous répéter plus lentement ?", meaning: "Can you repeat more slowly?" },
      ],
      correction: { original: "Je veux un café.", fixed: "Je voudrais un café, s'il vous plaît.", why: "Je voudrais is the polite conditional form used for requests." },
    },
  };
  const selected = bank[language] ?? bank.Spanish;
  return {
    language,
    scenario,
    strengths: [
      studentTurns.length > 0 ? `You kept the conversation going for ${studentTurns.length} ${studentTurns.length === 1 ? "turn" : "turns"}.` : "You showed up for the conversation — that is the first step.",
      average >= 6 ? "You wrote full sentences instead of single words. That builds fluency faster." : "You kept your replies short and clear, which is a smart start at this level.",
    ],
    corrections: [selected.correction],
    usefulPhrases: selected.phrases,
    nextStep: `Try the "${scenario}" scenario again and aim to add one follow-up question of your own.`,
    disclaimer: "Mock debrief uses simple heuristics and a small phrase bank. It does not fully understand your sentences. Use a real AI key for detailed corrections; quality varies a lot by language.",
  };
}

const INTERVIEW_QUESTIONS: Record<string, { q: string; outline: string }[]> = {
  behavioral: [
    { q: "Tell me about a time you worked on a team where things did not go smoothly. What did you do?", outline: "Use STAR: Situation, Task, Action, Result. Pick a real example, name your specific action, and end with what changed or what you learned." },
    { q: "Describe a time you had to learn something difficult quickly. How did you approach it?", outline: "Show your learning process: how you broke it down, what resources you used, and how you checked you had learned it." },
    { q: "Tell me about a mistake you made and how you handled it.", outline: "Choose a real, low-stakes mistake. Own it without blaming others, show the fix, and state what you do differently now." },
    { q: "Why are you interested in this role or opportunity?", outline: "Connect a specific thing about the role to a specific thing you have done. Avoid generic praise of the company." },
  ],
  technical: [
    { q: "Walk me through how you would break a large, ambiguous project into steps.", outline: "Clarify the goal and constraints, list deliverables, estimate effort, identify the riskiest assumption, and propose a first milestone." },
    { q: "Explain a technical concept from your resume to someone without a technical background.", outline: "Define the problem first, use one analogy, then say why the concept matters in practice. Skip jargon." },
    { q: "A teammate says your part is late and the deadline is tomorrow. What do you do?", outline: "Show prioritization and communication: assess what is truly needed, flag risks early, propose a reduced scope, and confirm with the stakeholder." },
    { q: "How would you debug something that stopped working after a recent change?", outline: "Reproduce the issue, identify what changed, isolate the smallest failing case, test one hypothesis at a time, and add a check to prevent repeats." },
  ],
};

function mockInterviewTurn(payload: Record<string, unknown>): Record<string, unknown> {
  const track = String(payload.track ?? "behavioral").toLowerCase().includes("tech") ? "technical" : "behavioral";
  const index = Math.max(0, Number(payload.index ?? 0));
  const answer = String(payload.answer ?? "").trim();
  const questions = INTERVIEW_QUESTIONS[track];
  const current = questions[index % questions.length];
  const next = questions[(index + 1) % questions.length];

  if (!answer) {
    return { question: current.q, questionIndex: index, feedback: null, done: false, total: questions.length };
  }
  const wordsCount = (answer.match(/\b[\w'-]+\b/g) ?? []).length;
  const hasStructure = /\b(situation|task|first|then|finally|result|because|so that|learned)\b/i.test(answer);
  let score = 45;
  if (wordsCount >= 25) score += 15;
  if (wordsCount >= 55) score += 10;
  if (wordsCount >= 90) score += 5;
  if (hasStructure) score += 15;
  if (/\b\d+%|\b\d+\s+(?:people|weeks|days|hours|projects)\b/i.test(answer)) score += 10;
  score = Math.min(96, score);
  return {
    question: next.q,
    questionIndex: index + 1,
    done: index + 1 >= questions.length,
    total: questions.length,
    feedback: {
      score,
      strengths: [
        wordsCount >= 35 ? "You gave enough detail to follow the story." : "You answered directly.",
        hasStructure ? "You used sequence or cause-and-effect language, which makes the answer easy to follow." : "The answer stays on topic.",
      ],
      improvements: [
        wordsCount < 45 ? "Add one concrete detail: what you personally did and what happened as a result." : "Tighten the setup so the action and result take up most of the answer.",
        /\b\d+%|\b\d+\s+(?:people|weeks|days|hours)\b/i.test(answer) ? "Keep the concrete numbers — they make your result believable." : "Quantify the result if you can, even approximately: time saved, people helped, grade or outcome.",
        hasStructure ? "End with one sentence naming what you learned or would do differently." : "Try the STAR shape: Situation, Task, Action, Result.",
      ],
      outline: current.outline,
    },
  };
}

function mockResumeFeedback(payload: Record<string, unknown>): Record<string, unknown> {
  const resume = String(payload.resume ?? "");
  const job = String(payload.jobDescription ?? "");
  const resumeWords = new Set(contentWords(resume));
  const jobWords = [...new Set(contentWords(job))];
  const missingKeywords = jobWords.filter((word) => !resumeWords.has(word)).slice(0, 12);
  const hasNumbers = /\b\d+(?:\.\d+)?%?\b/.test(resume);
  const hasBullets = /(^|\n)\s*[-•*]/.test(resume);
  const issues: string[] = [];
  if (!hasNumbers) issues.push("No numbers found. Add real results where you have them — hours, people, percentages, or sizes. Do not invent figures.");
  if (!hasBullets) issues.push("Use short bullet points that start with an action verb for each experience.");
  if (missingKeywords.length > 0) issues.push("Some words from the job description do not appear. Add only the ones that honestly describe your experience.");
  const score = Math.max(35, Math.min(95, 55 + (hasNumbers ? 15 : 0) + (hasBullets ? 10 : 0) + Math.min(15, Math.round(((jobWords.length - missingKeywords.length) / Math.max(1, jobWords.length)) * 15))));
  return {
    score,
    summary: "This is a structure and keyword check. It uses only the facts you entered and never adds experience you did not list.",
    strengths: [hasBullets ? "You use bullets, which makes experience easy to scan." : "The resume has content to work with.", /\b(led|built|created|organized|taught|managed|designed|volunteered)\b/i.test(resume) ? "You use active verbs." : "Your experience is listed clearly."],
    missingKeywords,
    issues,
    questions: [
      "For each bullet, can you name a real result or number? If not, what did change because of your work?",
      "Which experience is most relevant to this role? Put it first and give it the most space.",
      "Did you list any tool or skill you could not confidently discuss in an interview? If yes, remove it.",
    ],
    tailoringSuggestions: job ? ["Mirror the job's exact skill words where they honestly match your experience.", "Move the most relevant project or job to the top of each section."] : ["Paste a job description to get tailoring suggestions."],
    disclaimer: "Mock feedback checks structure, action verbs, numbers, and keyword overlap. It does not judge whether your claims are strong or well written.",
  };
}

function mockCoverLetterFeedback(payload: Record<string, unknown>): Record<string, unknown> {
  const letter = String(payload.letter ?? "");
  const wordsCount = (letter.match(/\b[\w'-]+\b/g) ?? []).length;
  const issues: string[] = [];
  if (wordsCount < 120) issues.push("This is short for a cover letter. Add a specific example of work you have done.");
  if (wordsCount > 450) issues.push("This is long. Cut it to one page and keep one main example.");
  if (!/dear\s+\w/i.test(letter)) issues.push("Add a greeting. Use the hiring manager's name if you know it; 'Dear Hiring Manager' is fine if not.");
  if (!/\b(you|your|the role|the position|at\s+\w+)\b/i.test(letter.slice(0, Math.floor(letter.length * 0.35))) ) issues.push("Say early what role you want and why this organization.");
  if (!/\b(because|so that|which|result|learned|enabled)\b/i.test(letter)) issues.push("Connect your examples to why they matter for this role.");
  return {
    score: Math.max(40, 85 - issues.length * 9),
    summary: issues.length === 0 ? "The letter has the basic shape of a strong one-page cover letter. Now check that every claim is true and specific." : "Fix the items below, then read the letter out loud to catch awkward sentences.",
    strengths: [/dear/i.test(letter) ? "It has a proper greeting." : "It gets to the point.", wordsCount >= 120 && wordsCount <= 450 ? "The length is in a good range for one page." : "There is a clear draft to work with."],
    issues,
    questions: [
      "Why this role and this organization, specifically?",
      "Which one example best proves you can do the job?",
      "Does the closing ask for a next step?",
    ],
    disclaimer: "Mock feedback checks length and structure only. It will not invent experience for you.",
  };
}

function mockAdvisorQuestions(payload: Record<string, unknown>): { questions: string[] } {
  const major = String(payload.major ?? "your intended major");
  const interests = String(payload.interests ?? "");
  const concerns = String(payload.concerns ?? "");
  const questions = [
    `Based on my degree audit, which requirements am I actually missing, and which ones can I take in any order?`,
    `What are the prerequisite chains for the upper-level courses in ${major}, and when do I need to start them to graduate on time?`,
    `If I add a minor or certificate${interests ? ` in an area like ${interests.split(",")[0].trim()}` : ""}, which semesters would it add, and is it worth the extra credits?`,
    `Are any of my current courses counted toward both the major and general education requirements?`,
    `What should I do if I am struggling in a required course — is there a repeat policy, and how does it affect my GPA?`,
    `Can we map a realistic semester-by-semester plan, including backup courses if a class fills up or is only offered once a year?`,
    concerns ? `I am especially worried about: ${concerns.trim()}. What options do I have, and what deadlines should I watch?` : `What deadlines should I put on my calendar this semester for registration, adding/dropping, and graduation checks?`,
    `Which official page or audit should I check after our meeting to confirm what we decided?`,
  ];
  return { questions };
}

function mockSyllabus(payload: Record<string, unknown>): { course: Record<string, unknown>; events: { title: string; date: string; type: string; weight: number; effortMinutes: number; description?: string; category?: string }[]; grading: { name: string; weight: number }[]; warnings: string[] } {
  const text = String(payload.text ?? "");
  const courseName = String(payload.courseName ?? "").trim() || text.match(/(?:course|class)\s*:\s*([^\n]+)/i)?.[1]?.trim() || "Course from syllabus";
  const yearMatch = text.match(/20\d{2}/);
  const year = Number(yearMatch?.[0] ?? new Date().getFullYear());
  const currentMonth = new Date().getMonth();
  // Use the current academic year if no year appears in the document.
  const baseYear = yearMatch ? year : currentMonth >= 7 ? year : year;

  const events: { title: string; date: string; type: string; weight: number; effortMinutes: number; description?: string; category?: string }[] = [];
  const grading: { name: string; weight: number }[] = [];
  const warnings: string[] = [];

  // Grading weights, e.g. "Homework 20%", "Midterm Exam 25%", "Final Exam: 30%".
  const weightRegex = /([A-Za-z][A-Za-z &/-]{2,40}?)\s*(?:[:\-–—]\s*)?(\d{1,2}(?:\.\d+)?)\s*%/g;
  let wm: RegExpExecArray | null;
  while ((wm = weightRegex.exec(text))) {
    const name = wm[1].replace(/\b(?:grade|grading|breakdown|weight|worth|is|are)\b/gi, "").replace(/[:\-–—]$/, "").trim();
    const weight = Number(wm[2]);
    if (name && weight > 0 && weight <= 100 && !/late|penalty|attendance bonus/i.test(name)) {
      if (!grading.some((g) => g.name.toLowerCase() === name.toLowerCase())) grading.push({ name: name.replace(/\s+/g, " "), weight });
    }
  }

  // Dates with a nearby title. Supports "Sept 12", "September 12, 2026", "10/12/2026", "2026-10-12".
  const monthNames: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines.slice(0, 250)) {
    const named = line.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,\s*(20\d{2}))?/i);
    const numeric = line.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
    const iso = line.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    let date: string | null = null;
    if (iso) date = `${iso[1]}-${iso[2]}-${iso[3]}`;
    else if (named) {
      const month = monthNames[named[1].slice(0, 3).toLowerCase()];
      const day = Number(named[2]);
      const y = named[3] ? Number(named[3]) : baseYear;
      if (month && day >= 1 && day <= 31) date = `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    } else if (numeric) {
      const month = Number(numeric[1]);
      const day = Number(numeric[2]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) date = `${numeric[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    if (!date) continue;
    const titlePart = line
      .replace(named?.[0] ?? "", "")
      .replace(numeric?.[0] ?? "", "")
      .replace(iso?.[0] ?? "", "")
      .replace(/^[\s\-–—:•*|]+/, "")
      .replace(/[\s\-–—:|]+$/, "")
      .trim();
    const title = titlePart.length >= 3 ? titlePart.slice(0, 100) : "Course deadline";
    if (/class begins|first day|no class|reading day|spring break|fall break/i.test(title)) continue;
    const isExam = /exam|midterm|final|quiz|test/i.test(title);
    const isAssignment = /homework|assignment|paper|essay|project|lab|problem set|due|quiz|exam|midterm|final|presentation/i.test(title);
    if (!isAssignment) continue;
    const weightMatch = title.match(/(\d{1,2}(?:\.\d+)?)\s*%/);
    events.push({
      title,
      date,
      type: isExam ? "exam" : "deadline",
      weight: weightMatch ? Number(weightMatch[1]) : 0,
      effortMinutes: isExam ? 180 : /paper|essay|project/i.test(title) ? 240 : 60,
      description: `From syllabus: ${line.slice(0, 220)}`,
    });
  }
  if (grading.length === 0) warnings.push("No grading weights found. Add categories by hand in Grades.");
  if (events.length === 0) warnings.push("No dated assignments found. The format may be unusual or dates are in a table image. Add items manually.");
  warnings.push("AI extraction can miss or misread items. Check every date and weight against the original syllabus before saving.");
  return { course: { name: courseName, code: "", credits: 3, grading }, events: events.slice(0, 40), grading, warnings };
}

function mockDegreeAudit(payload: Record<string, unknown>): { requirements: { name: string; category: string; credits: number; status: string; courses: string[]; notes?: string }[]; totalCredits: number; warnings: string[] } {
  const text = String(payload.text ?? "");
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const requirements: { name: string; category: string; credits: number; status: string; courses: string[]; notes?: string }[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const creditMatch = line.match(/(\d+(?:\.\d+)?)\s*(?:credits?|hrs?|hours?)/i);
    if (!creditMatch && !/\b(core|elective|requirement|general education|gen ed|major|minor)\b/i.test(line)) continue;
    const name = line.replace(/\b(complete|completed|done|in progress|not started|needed|remaining|met|unmet)\b/gi, "").replace(/[-–—:•*|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const done = /\b(complete|completed|done|met|✓|✔|satisfied)\b/i.test(line) && !/\b(not|incomplete|unmet)\b/i.test(line);
    const progress = /\b(in progress|taking|current)\b/i.test(line);
    requirements.push({
      name,
      category: /elective/i.test(line) ? "Elective" : /general|gen ed/i.test(line) ? "General education" : /minor/i.test(line) ? "Minor" : "Major",
      credits: creditMatch ? Number(creditMatch[1]) : 3,
      status: done ? "complete" : progress ? "in_progress" : "not_started",
      courses: [],
      notes: "Extracted by the mock parser. Confirm against your official audit.",
    });
  }
  // If the text is just a list of course names or too terse, create useful starter requirements.
  if (requirements.length === 0 && text.trim()) {
    const majorMatch = text.match(/major\s*[:\-]\s*([^\n]+)/i);
    const major = majorMatch?.[1]?.trim() || "Major";
    requirements.push(
      { name: `${major} core requirements`, category: "Major", credits: 30, status: "not_started", courses: [], notes: "Starter item from mock parser. Edit credits and status to match your audit." },
      { name: "General education requirements", category: "General education", credits: 30, status: "not_started", courses: [], notes: "Starter item from mock parser." },
      { name: "Free electives", category: "Elective", credits: 30, status: "not_started", courses: [], notes: "Starter item from mock parser." },
    );
  }
  return {
    requirements,
    totalCredits: requirements.reduce((sum, r) => sum + r.credits, 0),
    warnings: ["The mock parser reads lines and keywords; it does not fully understand your audit. Review and edit every requirement. Graduation requirements must be confirmed with your registrar."],
  };
}

function mockGradeOpenAnswer(payload: Record<string, unknown>): { score: number; correct: boolean; feedback: string; missing: string[] } {
  const answer = String(payload.answer ?? "").toLowerCase();
  const expected = String(payload.expected ?? "").toLowerCase();
  const words = contentWords(expected);
  const key = [...new Set(words)].filter((w) => w.length > 3);
  const found = key.filter((w) => answer.includes(w));
  const ratio = key.length > 0 ? found.length / key.length : 0;
  const score = Math.round(Math.max(0, Math.min(1, ratio * 1.15)) * 100);
  return {
    score,
    correct: score >= 60,
    feedback: score >= 60 ? "Your answer includes the main idea from the notes. Compare the wording with the explanation to catch anything you missed." : "Your answer does not yet include enough of the key idea from the notes.",
    missing: key.filter((w) => !answer.includes(w)).slice(0, 6),
  };
}

function mockGradeEssay(payload: Record<string, unknown>): { score: number; rubric: { criterion: string; score: number; feedback: string }[]; feedback: string; strengths: string[]; improvements: string[] } {
  const answer = String(payload.answer ?? "");
  const rubric = (payload.rubric ?? []) as { criterion: string; weight: number; detail: string }[];
  const wordsCount = (answer.match(/\b[\w'-]+\b/g) ?? []).length;
  const paragraphs = answer.split(/\n\s*\n/).filter((p) => p.trim().split(/\s+/).length > 8).length;
  const hasEvidence = /\b(for example|according to|the notes|as shown|evidence|because)\b/i.test(answer);
  const base = Math.min(1, wordsCount / 180) * 0.55 + Math.min(1, paragraphs / 3) * 0.2 + (hasEvidence ? 0.2 : 0.05) + 0.05;
  const total = rubric.length > 0 ? rubric.reduce((sum, r) => sum + r.weight, 0) : 100;
  const items = (rubric.length > 0 ? rubric : [{ criterion: "Overall", weight: 100, detail: "" }]).map((r, index) => {
    const factor = Math.max(0.25, Math.min(1, base + (index === 0 ? 0.08 : 0) - (index === 2 && !hasEvidence ? 0.15 : 0)));
    const score = Math.round(factor * r.weight);
    return {
      criterion: r.criterion,
      score,
      feedback:
        factor >= 0.8
          ? `Strong work on ${r.criterion.toLowerCase()}. ${r.detail}`
          : factor >= 0.55
            ? `Developing. ${r.detail} Add one specific sentence or example to strengthen this criterion.`
            : `Needs work. ${r.detail} Start by writing one clear sentence that directly answers this part.`,
    };
  });
  const overall = Math.round((items.reduce((sum, r) => sum + r.score, 0) / Math.max(1, total)) * 100);
  return {
    score: Math.max(0, Math.min(100, overall)),
    rubric: items,
    feedback: `This is an estimate from the mock grader based on length, paragraph structure, and use of evidence. Your instructor may grade differently.`,
    strengths: [wordsCount >= 120 ? "You developed the answer beyond a few sentences." : "You made a start.", paragraphs >= 2 ? "You separated your ideas into paragraphs." : "The answer is focused.", hasEvidence ? "You referred to evidence or reasons." : "You stayed on the topic."],
    improvements: [wordsCount < 150 ? "Add a specific example for each main point." : "Check that every paragraph connects back to the question.", hasEvidence ? "Explain why your evidence supports the claim — do not just mention it." : "Add evidence from the notes or readings.", paragraphs < 2 ? "Use short paragraphs so each part of the rubric is easy to find." : "End with a sentence that answers the question directly."],
  };
}

function mockPracticeQuestions(payload: Record<string, unknown>): { questions: { prompt: string; options: string[]; answer: string; explanation: string }[] } {
  const exam = String(payload.exam ?? "GRE").toUpperCase();
  const count = Math.max(3, Math.min(10, Number(payload.count ?? 5)));
  const banks: Record<string, { prompt: string; options: string[]; answer: string; explanation: string }[]> = {
    GRE: [
      { prompt: "If 3x + 7 = 22, what is the value of 6x + 1?", options: ["25", "31", "37", "43"], answer: "31", explanation: "x = 5, so 6x + 1 = 31. Notice you can also double (3x) to get 6x = 30 without finding x separately." },
      { prompt: "A store raises a $40 jacket by 25%, then discounts it by 20%. What is the final price?", options: ["$40", "$42", "$44", "$45"], answer: "$40", explanation: "40 × 1.25 = 50; 50 × 0.8 = 40. Multiplying by 1.25 and 0.8 gives 1, so the price returns to $40." },
      { prompt: "Choose the word that best completes the sentence: 'Her argument was ___; every premise followed from the one before it.'", options: ["tenuous", "coherent", "superfluous", "ubiquitous"], answer: "coherent", explanation: "Coherent means logically consistent. The clue is that every premise follows from the previous one." },
      { prompt: "Which is greater: the average of 4, 9, 11, 16 or the median of 4, 9, 11, 16?", options: ["Average", "Median", "They are equal", "Cannot be determined"], answer: "They are equal", explanation: "Average = 40/4 = 10. Median = (9 + 11)/2 = 10." },
      { prompt: "A circle has circumference 12π. What is its area?", options: ["6π", "12π", "36π", "144π"], answer: "36π", explanation: "r = C/(2π) = 6, so area = πr² = 36π." },
    ],
    LSAT: [
      { prompt: "All poets in the workshop read on Fridays. Some Friday readers also play chess. Which must be true?", options: ["Some poets play chess.", "All chess players read on Fridays.", "Every poet in the workshop reads on Fridays.", "No poet plays chess."], answer: "Every poet in the workshop reads on Fridays.", explanation: "The first sentence guarantees this directly. 'Some Friday readers play chess' does not tell us whether any poets are among them." },
      { prompt: "A city bans cars from its center and traffic speeds up. Which assumption is needed to conclude the ban caused the speedup?", options: ["No other major change affected traffic in the same period.", "Drivers opposed the ban.", "The city has good public transit.", "Traffic was slow before the ban."], answer: "No other major change affected traffic in the same period.", explanation: "To conclude causation from a before/after comparison, you need to rule out other explanations for the change." },
      { prompt: "If the library closes, the study group meets online. The study group did not meet online. What follows?", options: ["The library did not close.", "The library closed.", "The group met at the library.", "Nothing follows."], answer: "The library did not close.", explanation: "This is modus tollens: if L then O; not O; therefore not L." },
      { prompt: "A columnist argues that because one policy reduced crime in one city, it will reduce crime everywhere. The argument's flaw is that it...", options: ["relies on a single case to make a universal claim", "uses a term ambiguously", "attacks the person rather than the argument", "assumes the conclusion"], answer: "relies on a single case to make a universal claim", explanation: "One example cannot by itself establish that the policy works in every city." },
      { prompt: "Which one of the following most weakens the claim 'Online courses are always easier than in-person courses'?", options: ["A single online course that is harder than an in-person course.", "A survey showing many students like online courses.", "A professor who teaches both formats.", "A rise in online enrollment."], answer: "A single online course that is harder than an in-person course.", explanation: "A universal claim ('always') is refuted by one counterexample." },
    ],
    MCAT: [
      { prompt: "A 2 kg object moving at 3 m/s collides inelastically with a stationary 4 kg object. What is their common velocity after collision?", options: ["0.5 m/s", "1.0 m/s", "1.5 m/s", "2.0 m/s"], answer: "1.0 m/s", explanation: "Momentum is conserved: (2)(3) = (2 + 4)v, so v = 1 m/s. Kinetic energy is not conserved in an inelastic collision." },
      { prompt: "Which organelle is the main site of ATP production by oxidative phosphorylation?", options: ["Golgi apparatus", "Mitochondrion", "Rough endoplasmic reticulum", "Lysosome"], answer: "Mitochondrion", explanation: "The inner mitochondrial membrane hosts the electron transport chain and ATP synthase." },
      { prompt: "A solution has [H⁺] = 1 × 10⁻⁴ M. What is its pH?", options: ["2", "4", "7", "10"], answer: "4", explanation: "pH = −log[H⁺] = −log(10⁻⁴) = 4." },
      { prompt: "In classical conditioning, a tone is paired with food until the tone alone causes salivation. The tone is the:", options: ["unconditioned stimulus", "conditioned stimulus", "unconditioned response", "conditioned response"], answer: "conditioned stimulus", explanation: "After pairing, the tone becomes a learned cue (conditioned stimulus) that triggers salivation (conditioned response)." },
      { prompt: "Which statement best describes the role of a catalyst?", options: ["It increases the equilibrium constant.", "It lowers activation energy without being consumed.", "It makes an endergonic reaction exergonic.", "It changes the enthalpy of the reaction."], answer: "It lowers activation energy without being consumed.", explanation: "A catalyst provides an alternate pathway with lower activation energy. It does not change ΔG, ΔH, or the equilibrium position." },
    ],
    GMAT: [
      { prompt: "Data sufficiency: Is integer n even? (1) n² is even. (2) n + 1 is odd.", options: ["Statement (1) alone is sufficient.", "Statement (2) alone is sufficient.", "Each statement alone is sufficient.", "Statements (1) and (2) together are not sufficient."], answer: "Each statement alone is sufficient.", explanation: "If n² is even, n must be even (an odd square is odd). If n + 1 is odd, n is even. So each statement alone works." },
      { prompt: "A train travels 180 miles in 3 hours. At the same average speed, how long does a 300-mile trip take?", options: ["4 hours", "4.5 hours", "5 hours", "6 hours"], answer: "5 hours", explanation: "Speed = 180/3 = 60 mph. Time = 300/60 = 5 hours." },
      { prompt: "If x > 0 and x² − 5x = 0, what is x?", options: ["0", "4", "5", "25"], answer: "5", explanation: "x(x − 5) = 0 gives x = 0 or x = 5. Since x > 0, x = 5." },
      { prompt: "Which sentence is best? 'The report was written by the intern in a clear style.'", options: ["The intern wrote the report in a clear style.", "The report was written clearly by the intern.", "In a clear style, the report was written by the intern.", "The report, by the intern, was written clearly."], answer: "The intern wrote the report in a clear style.", explanation: "Active voice is more direct and concise. The other options keep the passive construction or add awkward phrasing." },
      { prompt: "A jar has 3 red and 5 blue marbles. One marble is drawn at random and not replaced, then a second is drawn. What is the probability both are red?", options: ["3/28", "9/64", "3/32", "1/14"], answer: "3/28", explanation: "(3/8) × (2/7) = 6/56 = 3/28." },
    ],
  };
  const bank = banks[exam] ?? banks.GRE;
  return { questions: Array.from({ length: count }, (_, i) => bank[i % bank.length]) };
}

/* ------------------------------------------------------------------ */
/* Embeddings and speech                                               */
/* ------------------------------------------------------------------ */

export const EMBEDDING_DIM = 384;

function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const EMBED_STOP = new Set(
  "the a an and or but if then than that this these those of in on at to for from by with as is are was were be been being it its can could should would may might will just also very more most some such into over under about which who whom whose what when where why how not no do does did done have has had they them their there here we our you your i me my he she his her write wrote written tell show find give explain summarize summary notes note".split(" "),
);

/** Deterministic hashed bag-of-words embedding. Good for keyword search, not semantics. */
export function mockEmbed(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = (text.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) ?? []).filter(
    (word) => word.length > 2 && !EMBED_STOP.has(word),
  );
  for (const raw of tokens) {
    const token = raw.replace(/'s$/, "").replace(/s$/, "");
    // Word feature plus light character trigram features so spelling variants overlap.
    vector[fnv1a(`w:${token}`) % EMBEDDING_DIM] += 1;
    if (token.length >= 5) {
      for (let i = 0; i < token.length - 2; i += 1) {
        vector[fnv1a(`c:${token.slice(i, i + 3)}`) % EMBEDDING_DIM] += 0.25;
      }
    }
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

function levenshtein(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1].toLowerCase() === b[j - 1].toLowerCase() ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

const SOUND_TIPS: Record<string, { sound: string; tip: string }[]> = {
  English: [
    { sound: "th", tip: "Put the tip of your tongue lightly between your teeth and blow air. Do not stop the air completely." },
    { sound: "r", tip: "Curl the tongue tip up without touching the roof of your mouth. The lips do not round as much as in many other languages." },
    { sound: "v", tip: "Touch your top teeth to your bottom lip and let your voice vibrate." },
  ],
  Spanish: [
    { sound: "rr", tip: "Tap the tongue tip against the ridge behind your top teeth several times while voicing. Start slowly, then speed up." },
    { sound: "ñ", tip: "Start with the middle of the tongue against the roof of the mouth, like the 'ny' in canyon." },
    { sound: "h", tip: "The letter h is silent in Spanish. Do not add an English h sound." },
  ],
  French: [
    { sound: "r", tip: "Make a soft sound at the back of the throat, like gently clearing it. Do not trill the tongue." },
    { sound: "u", tip: "Round your lips tightly for 'ee' and keep the tongue forward. It is not the English 'oo'." },
    { sound: "nasal vowels", tip: "Let air pass through the nose while keeping the tongue in the mouth position. Do not close with an n sound." },
  ],
  German: [
    { sound: "ch", tip: "After front vowels, spread your lips and blow air over the middle of the tongue, like an exaggerated 'sh' with no rounding." },
    { sound: "ü", tip: "Say 'ee' and round your lips without moving your tongue." },
    { sound: "r", tip: "In many regions the r is made at the back of the throat. A light tongue tap is also acceptable in singing and some accents." },
  ],
  Japanese: [
    { sound: "r", tip: "Tap the tongue once against the ridge behind the top teeth, between English r and l." },
    { sound: "tsu", tip: "Start a 't' and release into a short 'soo' sound. Keep it light." },
    { sound: "long vowels", tip: "Hold the vowel for two beats. The length changes meaning." },
  ],
  Mandarin: [
    { sound: "x", tip: "Put the tongue tip behind the bottom teeth and blow air over the front of the tongue with a smile shape." },
    { sound: "zh", tip: "Curl the tongue tip up and back slightly, then release a 'j' sound with air." },
    { sound: "tones", tip: "Tone 1 is high and flat, tone 2 rises, tone 3 dips low then rises, tone 4 falls sharply. Use a pitch meter while practicing." },
  ],
};

export function scoreSpeechMock(target: string, recognized?: string, language = "English"): SpeechScore {
  const targetWords = target.split(/\s+/).filter(Boolean);
  const spoken = (recognized && recognized.trim() ? recognized : target).split(/\s+/).filter(Boolean);
  const distance = levenshtein(targetWords.map((w) => w.replace(/[^\w']/g, "").toLowerCase()), spoken.map((w) => w.replace(/[^\w']/g, "").toLowerCase()));
  const raw = targetWords.length > 0 ? 1 - distance / Math.max(targetWords.length, spoken.length) : 0;
  const overall = Math.round(Math.max(35, Math.min(98, raw * 100)));
  const words = targetWords.map((word, index) => {
    const other = spoken[index]?.replace(/[^\w']/g, "").toLowerCase();
    const clean = word.replace(/[^\w']/g, "").toLowerCase();
    const score = other === undefined ? Math.round(overall * 0.75) : other === clean ? Math.round(Math.min(98, overall + 8)) : Math.round(Math.max(35, 70 - levenshtein([...clean], [...other]) * 12));
    return { word: word.replace(/[.,!?;:]/g, ""), score };
  });
  const langKey = Object.keys(SOUND_TIPS).find((k) => language.toLowerCase().includes(k.toLowerCase())) ?? "English";
  const tips = SOUND_TIPS[langKey].map((item) => `**${item.sound}** — ${item.tip}`);
  return {
    overall,
    words,
    tips,
    providerSupportsPhonemes: false,
    mock: true,
  };
}

/* ------------------------------------------------------------------ */
/* Provider                                                            */
/* ------------------------------------------------------------------ */

export class MockAIProvider implements AIProvider {
  readonly name = "mock";
  readonly model = "bluebook-mock-v1";
  readonly supportsPhonemes = false;

  async chat(messages: AIMessage[], options: ChatOptions = {}): Promise<string> {
    const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const safety = checkSafety(lastUser);
    if (safety.triggered) {
      return "I'm really glad you told me. Your safety matters most right now. Please call or text 988 in the US, or call your local emergency number if you are in immediate danger. Reach out to someone you trust. I'll be here when you are safe.";
    }
    const payload = options.payload ?? { message: lastUser };
    return mockChat(options.mode ?? "tutor", payload);
  }

  async structured<T>(_messages: AIMessage[], options: StructuredOptions): Promise<T> {
    const payload = ((options as StructuredOptions & { payload?: Record<string, unknown> }).payload ?? {}) as Record<string, unknown>;
    return mockStructured(options.task, payload) as T;
  }

  async transcribe(input: {
    data: Buffer;
    mime: string;
    filename?: string;
    durationSec?: number;
    title?: string;
    className?: string;
  }): Promise<TranscriptionResult> {
    // The mock cannot listen to audio. It returns a realistic, clearly-labelled
    // lecture script for the title so every downstream workflow can be tested.
    const result = buildTranscript(input.title ?? "Lecture", input.className ?? "", input.durationSec ?? 600);
    if (input.mime.startsWith("video/")) {
      result.segments = result.segments.map((s) => ({ ...s, text: s.text }));
    }
    return result;
  }

  async scoreSpeech(input: { target: string; recognized?: string; language?: string }): Promise<SpeechScore> {
    return scoreSpeechMock(input.target, input.recognized, input.language);
  }

  async synthesizeSpeech(_input: { text: string; speed?: number; language?: string }): Promise<SpeechAudio> {
    return { browserFallback: true };
  }

  async embed(texts: string[], _options?: EmbedOptions): Promise<number[][]> {
    return texts.map(mockEmbed);
  }

  async extractText(input: { kind: "image" | "pdf"; data: Buffer; mime: string; name?: string }): Promise<ExtractedText> {
    if (input.kind === "pdf") {
      return { text: await extractPdfText(input.data), mock: false };
    }
    return {
      text: "Mock OCR result: A ball is thrown upward with an initial velocity of 20 m/s. Neglecting air resistance, find the maximum height it reaches. (Use g = 9.8 m/s².)",
      mock: true,
    };
  }
}
