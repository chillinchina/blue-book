import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle, ArrowRight, BookOpen, Check, CheckCircle2, Circle, Headphones, Languages, Layers, Lightbulb, Loader2,
  MessageCircle, Mic, Pencil, Plus, RotateCcw, Send, Sparkles, Square, Trash2, Volume2,
  VolumeX, X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { useApi, useDocumentTitle } from "../lib/hooks";
import { api, errorMessage } from "../lib/api";
import { Markdown } from "../components/Markdown";
import {
  Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorState, Field, InlineNotice, Input, LoadingState,
  PageHeader, Pill, ProgressBar, SectionTitle, Select, Tabs, Textarea,
} from "../components/ui";
import { cn, formatClock, pluralize, providerDisplayName, speak, speechSupported, stopSpeaking, stripHtml, timeAgo, uid } from "../lib/utils";
import { MAX_DAILY_REVIEW, completeDailyReview, nextMastery, selectDailyReview, type VocabReviewState } from "../lib/vocabReview";

/* ------------------------------ Types ------------------------------- */

type Level = "beginner" | "intermediate" | "advanced";
type TabId = "roleplay" | "pronunciation" | "vocab" | "listening";
type ToastFn = (message: string, tone?: "default" | "success" | "danger" | "info") => void;

interface LanguageState {
  language: string;
  level: Level;
  placements: Record<string, { done: boolean; score: number; level: Level }>;
  levels: Record<string, Level>;
  vocab: VocabItem[];
  progress: ProgressPoint[];
  roleplaysCompleted: number;
  studyAbroadTarget: string;
  studyAbroadChecklist: Record<string, boolean>;
  grammarDone: Record<string, boolean>;
  listeningDone: Record<string, boolean>;
  conjugationCompleted: number;
  vocabDecks: Record<string, string>;
  sentToDeck: Record<string, string[]>;
  vocabReview: VocabReviewState;
}

interface VocabItem {
  id: string;
  word: string;
  translation: string;
  example?: string;
  mastery: number;
  addedAt: string;
  language: string;
  source?: "roleplay" | "manual";
  lastReviewedAt?: string;
  reviewCount?: number;
}

interface ProgressPoint {
  id?: string;
  date: string;
  overall: number;
  target: string;
  language?: string;
  problemSounds?: string[];
  weakWords?: string[];
}

interface GrammarDrill { question: string; choices: string[]; answer: number; explanation: string }
interface GrammarLesson {
  id: string;
  title: string;
  summary: string;
  examples: { target: string; english: string }[];
  drills: GrammarDrill[];
}
interface PlacementQuestion { id: string; prompt: string; choices: string[]; answer: number; explain: string }
interface VerbEntry { verb: string; meaning: string; forms: { pronoun: string; form: string }[] }
interface ListeningQuestion { q: string; choices: string[]; answer: number; explain: string }
interface ListeningClip { id: string; title: string; text: string; translation: string; questions: ListeningQuestion[] }
interface LanguageMeta {
  name: string;
  speechCode: string;
  quality: string;
  targets: string[];
  phrases: { target: string; english: string }[];
  soundTips: { sound: string; tip: string }[];
  toneCoaching?: string[];
  etiquette: { title: string; text: string }[];
  slang: { term: string; meaning: string; note: string }[];
}

type PanelProps = {
  language: string;
  meta: LanguageMeta;
  state: LanguageState;
  toast: ToastFn;
  mutate: (updater: (current: LanguageState) => LanguageState, successMessage?: string) => void;
};

const LEVELS: { id: Level; label: string; hint: string }[] = [
  { id: "beginner", label: "Beginner", hint: "Short sentences, slow audio, English hints" },
  { id: "intermediate", label: "Intermediate", hint: "Everyday conversation, normal speed" },
  { id: "advanced", label: "Advanced", hint: "Longer replies, slang and follow-up questions" },
];

const SCENARIOS: { id: string; label: string; emoji: string; blurb: string }[] = [
  { id: "ordering food", label: "Ordering food", emoji: "☕", blurb: "Café or restaurant" },
  { id: "asking for directions", label: "Asking for directions", emoji: "🧭", blurb: "Find a landmark" },
  { id: "meeting a roommate", label: "Meeting a roommate", emoji: "🏠", blurb: "First-day small talk" },
  { id: "job interview", label: "Job interview", emoji: "💼", blurb: "Practice interview basics" },
  { id: "doctor visit", label: "Doctor visit", emoji: "🩺", blurb: "Describe how you feel" },
  { id: "debating a movie", label: "Debating a movie", emoji: "🎬", blurb: "Share and defend an opinion" },
  { id: "custom", label: "Custom scenario", emoji: "✨", blurb: "Write your own" },
];

/* --------------------------- Language content ------------------------ */

const LANGUAGES: Record<string, LanguageMeta> = {
  Spanish: {
    name: "Spanish",
    speechCode: "es-ES",
    quality: "Mock roleplay has scripted scenes for five everyday scenarios. Custom and free-form scenes fall back to a sample script. Pronunciation feedback compares typed or browser-transcribed words, not sound.",
    targets: ["Quisiera un café, por favor.", "¿Me trae la cuenta?", "Buenas noches", "Treinta y tres"],
    phrases: [
      { target: "Hola, ¿qué tal?", english: "Hi, how's it going?" },
      { target: "Quisiera…, por favor.", english: "I would like…, please." },
      { target: "¿Puede repetirlo más despacio?", english: "Could you repeat that more slowly?" },
      { target: "No entiendo.", english: "I don't understand." },
      { target: "¿Cuánto cuesta?", english: "How much does it cost?" },
      { target: "Muchas gracias.", english: "Thank you very much." },
    ],
    soundTips: [
      { sound: "rr", tip: "Tap the tongue tip against the ridge behind your top teeth several times while voicing. Start slowly, then speed up." },
      { sound: "ñ", tip: "Start with the middle of the tongue against the roof of the mouth, like the 'ny' in canyon." },
      { sound: "h", tip: "The letter h is silent in Spanish. Do not add an English h sound." },
      { sound: "b / v", tip: "In most Spanish varieties b and v sound the same. Let the lips touch lightly, without a hard burst of air." },
    ],
    etiquette: [
      { title: "Greetings by time of day", text: "Use buenos días before midday, buenas tardes in the afternoon, and buenas noches in the evening or night. A simple hola works with friends." },
      { title: "Tú or usted?", text: "Use usted with professors, older adults, and strangers until they invite you to use tú. In Spain and much of Latin America, university staff often expect usted at first." },
      { title: "Meals run late", text: "In Spain lunch is often around 2–3 p.m. and dinner around 9–10 p.m. In many Latin American countries dinner is earlier, so follow the people around you." },
      { title: "Physical greetings vary", text: "Two cheek kisses are common in Spain and parts of Latin America; a handshake is safer with professors or when you are unsure. Let the other person lead." },
    ],
    slang: [
      { term: "vale (Spain)", meaning: "OK / got it", note: "Very common in casual speech in Spain. In class or formal writing, use de acuerdo or está bien." },
      { term: "¿qué tal?", meaning: "How's it going? / How was it?", note: "Friendly and informal. Fine with friends and classmates; too casual for a formal email to a professor." },
      { term: "chido (Mexico)", meaning: "Cool / great", note: "Slang from Mexico; regional and informal. Don't assume classmates from other countries use it." },
    ],
  },
  French: {
    name: "French",
    speechCode: "fr-FR",
    quality: "Mock roleplay has scripted French scenes only for ordering food and asking for directions; other scenes fall back to the ordering-food script. Pronunciation feedback compares typed or browser-transcribed words, not sound.",
    targets: ["Je voudrais un café, s'il vous plaît.", "Bonjour, comment allez-vous ?", "Merci beaucoup", "Les enfants"],
    phrases: [
      { target: "Bonjour, je voudrais…", english: "Hello, I would like…" },
      { target: "Vous pouvez répéter, s'il vous plaît ?", english: "Can you repeat that, please?" },
      { target: "Je ne comprends pas.", english: "I don't understand." },
      { target: "C'est combien ?", english: "How much is it?" },
      { target: "Excusez-moi.", english: "Excuse me." },
      { target: "Bonne journée !", english: "Have a good day!" },
    ],
    soundTips: [
      { sound: "r", tip: "Make a soft sound at the back of the throat, like gently clearing it. Do not trill the tongue." },
      { sound: "u", tip: "Round your lips tightly for 'ee' and keep the tongue forward. It is not the English 'oo'." },
      { sound: "nasal vowels", tip: "Let air pass through the nose while keeping the tongue in the mouth position. Do not close with an n sound." },
      { sound: "silent endings", tip: "Most final consonants are silent (petit, vous parlez). Don't pronounce the t, s, or d unless the next word starts with a vowel." },
    ],
    etiquette: [
      { title: "Bonjour first", text: "Say bonjour when you enter a shop, café, or office, and au revoir when you leave. Skipping it can feel rude." },
      { title: "Vous or tu?", text: "Use vous with strangers, teachers, and anyone older until they say tu. Use tu with friends and classmates your age." },
      { title: "Softer requests", text: "Say Je voudrais… ('I would like…') instead of Je veux… ('I want…'). The conditional sounds polite." },
      { title: "La bise varies", text: "Cheek kisses between friends vary by region and family. A handshake with new people and professors is always acceptable." },
    ],
    slang: [
      { term: "ça marche", meaning: "That works / OK", note: "Casual and very common. Use d'accord in formal writing." },
      { term: "nickel", meaning: "Great / spotless / perfect", note: "Informal. Fine with friends; avoid in an email to a professor." },
      { term: "chouette", meaning: "Nice / cool", note: "Friendly and a little old-fashioned; safe among friends but informal." },
    ],
  },
  Japanese: {
    name: "Japanese",
    speechCode: "ja-JP",
    quality: "Mock roleplay has no Japanese script yet, so replies fall back to a Spanish sample scene. Pronunciation tips, grammar drills, and phrase practice work. Add a real AI key for Japanese conversation.",
    targets: ["こんにちは", "ありがとうございます", "すみません、駅はどこですか", "たべます"],
    phrases: [
      { target: "こんにちは", english: "Hello / good afternoon" },
      { target: "ありがとうございます", english: "Thank you (polite)" },
      { target: "すみません", english: "Excuse me / sorry" },
      { target: "〜を おねがいします", english: "…, please (polite request)" },
      { target: "わかりません", english: "I don't understand" },
      { target: "もう いちど おねがいします", english: "Once more, please" },
    ],
    soundTips: [
      { sound: "r", tip: "Tap the tongue once against the ridge behind the top teeth, between English r and l." },
      { sound: "tsu", tip: "Start a 't' and release into a short 'soo' sound. Keep it light." },
      { sound: "long vowels", tip: "Hold the vowel for two beats. The length changes meaning, as in おばさん (aunt) and おばあさん (grandmother)." },
      { sound: "pitch accent", tip: "Japanese uses pitch, not stress. Listen for whether the pitch drops after a syllable; don't make one syllable loudly English-stressed." },
    ],
    etiquette: [
      { title: "Remove shoes inside", text: "Take off your shoes at homes, some restaurants, and traditional rooms. Socks without holes are a quiet kindness." },
      { title: "San after names", text: "Add さん (san) to other people's names: 田中さん (Tanaka-san). Never add san to your own name." },
      { title: "Quiet trains", text: "Keep phone calls and loud conversations off trains and buses. Mute your phone's sound." },
      { title: "Sumimasen goes far", text: "すみません (sumimasen) gets attention like 'excuse me', apologizes lightly, and even says a polite thank you when someone helps you." },
    ],
    slang: [
      { term: "やばい (yabai)", meaning: "Amazing / awful — depends on tone", note: "Very casual young-person slang. Don't use with professors or in formal writing." },
      { term: "ちょっと… (chotto…)", meaning: "A little… / hmm, that's difficult", note: "A soft way to say no or pause. Saying just ちょっと with a pause can politely decline." },
      { term: "すごい (sugoi)", meaning: "Wow / amazing", note: "Casual and common. In formal settings, choose すばらしい or another polite phrase." },
    ],
  },
  Mandarin: {
    name: "Mandarin",
    speechCode: "zh-CN",
    quality: "Mock roleplay has no Mandarin script yet, so replies fall back to a Spanish sample scene. Tone coaching, pronunciation tips, grammar drills, and phrase practice work. Add a real AI key for conversation.",
    targets: ["你好", "谢谢", "我想要一杯茶", "mā má mǎ mà"],
    phrases: [
      { target: "你好", english: "Hello" },
      { target: "谢谢", english: "Thank you" },
      { target: "我想要一杯茶", english: "I would like a cup of tea" },
      { target: "请再说一遍", english: "Please say it again" },
      { target: "我不明白", english: "I don't understand" },
      { target: "多少钱？", english: "How much is it?" },
    ],
    soundTips: [
      { sound: "x / q / j", tip: "Put the tongue tip behind the bottom teeth and raise the front of the tongue toward the hard palate. Lips can spread for x and round for q." },
      { sound: "zh / ch / sh / r", tip: "Curl the tongue tip up toward the ridge behind the top teeth, with the lips slightly rounded." },
      { sound: "aspiration", tip: "In p, t, k, c, ch, q, let a clear puff of air out. In b, d, g, j, zh, keep the puff weak." },
      { sound: "neutral tone", tip: "Neutral-tone syllables are short and light. Don't give them a full tone shape; their pitch follows the syllable before." },
    ],
    toneCoaching: [
      "1st tone (mā 妈): high and flat, like holding a steady note.",
      "2nd tone (má 麻): starts in the middle and rises, like a surprised question.",
      "3rd tone (mǎ 马): dips low, then rises. In fast speech it often stays low without a big rise.",
      "4th tone (mà 骂): starts high and drops sharply, like a firm command.",
      "Practice slowly: mā, má, mǎ, mà. Then use real words: 妈妈 māma (mother), 马 mǎ (horse), 骂 mà (to scold).",
      "Tone sandhi: two 3rd tones in a row — the first becomes a 2nd tone. 你好 nǐ hǎo sounds like ní hǎo.",
    ],
    etiquette: [
      { title: "Names and titles", text: "Use a surname with a title: 王老师 (Teacher Wang), 李先生 (Mr. Li), 张阿姨 (Auntie Zhang). Family name comes first." },
      { title: "Give and receive with two hands", text: "Hand over and accept cards, gifts, and documents with both hands. It shows respect." },
      { title: "Number and gift customs", text: "Four (四 sì) sounds like death (死 sǐ), so many people avoid it. Clocks are often avoided as gifts. Follow your host's lead." },
      { title: "Shared meals", text: "Dishes are often shared. Take food from the plate nearest you, and don't stand chopsticks upright in rice. Expect hosts to offer food often." },
    ],
    slang: [
      { term: "加油 (jiāyóu)", meaning: "You can do it! / Keep going!", note: "Warm encouragement, not romantic slang. Fine with friends, classmates, and teammates." },
      { term: "厉害 (lìhai)", meaning: "Awesome / impressive / tough", note: "Casual praise. Tone and context can make it teasing or serious." },
      { term: "随便 (suíbiàn)", meaning: "Whatever / up to you", note: "Can sound relaxed or a little careless. Avoid it with elders when they ask what you want to eat." },
    ],
  },
  German: {
    name: "German",
    speechCode: "de-DE",
    quality: "Mock roleplay has no German script yet, so replies fall back to a Spanish sample scene. Pronunciation tips, grammar drills, and phrase practice work. Add a real AI key for German conversation.",
    targets: ["Ich möchte einen Kaffee, bitte.", "Guten Morgen", "Danke schön", "Ich heiße …"],
    phrases: [
      { target: "Guten Morgen", english: "Good morning" },
      { target: "Ich möchte…, bitte.", english: "I would like…, please." },
      { target: "Können Sie das wiederholen?", english: "Can you repeat that?" },
      { target: "Ich verstehe das nicht.", english: "I don't understand that." },
      { target: "Was kostet das?", english: "What does that cost?" },
      { target: "Vielen Dank.", english: "Many thanks." },
    ],
    soundTips: [
      { sound: "ch", tip: "After front vowels, spread your lips and blow air over the middle of the tongue, like an exaggerated soft 'sh' with no rounding. After back vowels it is rougher, further back." },
      { sound: "ü / ö", tip: "For ü, say 'ee' and round your lips without moving your tongue. For ö, say 'eh' and round your lips." },
      { sound: "r", tip: "In many regions the r is made at the back of the throat. A light tongue tap is also acceptable." },
      { sound: "z / w / v", tip: "z sounds like 'ts' (Zeit). w sounds like English 'v' (Wasser). v is usually 'f' in German words (Vater) but 'v' in loanwords." },
    ],
    etiquette: [
      { title: "Sie or du?", text: "Address strangers, professors, and shop staff with Sie and Herr/Frau plus surname. Wait for them to offer du." },
      { title: "Punctuality", text: "Arrive on time for class, meetings, and appointments. A few minutes early is normal for a first meeting." },
      { title: "Knock on the table", text: "At German universities, students often knock their knuckles on the table to applaud a speaker or start and end a seminar. It is a friendly tradition, not a protest." },
      { title: "Sundays are quiet", text: "Many shops are closed on Sundays. Plan groceries for Saturday, and avoid loud laundry or drilling during quiet hours." },
    ],
    slang: [
      { term: "Alles klar", meaning: "All clear / OK / got it", note: "Very common in casual speech. In formal writing use in Ordnung or verstanden." },
      { term: "Daumen drücken", meaning: "Fingers crossed / good luck", note: "Literally 'press thumbs'. Friendly and informal; fine with classmates." },
      { term: "Geht klar", meaning: "Works for me / sure", note: "Casual youth slang. Avoid in emails to professors or employers." },
    ],
  },
};

const LANGUAGE_NAMES = Object.keys(LANGUAGES);

/* --------------------------- Placement tests ------------------------- */

const PLACEMENT: Record<string, PlacementQuestion[]> = {
  Spanish: [
    { id: "es1", prompt: "¿Cómo ___?", choices: ["estás", "estoy", "está", "es"], answer: 0, explain: "Use estás with tú when asking how someone is doing. Estoy goes with yo." },
    { id: "es2", prompt: "Yo ___ estudiante.", choices: ["soy", "estoy", "es", "son"], answer: 0, explain: "Ser describes identity and profession. Yo soy estudiante." },
    { id: "es3", prompt: "Ella ___ café todas las mañanas.", choices: ["bebe", "bebo", "bebes", "beber"], answer: 0, explain: "For ella, regular -er verbs end in -e: ella bebe." },
    { id: "es4", prompt: "Me gusta ___ música.", choices: ["la", "el", "los", "las"], answer: 0, explain: "Música is feminine singular, so use la. Gustar agrees with the thing liked." },
    { id: "es5", prompt: "Ayer ___ al mercado.", choices: ["fui", "voy", "iré", "ir"], answer: 0, explain: "Ayer (yesterday) needs the preterite: yo fui." },
  ],
  French: [
    { id: "fr1", prompt: "Je ___ étudiant.", choices: ["suis", "es", "est", "ai"], answer: 0, explain: "The je form of être is suis." },
    { id: "fr2", prompt: "Comment ___ -tu ?", choices: ["vas", "es", "as", "fais"], answer: 0, explain: "Comment vas-tu ? means 'How are you?' The verb aller gives vas with tu." },
    { id: "fr3", prompt: "Elle ___ un livre.", choices: ["a", "as", "est", "ont"], answer: 0, explain: "Avoir with elle is a: elle a un livre (she has a book)." },
    { id: "fr4", prompt: "Je voudrais ___ eau, s'il vous plaît.", choices: ["de l'", "du", "des", "le"], answer: 0, explain: "Eau starts with a vowel, so the partitive de + le becomes de l'." },
    { id: "fr5", prompt: "Hier, je ___ allé au parc.", choices: ["suis", "ai", "es", "avais"], answer: 0, explain: "Aller uses être in the passé composé: je suis allé(e)." },
  ],
  Japanese: [
    { id: "ja1", prompt: "わたし ___ がくせい です。", choices: ["は", "を", "に", "で"], answer: 0, explain: "は marks the topic: 'As for me, I am a student.'" },
    { id: "ja2", prompt: "みず ___ ください。", choices: ["を", "は", "に", "が"], answer: 0, explain: "を marks the direct object of ください: water, please." },
    { id: "ja3", prompt: "「ありがとうございます」 means…", choices: ["Thank you very much", "Excuse me", "Good morning", "Goodbye"], answer: 0, explain: "ありがとうございます is a polite thank you." },
    { id: "ja4", prompt: "わたし は まいにち がっこう ___ いきます。", choices: ["に", "を", "は", "で"], answer: 0, explain: "に marks the destination of movement with いきます (to go)." },
    { id: "ja5", prompt: "たべます is the polite form of which verb?", choices: ["食べる (to eat)", "飲む (to drink)", "行く (to go)", "見る (to see)"], answer: 0, explain: "たべます is the polite ます form of 食べる (to eat)." },
  ],
  Mandarin: [
    { id: "zh1", prompt: "「你好」 means…", choices: ["Hello", "Thank you", "Goodbye", "Sorry"], answer: 0, explain: "你好 (nǐ hǎo) is the standard greeting." },
    { id: "zh2", prompt: "我 ___ 学生。", choices: ["是", "有", "在", "要"], answer: 0, explain: "是 (shì) links a noun to a noun: I am a student." },
    { id: "zh3", prompt: "一 ___ 书", choices: ["本", "个", "张", "杯"], answer: 0, explain: "本 (běn) is the measure word for books: 一本书, one book." },
    { id: "zh4", prompt: "我 ___ 茶。", choices: ["喝", "吃", "看", "听"], answer: 0, explain: "喝 (hē) means to drink. 喝茶 is to drink tea." },
    { id: "zh5", prompt: "请问，洗手间 ___ 哪里？", choices: ["在", "是", "有", "去"], answer: 0, explain: "在 (zài) states location: where is the restroom?" },
  ],
  German: [
    { id: "de1", prompt: "Ich ___ Student.", choices: ["bin", "bist", "ist", "habe"], answer: 0, explain: "The ich form of sein is bin." },
    { id: "de2", prompt: "Wie ___ es dir?", choices: ["geht", "gehst", "gehen", "ging"], answer: 0, explain: "Wie geht es dir? means 'How are you?'" },
    { id: "de3", prompt: "Der Hund ___ klein.", choices: ["ist", "bist", "sind", "habe"], answer: 0, explain: "Der Hund is third-person singular, so use ist." },
    { id: "de4", prompt: "Ich möchte ___ Wasser, bitte.", choices: ["ein", "eine", "einen", "einem"], answer: 0, explain: "Das Wasser is neuter, and the accusative neuter article stays ein." },
    { id: "de5", prompt: "Gestern ___ ich ins Kino gegangen.", choices: ["bin", "habe", "ist", "war"], answer: 0, explain: "Verbs of movement like gehen use sein in the Perfekt: ich bin gegangen." },
  ],
};

/* --------------------------- Grammar lessons ------------------------- */

const GRAMMAR: Record<string, GrammarLesson[]> = {
  Spanish: [
    {
      id: "ser-estar",
      title: "Ser vs. estar",
      summary: "Use ser for identity, origin, and what something is made of. Use estar for location, feelings, and temporary states.",
      examples: [
        { target: "Soy estudiante de biología.", english: "I am a biology student." },
        { target: "Estoy cansado hoy.", english: "I am tired today." },
        { target: "La biblioteca está al lado del café.", english: "The library is next to the café." },
      ],
      drills: [
        { question: "Mi hermana ___ médica.", choices: ["es", "está", "estás", "son"], answer: 0, explanation: "Profession is identity, so use ser: mi hermana es médica." },
        { question: "Nosotros ___ en clase ahora.", choices: ["estamos", "somos", "están", "está"], answer: 0, explanation: "Location with nosotros uses estar: estamos en clase." },
      ],
    },
    {
      id: "gender-articles",
      title: "Gender and articles",
      summary: "Nouns are masculine or feminine. Use el / un for masculine singular nouns and la / una for feminine singular nouns. Learn each noun with its article.",
      examples: [
        { target: "el libro", english: "the book (masculine)" },
        { target: "la mesa", english: "the table (feminine)" },
        { target: "un problema", english: "a problem (masculine, even though it ends in -a)" },
      ],
      drills: [
        { question: "Quiero ___ manzana.", choices: ["una", "un", "unos", "unas"], answer: 0, explanation: "Manzana is feminine singular, so use una." },
        { question: "___ problema es difícil.", choices: ["El", "La", "Los", "Las"], answer: 0, explanation: "Problema ends in -a but is masculine: el problema." },
      ],
    },
  ],
  French: [
    {
      id: "etre-avoir",
      title: "Être and avoir",
      summary: "Use être (to be) and avoir (to have) to build the present tense. Learn their forms by heart: je suis, tu es, il/elle est, nous sommes, vous êtes, ils/elles sont; j'ai, tu as, il/elle a, nous avons, vous avez, ils/elles ont.",
      examples: [
        { target: "Je suis étudiant.", english: "I am a student." },
        { target: "Elle a un frère.", english: "She has a brother." },
      ],
      drills: [
        { question: "Tu ___ raison.", choices: ["as", "es", "ai", "est"], answer: 0, explanation: "The tu form of avoir is as: tu as raison (you are right)." },
        { question: "Nous ___ à la bibliothèque.", choices: ["sommes", "avons", "êtes", "sont"], answer: 0, explanation: "The nous form of être is sommes." },
      ],
    },
    {
      id: "articles",
      title: "Articles: le, la, un, une",
      summary: "Use le / la / les for specific things and un / une / des for non-specific ones. Before a vowel or silent h, le and la become l'.",
      examples: [
        { target: "le livre", english: "the book" },
        { target: "l'école", english: "the school" },
        { target: "Je voudrais de l'eau.", english: "I would like some water." },
      ],
      drills: [
        { question: "Je voudrais ___ café.", choices: ["un", "une", "des", "de la"], answer: 0, explanation: "Café is masculine singular, so 'a coffee' is un café." },
        { question: "___ école est grande.", choices: ["L'", "Le", "La", "Les"], answer: 0, explanation: "École starts with a vowel, so le/la becomes l'." },
      ],
    },
  ],
  Japanese: [
    {
      id: "particles",
      title: "Particles: は, が, を",
      summary: "Particles come after the word they mark. は marks the topic ('as for…'), が marks the subject, and を marks the direct object.",
      examples: [
        { target: "わたし は がくせい です。", english: "I am a student." },
        { target: "みず を のみます。", english: "I drink water." },
      ],
      drills: [
        { question: "ねこ ___ すき です。", choices: ["が", "を", "に", "で"], answer: 0, explanation: "With すき (liked), が marks what is liked: ねこがすきです." },
        { question: "ほん ___ よみます。", choices: ["を", "は", "が", "に"], answer: 0, explanation: "よみます (to read) takes a direct object marked by を." },
      ],
    },
    {
      id: "masu-verbs",
      title: "Polite verbs with ます",
      summary: "Polite present verbs end in ます. Negative: replace ます with ません. Past: ました. Past negative: ませんでした. Example: たべます → たべません → たべました → たべませんでした.",
      examples: [
        { target: "まいにち ごはん を たべます。", english: "I eat a meal every day." },
        { target: "きのう がっこう へ いきました。", english: "I went to school yesterday." },
      ],
      drills: [
        { question: "あした こうえん へ ___。", choices: ["いきます", "いきません", "いきました", "いく"], answer: 0, explanation: "あした (tomorrow) takes the non-past polite form いきます." },
        { question: "きのう は なにも ___。", choices: ["たべませんでした", "たべます", "たべました", "たべません"], answer: 0, explanation: "きのう (yesterday) plus なにも ('not anything') needs the past negative: たべませんでした." },
      ],
    },
  ],
  Mandarin: [
    {
      id: "tones",
      title: "The four tones",
      summary: "Mandarin has four main tones plus a neutral tone. Tone changes meaning, so practice the pitch shape with every new word.",
      examples: [
        { target: "mā (妈)", english: "mother — high and flat" },
        { target: "mǎ (马)", english: "horse — dips low then rises" },
        { target: "mà (骂)", english: "to scold — falls sharply" },
      ],
      drills: [
        { question: "Which tone is high and flat?", choices: ["First tone (mā)", "Second tone (má)", "Third tone (mǎ)", "Fourth tone (mà)"], answer: 0, explanation: "The first tone stays high and level." },
        { question: "mǎ (马) means…", choices: ["horse", "mother", "to scold", "hemp"], answer: 0, explanation: "马 mǎ is horse; 妈 mā is mother." },
      ],
    },
    {
      id: "measure-words",
      title: "Measure words: 个, 本, 杯",
      summary: "When counting nouns, put a measure word between the number and the noun: 一个人 (one person), 一本书 (one book), 一杯茶 (one cup of tea). Many nouns use 个; 本 is for bound items like books, and 杯 is for cups or glasses.",
      examples: [
        { target: "我 有 两 个 哥哥。", english: "I have two older brothers." },
        { target: "我 想 喝 一 杯 茶。", english: "I want to drink a cup of tea." },
      ],
      drills: [
        { question: "一 ___ 书", choices: ["本", "个", "杯", "张"], answer: 0, explanation: "Books take the measure word 本: 一本书." },
        { question: "两 ___ 人", choices: ["个", "本", "杯", "张"], answer: 0, explanation: "People use the general measure word 个: 两个人." },
      ],
    },
  ],
  German: [
    {
      id: "articles-cases",
      title: "Der, die, das and the accusative",
      summary: "Every noun has a gender: der (masculine), die (feminine), das (neuter). In the accusative case (the thing receiving the action), only masculine changes: der → den and ein → einen. Die, das, and eine stay the same.",
      examples: [
        { target: "Der Mann liest ein Buch.", english: "The man reads a book. (das Buch — unchanged)" },
        { target: "Ich habe einen Bruder.", english: "I have a brother. (der Bruder → einen)" },
        { target: "Die Frau sieht das Kind.", english: "The woman sees the child." },
      ],
      drills: [
        { question: "Ich möchte ___ Kaffee.", choices: ["einen", "ein", "eine", "der"], answer: 0, explanation: "Der Kaffee is masculine and is the direct object here, so ein becomes einen." },
        { question: "Das ist ___ Buch.", choices: ["ein", "einen", "eine", "der"], answer: 0, explanation: "Das Buch is neuter, and after sein it stays in the nominative: ein Buch." },
      ],
    },
    {
      id: "verb-second",
      title: "The verb takes second position",
      summary: "In a simple statement, the verb stays in the second position. If you start with a time or place, the subject moves after the verb.",
      examples: [
        { target: "Ich gehe morgen ins Kino.", english: "I am going to the cinema tomorrow." },
        { target: "Morgen gehe ich ins Kino.", english: "Tomorrow I am going to the cinema." },
      ],
      drills: [
        { question: "Heute ___ ich Fußball.", choices: ["spiele", "spielst", "spielen", "spielt"], answer: 0, explanation: "Heute is position one, so the verb is position two and agrees with ich: spiele." },
        { question: "Am Montag ___ wir Deutsch.", choices: ["lernen", "lernst", "lernt", "lerne"], answer: 0, explanation: "The subject wir takes the verb ending -en: lernen." },
      ],
    },
  ],
};

/* ------------------------- Verb conjugation -------------------------- */

const VERBS: Record<string, { note: string; verbs: VerbEntry[] }> = {
  Spanish: {
    note: "Present tense. Accents are optional in checking, but write them to build the habit.",
    verbs: [
      { verb: "hablar", meaning: "to speak", forms: [{ pronoun: "yo", form: "hablo" }, { pronoun: "tú", form: "hablas" }, { pronoun: "él / ella / usted", form: "habla" }, { pronoun: "nosotros", form: "hablamos" }, { pronoun: "ellos / ellas", form: "hablan" }] },
      { verb: "comer", meaning: "to eat", forms: [{ pronoun: "yo", form: "como" }, { pronoun: "tú", form: "comes" }, { pronoun: "él / ella / usted", form: "come" }, { pronoun: "nosotros", form: "comemos" }, { pronoun: "ellos / ellas", form: "comen" }] },
      { verb: "ser", meaning: "to be (identity)", forms: [{ pronoun: "yo", form: "soy" }, { pronoun: "tú", form: "eres" }, { pronoun: "él / ella / usted", form: "es" }, { pronoun: "nosotros", form: "somos" }, { pronoun: "ellos / ellas", form: "son" }] },
    ],
  },
  French: {
    note: "Present tense. Accents are optional in checking, but write them to build the habit.",
    verbs: [
      { verb: "parler", meaning: "to speak", forms: [{ pronoun: "je", form: "parle" }, { pronoun: "tu", form: "parles" }, { pronoun: "il / elle", form: "parle" }, { pronoun: "nous", form: "parlons" }, { pronoun: "ils / elles", form: "parlent" }] },
      { verb: "être", meaning: "to be", forms: [{ pronoun: "je", form: "suis" }, { pronoun: "tu", form: "es" }, { pronoun: "il / elle", form: "est" }, { pronoun: "nous", form: "sommes" }, { pronoun: "ils / elles", form: "sont" }] },
      { verb: "avoir", meaning: "to have", forms: [{ pronoun: "j'", form: "ai" }, { pronoun: "tu", form: "as" }, { pronoun: "il / elle", form: "a" }, { pronoun: "nous", form: "avons" }, { pronoun: "ils / elles", form: "ont" }] },
    ],
  },
  Japanese: {
    note: "Japanese verbs do not change for person. Train the polite ます forms: present, present negative, past, and past negative. Type the verb part only.",
    verbs: [
      { verb: "食べる (to eat)", meaning: "polite forms", forms: [{ pronoun: "Polite present", form: "たべます" }, { pronoun: "Polite present negative", form: "たべません" }, { pronoun: "Polite past", form: "たべました" }, { pronoun: "Polite past negative", form: "たべませんでした" }] },
      { verb: "行く (to go)", meaning: "polite forms", forms: [{ pronoun: "Polite present", form: "いきます" }, { pronoun: "Polite present negative", form: "いきません" }, { pronoun: "Polite past", form: "いきました" }, { pronoun: "Polite past negative", form: "いきませんでした" }] },
      { verb: "する (to do)", meaning: "polite forms", forms: [{ pronoun: "Polite present", form: "します" }, { pronoun: "Polite present negative", form: "しません" }, { pronoun: "Polite past", form: "しました" }, { pronoun: "Polite past negative", form: "しませんでした" }] },
    ],
  },
  German: {
    note: "Present tense. Umlauts are optional in checking, but write them to build the habit.",
    verbs: [
      { verb: "spielen", meaning: "to play", forms: [{ pronoun: "ich", form: "spiele" }, { pronoun: "du", form: "spielst" }, { pronoun: "er / sie / es", form: "spielt" }, { pronoun: "wir", form: "spielen" }, { pronoun: "sie / Sie", form: "spielen" }] },
      { verb: "sein", meaning: "to be", forms: [{ pronoun: "ich", form: "bin" }, { pronoun: "du", form: "bist" }, { pronoun: "er / sie / es", form: "ist" }, { pronoun: "wir", form: "sind" }, { pronoun: "sie / Sie", form: "sind" }] },
      { verb: "haben", meaning: "to have", forms: [{ pronoun: "ich", form: "habe" }, { pronoun: "du", form: "hast" }, { pronoun: "er / sie / es", form: "hat" }, { pronoun: "wir", form: "haben" }, { pronoun: "sie / Sie", form: "haben" }] },
    ],
  },
};

/* --------------------------- Listening clips ------------------------- */

const CLIPS: Record<string, ListeningClip[]> = {
  Spanish: [
    {
      id: "cafe",
      title: "En la cafetería",
      text: "Buenos días. Quisiera un café con leche y un sándwich de queso, por favor.",
      translation: "Good morning. I would like a coffee with milk and a cheese sandwich, please.",
      questions: [
        { q: "What does the speaker order?", choices: ["A coffee with milk and a cheese sandwich", "A tea and a salad", "Only a coffee", "A juice and a cake"], answer: 0, explain: "Un café con leche y un sándwich de queso — coffee with milk and a cheese sandwich." },
        { q: "When does this conversation probably happen?", choices: ["In the morning", "At midnight", "In the evening", "At lunch"], answer: 0, explain: "Buenos días means good morning." },
      ],
    },
    {
      id: "banco",
      title: "¿Dónde está el banco?",
      text: "Perdón, ¿sabe dónde está el banco? Creo que está al lado de la farmacia, a la derecha.",
      translation: "Excuse me, do you know where the bank is? I think it is next to the pharmacy, on the right.",
      questions: [
        { q: "Which place is the speaker looking for?", choices: ["The bank", "The pharmacy", "The park", "The station"], answer: 0, explain: "El banco means the bank." },
        { q: "Where is it?", choices: ["Next to the pharmacy, on the right", "Across from the library", "Behind the café", "On the left of the school"], answer: 0, explain: "Al lado de la farmacia, a la derecha — next to the pharmacy, on the right." },
      ],
    },
  ],
  French: [
    {
      id: "cafe",
      title: "Au café",
      text: "Bonjour ! Je voudrais un café et un croissant, s'il vous plaît.",
      translation: "Hello! I would like a coffee and a croissant, please.",
      questions: [
        { q: "What does the speaker order?", choices: ["A coffee and a croissant", "A tea and a sandwich", "Only water", "A juice and a cake"], answer: 0, explain: "Un café et un croissant — a coffee and a croissant." },
        { q: "What does s'il vous plaît mean?", choices: ["Please", "Thank you", "Excuse me", "Goodbye"], answer: 0, explain: "S'il vous plaît is the polite 'please'." },
      ],
    },
    {
      id: "gare",
      title: "Dans la rue",
      text: "Excusez-moi, la gare est tout droit, puis à gauche.",
      translation: "Excuse me, the train station is straight ahead, then on the left.",
      questions: [
        { q: "Which place are they talking about?", choices: ["The train station", "The library", "The café", "The bank"], answer: 0, explain: "La gare means the train station." },
        { q: "What are the directions?", choices: ["Straight ahead, then left", "Turn right, then left", "Behind the pharmacy", "Upstairs, then right"], answer: 0, explain: "Tout droit, puis à gauche — straight ahead, then left." },
      ],
    },
  ],
  Japanese: [
    {
      id: "coffee",
      title: "At a café",
      text: "すみません、コーヒーを ひとつ ください。",
      translation: "Excuse me, one coffee, please.",
      questions: [
        { q: "What does the speaker ask for?", choices: ["One coffee", "Two teas", "A sandwich", "The check"], answer: 0, explain: "コーヒーを ひとつ ください — one coffee, please." },
        { q: "What is すみません (sumimasen) used for here?", choices: ["Getting attention, like 'excuse me'", "Saying goodbye", "Ordering food", "Asking the price"], answer: 0, explain: "Sumimasen gets a server's attention and softens the request." },
      ],
    },
    {
      id: "morning",
      title: "Morning routine",
      text: "わたしは まいあさ しちじに おきます。それから がっこうへ いきます。",
      translation: "I wake up at seven every morning. Then I go to school.",
      questions: [
        { q: "What time does the speaker wake up?", choices: ["Seven", "Six", "Eight", "Ten"], answer: 0, explain: "しちじ (shichiji) means seven o'clock." },
        { q: "Where does the speaker go after waking up?", choices: ["School", "Work", "The station", "The café"], answer: 0, explain: "がっこうへ いきます — go to school." },
      ],
    },
  ],
  Mandarin: [
    {
      id: "tea",
      title: "Ordering tea",
      text: "你好，我想要一杯茶和一个包子。谢谢。",
      translation: "Hello, I would like a cup of tea and a baozi. Thank you.",
      questions: [
        { q: "What does the speaker want?", choices: ["Tea and a baozi", "Coffee and bread", "Water and rice", "Tea and noodles"], answer: 0, explain: "一杯茶和一个包子 — a cup of tea and a baozi." },
        { q: "Which word means 'thank you'?", choices: ["谢谢", "你好", "请问", "想要"], answer: 0, explain: "谢谢 (xièxie) means thank you." },
      ],
    },
    {
      id: "library",
      title: "Finding the library",
      text: "请问，图书馆在哪里？在前面的右边。",
      translation: "Excuse me, where is the library? It is ahead on the right.",
      questions: [
        { q: "Which place is the speaker looking for?", choices: ["The library", "The restroom", "The station", "The dining hall"], answer: 0, explain: "图书馆 (túshūguǎn) means library." },
        { q: "Where is it?", choices: ["Ahead on the right", "Behind the speaker", "On the left", "Upstairs"], answer: 0, explain: "在前面的右边 — ahead on the right." },
      ],
    },
  ],
  German: [
    {
      id: "morning",
      title: "Beim Bäcker",
      text: "Guten Morgen! Ich möchte einen Kaffee und ein Brötchen, bitte.",
      translation: "Good morning! I would like a coffee and a roll, please.",
      questions: [
        { q: "What does the speaker order?", choices: ["A coffee and a roll", "A tea and a cake", "Water and a sandwich", "A juice and a pretzel"], answer: 0, explain: "Einen Kaffee und ein Brötchen — a coffee and a roll." },
        { q: "What time of day is it?", choices: ["Morning", "Evening", "Night", "Afternoon"], answer: 0, explain: "Guten Morgen means good morning." },
      ],
    },
    {
      id: "bahnhof",
      title: "Wo ist der Bahnhof?",
      text: "Entschuldigung, wo ist der Bahnhof? Gehen Sie geradeaus und dann rechts.",
      translation: "Excuse me, where is the train station? Go straight ahead and then right.",
      questions: [
        { q: "Which place is the speaker looking for?", choices: ["The train station", "The pharmacy", "The library", "The café"], answer: 0, explain: "Der Bahnhof means the train station." },
        { q: "What are the directions?", choices: ["Straight ahead, then right", "Left, then right", "Straight ahead, then left", "Back the way you came"], answer: 0, explain: "Geradeaus und dann rechts — straight ahead and then right." },
      ],
    },
  ],
};

/* ------------------------ Study-abroad checklist ---------------------- */

const CHECKLIST_ITEMS: { id: string; label: string; detail: string }[] = [
  { id: "passport", label: "Check your passport and visa", detail: "Many countries want a passport valid for at least six months beyond your return. Check the embassy's official site for visa rules." },
  { id: "program", label: "Confirm program dates and credits", detail: "Ask your study-abroad office in writing which credits transfer and what the add/drop deadline is." },
  { id: "insurance", label: "Arrange health insurance", detail: "Check whether your home plan covers you abroad and whether the host country requires local insurance." },
  { id: "meds", label: "Plan for prescriptions", detail: "Carry medicine in original packaging with a copy of the prescription. Check whether your medication is allowed." },
  { id: "money", label: "Set up money and a backup card", detail: "Tell your bank you are traveling, check foreign card fees, and keep a second payment method separate." },
  { id: "housing", label: "Confirm housing", detail: "Get the exact address, move-in time, and a contact name before you fly." },
  { id: "courses", label: "Pre-register for classes", detail: "List required and backup courses and email the host coordinator if registration is unclear." },
  { id: "phone", label: "Sort out phone and data", detail: "Compare an eSIM with a local SIM. Download offline maps and your airline app before you go." },
  { id: "copies", label: "Make document copies", detail: "Save scanned copies of your passport, visa, insurance, and acceptance letter in encrypted cloud storage." },
  { id: "emergency", label: "Save emergency contacts", detail: "Save the local emergency number, your embassy's address and phone, and your program's 24-hour contact." },
  { id: "packing", label: "Pack for the season and local norms", detail: "Check the weather and what people wear at your host university. Leave room for things you can buy there." },
  { id: "budget", label: "Make a monthly budget", detail: "Estimate rent, food, transport, and a small buffer. Save it where you check it each week." },
];

/* ------------------------------ Helpers ------------------------------ */

const SAVE_KEY = "/api/state/language";

function defaultState(): LanguageState {
  return {
    language: "Spanish", level: "beginner", placements: {}, levels: {}, vocab: [], progress: [], roleplaysCompleted: 0,
    studyAbroadTarget: "", studyAbroadChecklist: {}, grammarDone: {}, listeningDone: {}, conjugationCompleted: 0, vocabDecks: {}, sentToDeck: {},
    vocabReview: { streak: 0, lastCompletedOn: "" },
  };
}

type RawLanguageState = Partial<LanguageState> & { placementDone?: boolean; placementScore?: number };

function normalizeState(raw: RawLanguageState | null | undefined): LanguageState {
  const base = defaultState();
  if (!raw || typeof raw !== "object") return base;
  const language = typeof raw.language === "string" && LANGUAGES[raw.language] ? raw.language : "Spanish";
  const legacyLevel: Level = raw.level === "intermediate" || raw.level === "advanced" ? raw.level : "beginner";
  const placements: Record<string, { done: boolean; score: number; level: Level }> = {};
  if (raw.placements && typeof raw.placements === "object") {
    for (const [key, value] of Object.entries(raw.placements)) {
      if (value && typeof value === "object") {
        placements[key] = { done: Boolean(value.done), score: Math.max(0, Number(value.score) || 0), level: value.level === "intermediate" || value.level === "advanced" ? value.level : "beginner" };
      }
    }
  }
  if (!placements[language] && raw.placementDone) {
    placements[language] = { done: true, score: Math.max(0, Number(raw.placementScore) || 0), level: legacyLevel };
  }
  const levels: Record<string, Level> = {};
  if (raw.levels && typeof raw.levels === "object") {
    for (const [key, value] of Object.entries(raw.levels)) {
      if (value === "beginner" || value === "intermediate" || value === "advanced") levels[key] = value;
    }
  }
  if (!levels[language]) levels[language] = placements[language]?.level ?? legacyLevel;

  const vocab: VocabItem[] = Array.isArray(raw.vocab)
    ? raw.vocab.filter((item) => item && typeof item.word === "string" && typeof item.translation === "string").map((item) => ({
        id: item.id || uid("voc"), word: item.word, translation: item.translation, example: typeof item.example === "string" ? item.example : "",
        mastery: Math.min(2, Math.max(0, Number(item.mastery) || 0)), addedAt: item.addedAt || new Date().toISOString(), language: typeof item.language === "string" ? item.language : language,
        source: item.source === "roleplay" ? "roleplay" as const : "manual" as const,
        lastReviewedAt: typeof item.lastReviewedAt === "string" && item.lastReviewedAt ? item.lastReviewedAt : undefined,
        reviewCount: Math.max(0, Math.floor(Number(item.reviewCount) || 0)),
      }))
    : [];
  const rawReview = raw.vocabReview;
  const vocabReview: VocabReviewState = rawReview && typeof rawReview === "object"
    ? { streak: Math.max(0, Number(rawReview.streak) || 0), lastCompletedOn: typeof rawReview.lastCompletedOn === "string" ? rawReview.lastCompletedOn : "" }
    : { streak: 0, lastCompletedOn: "" };
  const progress: ProgressPoint[] = Array.isArray(raw.progress)
    ? raw.progress.filter((point) => point && typeof point.overall === "number" && typeof point.date === "string").map((point) => ({
        date: point.date, overall: Math.max(0, Math.min(100, Math.round(point.overall))), target: typeof point.target === "string" ? point.target : "",
        language: typeof point.language === "string" ? point.language : language, problemSounds: Array.isArray(point.problemSounds) ? point.problemSounds : [], weakWords: Array.isArray(point.weakWords) ? point.weakWords : [],
      }))
    : [];

  const asRecord = (value: unknown): Record<string, boolean> => (value && typeof value === "object" ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, v]) => typeof v === "boolean")) as Record<string, boolean> : {});
  const asStringRecord = (value: unknown): Record<string, string> => (value && typeof value === "object" ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string> : {});
  const asListRecord = (value: unknown): Record<string, string[]> => (value && typeof value === "object" ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).filter((x): x is string => typeof x === "string")])) as Record<string, string[]> : {});
  return {
    language, level: legacyLevel, placements, levels, vocab, progress,
    roleplaysCompleted: Math.max(0, Number(raw.roleplaysCompleted) || 0),
    studyAbroadTarget: typeof raw.studyAbroadTarget === "string" ? raw.studyAbroadTarget : "",
    studyAbroadChecklist: asRecord(raw.studyAbroadChecklist), grammarDone: asRecord(raw.grammarDone), listeningDone: asRecord(raw.listeningDone),
    conjugationCompleted: Math.max(0, Number(raw.conjugationCompleted) || 0), vocabDecks: asStringRecord(raw.vocabDecks), sentToDeck: asListRecord(raw.sentToDeck),
    vocabReview,
  };
}

/** Add vocab items, skipping ones already saved for this language. */
function mergeVocab(existing: VocabItem[], additions: { word: string; translation: string; example?: string; mastery?: number; source?: "roleplay" | "manual" }[], language: string): VocabItem[] {
  const seen = new Set(existing.map((item) => `${item.language}:${item.word.trim().toLowerCase()}`));
  const added: VocabItem[] = [];
  for (const item of additions) {
    const word = item.word.trim();
    const translation = item.translation.trim();
    if (!word || !translation) continue;
    const key = `${language}:${word.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    added.push({ id: uid("voc"), word, translation, example: item.example?.trim() ?? "", mastery: item.mastery ?? 0, addedAt: new Date().toISOString(), language, source: item.source ?? "manual", reviewCount: 0 });
  }
  return added.length > 0 ? [...added, ...existing] : existing;
}

function normalizeAnswer(value: string): string {
  return value.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
}

function levelFromPlacement(score: number): Level {
  if (score <= 2) return "beginner";
  if (score <= 4) return "intermediate";
  return "advanced";
}

function formatMonthDay(date: string): string {
  const parsed = new Date(date.length <= 10 ? `${date}T12:00:00` : date);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString("en-US", { month: "numeric", day: "numeric" });
}

/* -------------------------- Browser speech API ----------------------- */

interface SpeechRecognitionAlternativeLike { transcript?: string }
interface SpeechRecognitionResultLike { length: number; 0?: SpeechRecognitionAlternativeLike }
interface SpeechRecognitionEventLike { results: ArrayLike<SpeechRecognitionResultLike> }
interface SpeechRecognitionErrorEventLike { error?: string }
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function readSpeechResults(event: SpeechRecognitionEventLike): string {
  const parts: string[] = [];
  for (let i = 0; i < event.results.length; i += 1) {
    const alt = event.results[i]?.[0];
    if (alt?.transcript) parts.push(alt.transcript);
  }
  return parts.join(" ").trim();
}

function speechRecognitionErrorMessage(error?: string): string {
  if (error === "not-allowed" || error === "service-not-allowed") return "Microphone access was blocked, so voice input stopped. Allow the microphone in your browser settings or type your reply.";
  if (error === "no-speech") return "I didn't catch any speech. Try again, or type your reply.";
  if (error === "audio-capture") return "No microphone was found. Check your device, or type your reply.";
  if (error === "network") return "Your browser's speech recognition needs a network connection. Type your reply instead, or try again online.";
  return "Voice input stopped unexpectedly. Try again or type your reply.";
}

/** Shared read-aloud helper: toggles speaking for one key at a time. */
function useSpeaker(meta: LanguageMeta, toast: ToastFn) {
  const [speakingKey, setSpeakingKey] = useState<string | null>(null);
  const speakingRef = useRef<string | null>(null);
  speakingRef.current = speakingKey;

  useEffect(() => () => { stopSpeaking(); }, []);

  const say = useCallback((key: string, text: string, rate = 1) => {
    if (!text.trim()) return;
    if (speakingRef.current === key) {
      stopSpeaking();
      setSpeakingKey(null);
      return;
    }
    if (!speechSupported()) {
      toast("Read-aloud is not supported in this browser. Try Chrome, Edge, or Safari.", "info");
      return;
    }
    const started = speak(text, { rate, lang: meta.speechCode, onEnd: () => setSpeakingKey((current) => (current === key ? null : current)) });
    if (!started) {
      toast("Could not start read-aloud on this device.", "info");
      return;
    }
    setSpeakingKey(key);
  }, [meta.speechCode, toast]);

  return { speakingKey, say };
}

/* --------------------------- Progress chart -------------------------- */

function ProgressChart({ points }: { points: ProgressPoint[] }) {
  const sorted = [...points].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()).slice(-12);
  if (sorted.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-line bg-paper/50 px-4 py-6 text-center">
        <p className="text-sm font-semibold text-ink">No pronunciation attempts yet</p>
        <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">Score one attempt above and your progress line will start here. Try one short phrase today and another in a few days.</p>
      </div>
    );
  }
  const W = 340;
  const H = 156;
  const pad = { l: 30, r: 14, t: 14, b: 26 };
  const x = (index: number) => pad.l + (sorted.length === 1 ? (W - pad.l - pad.r) / 2 : (index * (W - pad.l - pad.r)) / (sorted.length - 1));
  const y = (value: number) => pad.t + (1 - Math.max(0, Math.min(100, value)) / 100) * (H - pad.t - pad.b);
  const line = sorted.map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(point.overall).toFixed(1)}`).join(" ");
  const area = `${line} L${x(sorted.length - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
  const latest = sorted[sorted.length - 1];
  const best = Math.max(...sorted.map((point) => point.overall));
  const recent = sorted.slice(-5);
  const average = Math.round(recent.reduce((sum, point) => sum + point.overall, 0) / recent.length);
  const labelIndexes = sorted.length <= 4 ? sorted.map((_, index) => index) : [0, Math.floor((sorted.length - 1) / 2), sorted.length - 1];

  return (
    <div>
      <div className="mb-3 grid grid-cols-3 gap-2">
        {[{ label: "Latest", value: `${latest.overall}` }, { label: "Best", value: `${best}` }, { label: "Recent average", value: `${average}` }].map((item) => (
          <div key={item.label} className="rounded-xl bg-paper/70 px-3 py-2">
            <p className="font-display text-2xl leading-none text-ink">{item.value}<span className="font-sans text-[10px] font-semibold text-muted"> /100</span></p>
            <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-muted">{item.label}</p>
          </div>
        ))}
      </div>
      <div className="rounded-2xl border border-line bg-paper/50 p-3">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full text-primary" role="img" aria-label={`Pronunciation scores over ${sorted.length} attempts. Latest ${latest.overall}, best ${best}, recent average ${average}.`}>
          {[0, 50, 100].map((tick) => (
            <g key={tick}>
              <line x1={pad.l} x2={W - pad.r} y1={y(tick)} y2={y(tick)} stroke="#8b93a7" strokeOpacity={0.3} strokeDasharray={tick === 0 ? undefined : "3 4"} />
              <text x={pad.l - 6} y={y(tick) + 3} textAnchor="end" fontSize="9" fill="#6b7180">{tick}</text>
            </g>
          ))}
          {sorted.length > 1 && <path d={area} fill="currentColor" opacity={0.08} />}
          {sorted.length > 1 && <path d={line} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />}
          {sorted.map((point, index) => (
            <g key={`${point.date}-${index}`}>
              <circle cx={x(index)} cy={y(point.overall)} r={index === sorted.length - 1 ? 5 : 3.5} fill="#ffffff" stroke="currentColor" strokeWidth={2.5}>
                <title>{`${formatMonthDay(point.date)}: ${point.overall}/100 — ${point.target}`}</title>
              </circle>
            </g>
          ))}
          {labelIndexes.map((index) => (
            <text key={index} x={x(index)} y={H - 7} textAnchor={index === 0 ? "start" : index === sorted.length - 1 ? "end" : "middle"} fontSize="9" fontWeight="600" fill="#6b7180">{formatMonthDay(sorted[index].date)}</text>
          ))}
        </svg>
      </div>
      <details className="mt-2 text-xs text-muted">
        <summary className="cursor-pointer font-semibold text-ink">Attempt history ({sorted.length})</summary>
        <ul className="mt-2 space-y-1.5">
          {[...sorted].reverse().map((point, index) => (
            <li key={`${point.date}-log-${index}`} className="flex items-start justify-between gap-3 rounded-lg bg-paper/60 px-3 py-2">
              <span className="min-w-0"><span className="block truncate font-semibold text-ink">{point.target || "Untitled attempt"}</span><span className="text-[11px]">{formatMonthDay(point.date)}</span></span>
              <span className="shrink-0 font-bold text-ink">{point.overall}/100</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/* ============================== ROLEPLAY ============================= */

interface RoleplayMessage { id: string; role: "character" | "you"; text: string; mock?: boolean }
interface ChatReply { reply: string; provider?: string; model?: string; mock?: boolean; memoriesAdded?: string[] }
interface RoleplayDebrief {
  language?: string;
  scenario?: string;
  strengths?: string[];
  corrections?: { original?: string; fixed?: string; why?: string }[];
  usefulPhrases?: { phrase?: string; meaning?: string }[];
  nextStep?: string;
  disclaimer?: string;
}

function mockRoleplayNotice(language: string, scenarioId: string): string | null {
  const scripted: Record<string, string[]> = {
    Spanish: ["ordering food", "asking for directions", "meeting a roommate", "job interview", "doctor visit"],
    French: ["ordering food", "asking for directions"],
  };
  const list = scripted[language];
  if (!list) return `The mock provider has no scripted ${language} roleplay yet, so the partner falls back to a Spanish sample scene. Add a real AI key on the server for open ${language} conversation.`;
  if (!list.includes(scenarioId)) {
    return language === "French"
      ? "Mock roleplay only has French scripts for ordering food and asking for directions. This scene falls back to the ordering-food script. Add a real AI key on the server for free conversation."
      : "Mock roleplay only has scripts for five everyday scenes. This scene falls back to the ordering-food sample. Add a real AI key on the server for open conversation.";
  }
  return null;
}

function primaryLine(text: string): string {
  return text.split(/\n\n_/)[0].trim();
}

function RoleplayPanel({ language, level, meta, state, toast, mutate, providerMock }: PanelProps & { level: Level; providerMock: boolean }) {
  const [scenarioId, setScenarioId] = useState("ordering food");
  const [customScenario, setCustomScenario] = useState("");
  const [mode, setMode] = useState<"text" | "voice">("text");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<RoleplayMessage[]>([]);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [mockProvider, setMockProvider] = useState<boolean | null>(null);
  const [debrief, setDebrief] = useState<RoleplayDebrief | null>(null);
  const [debriefBusy, setDebriefBusy] = useState(false);
  const [error, setError] = useState("");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const { speakingKey, say } = useSpeaker(meta, toast);

  const scenario = SCENARIOS.find((item) => item.id === scenarioId) ?? SCENARIOS[0];
  const effectiveScenario = scenarioId === "custom" ? customScenario.trim() || "ordering food" : scenarioId;
  const scenarioLabel = scenarioId === "custom" ? customScenario.trim() || "Custom scenario" : scenario.label;
  const voiceSupported = Boolean(getSpeechRecognition());
  const userTurns = messages.filter((message) => message.role === "you").length;

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, busy]);

  useEffect(() => () => { recognitionRef.current?.abort(); stopSpeaking(); }, []);

  const resetConversation = () => {
    stopSpeaking();
    recognitionRef.current?.abort();
    setListening(false);
    setMessages([]);
    setActive(false);
    setDebrief(null);
    setMockProvider(null);
    setInput("");
    setError("");
  };

  const chooseScenario = (id: string) => {
    setScenarioId(id);
    setError("");
    if (messages.length > 0 || active) resetConversation();
  };

  const playMessage = (key: string, raw: string) => {
    say(key, primaryLine(raw), level === "beginner" ? 0.82 : 1);
  };

  const callRoleplay = (message: string, turn: number, transcript: string) =>
    api<ChatReply>("/api/ai/chat", {
      method: "POST",
      body: { mode: "roleplay", message, payload: { scenario: effectiveScenario, language, level, turn, transcript }, saveHistory: false },
      cache: false,
      queue: false,
    });

  const start = async () => {
    if (scenarioId === "custom" && !customScenario.trim()) {
      setError("Describe your custom scenario first, for example: returning a faulty laptop at a shop.");
      return;
    }
    setError("");
    setDebrief(null);
    setMockProvider(null);
    setMessages([]);
    setBusy(true);
    stopSpeaking();
    try {
      const res = await callRoleplay("Let's start the roleplay.", 0, "");
      const message: RoleplayMessage = { id: uid("rp"), role: "character", text: res.reply, mock: res.mock };
      setMessages([message]);
      setActive(true);
      setMockProvider(Boolean(res.mock));
      if (mode === "voice") window.setTimeout(() => playMessage(message.id, message.text), 120);
      window.setTimeout(() => inputRef.current?.focus(), 80);
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  const send = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const text = input.trim();
    if (!text) {
      setError("Write or say a reply first.");
      return;
    }
    if (!active) {
      setError("Start the roleplay first.");
      return;
    }
    setError("");
    const userMessage: RoleplayMessage = { id: uid("rp"), role: "you", text };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput("");
    setBusy(true);
    const transcript = nextMessages.map((message) => `${message.role === "you" ? "You" : "Partner"}: ${message.text}`).join("\n");
    try {
      const res = await callRoleplay(text, userTurns + 1, transcript);
      const reply: RoleplayMessage = { id: uid("rp"), role: "character", text: res.reply, mock: res.mock };
      setMessages((current) => [...current, reply]);
      setMockProvider(Boolean(res.mock));
      if (mode === "voice") window.setTimeout(() => playMessage(reply.id, reply.text), 80);
    } catch (err) {
      const message = errorMessage(err);
      if (message) {
        setError(message);
        setMessages((current) => current.filter((item) => item.id !== userMessage.id));
        setInput(text);
      }
    } finally {
      setBusy(false);
    }
  };

  const toggleListening = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const Recognition = getSpeechRecognition();
    if (!Recognition) {
      toast("Voice input is not supported in this browser. Use Chrome or Edge, or type your reply below.", "info");
      return;
    }
    try {
      const recognition = new Recognition();
      recognition.lang = meta.speechCode;
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.onresult = (event) => {
        const text = readSpeechResults(event);
        if (text) setInput((previous) => (previous ? `${previous} ${text}` : text).trim());
      };
      recognition.onerror = (event) => {
        if (event.error !== "aborted") toast(speechRecognitionErrorMessage(event.error), "info");
      };
      recognition.onend = () => setListening(false);
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
    } catch {
      toast("Could not start voice input. Type your reply instead.", "info");
    }
  };

  const endRoleplay = async () => {
    if (userTurns === 0) {
      setError("Send at least one reply before asking for a debrief.");
      return;
    }
    setError("");
    setDebriefBusy(true);
    stopSpeaking();
    recognitionRef.current?.abort();
    setListening(false);
    const transcript = messages.map((message) => `${message.role === "you" ? "You" : "Partner"}: ${message.text}`).join("\n");
    try {
      const res = await api<{ result: RoleplayDebrief; mock?: boolean }>("/api/ai/task", {
        method: "POST",
        body: { task: "roleplay_debrief", payload: { transcript, language, scenario: effectiveScenario } },
        cache: false,
        queue: false,
      });
      const result = res.result ?? {};
      const additions: { word: string; translation: string; example?: string; source?: "roleplay" | "manual" }[] = [];
      for (const phrase of result.usefulPhrases ?? []) {
        if (phrase.phrase && phrase.meaning) additions.push({ word: phrase.phrase, translation: phrase.meaning, example: `Useful phrase from the “${scenarioLabel}” roleplay.`, source: "roleplay" });
      }
      for (const correction of result.corrections ?? []) {
        if (correction.fixed) additions.push({ word: correction.fixed, translation: `Correct version of: ${correction.original ?? "your sentence"}`, example: correction.why ?? "", source: "roleplay" });
      }
      mutate((current) => ({ ...current, roleplaysCompleted: (current.roleplaysCompleted ?? 0) + 1, vocab: mergeVocab(current.vocab, additions, language) }));
      setDebrief(result);
      setActive(false);
      toast(additions.length > 0 ? "Debrief ready. Useful phrases were added for daily review." : "Debrief ready.", "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setDebriefBusy(false);
    }
  };

  const notice = mockProvider === true ? mockRoleplayNotice(language, effectiveScenario) : null;
  const showMockNote = providerMock && mockProvider !== false;

  return (
    <div>
      <SectionTitle
        title="Pick a scene and start talking"
        description="The partner stays in character. At the end you get a short debrief: what went well, what to fix, and phrases worth keeping."
        action={<Pill tone="muted">{pluralize(state.roleplaysCompleted ?? 0, "roleplay")} finished</Pill>}
      />

      <div className="grid gap-4 lg:grid-cols-12">
        <Card className="p-5 lg:col-span-7">
          <div className="grid gap-2 sm:grid-cols-2">
            {SCENARIOS.map((item) => {
              const selected = scenarioId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => chooseScenario(item.id)}
                  aria-pressed={selected}
                  className={cn("flex items-start gap-3 rounded-2xl border-2 p-3 text-left transition", selected ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35")}
                >
                  <span className="text-xl leading-none" aria-hidden="true">{item.emoji}</span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-ink">{item.label}</span>
                    <span className="block text-[11px] leading-snug text-muted">{item.blurb}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {scenarioId === "custom" && (
            <div className="mt-4">
              <Field label="Describe your scene" htmlFor="custom-scenario" hint="Say who you are talking to and what you want to get done.">
                <Textarea id="custom-scenario" value={customScenario} onChange={(event) => setCustomScenario(event.target.value)} placeholder="e.g. You are a student asking a librarian for help finding a source for a paper." maxLength={300} rows={2} />
              </Field>
            </div>
          )}
          {(active || messages.length > 0) && (
            <p className="mt-3 text-[11px] leading-relaxed text-muted">Choosing another scene starts a new conversation and clears the current one.</p>
          )}
        </Card>

        <Card className="p-5 lg:col-span-5">
          <p className="section-label">Phrase bank · {language}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">Tap a phrase to hear it, then try using it in your reply.</p>
          <ul className="mt-3 space-y-1.5">
            {meta.phrases.slice(0, 6).map((phrase) => (
              <li key={phrase.target}>
                <button
                  type="button"
                  onClick={() => say(`phrase-${phrase.target}`, phrase.target, 0.9)}
                  aria-pressed={speakingKey === `phrase-${phrase.target}`}
                  className={cn("flex w-full items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition", speakingKey === `phrase-${phrase.target}` ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35")}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">{phrase.target}</span>
                    <span className="mt-0.5 block text-xs text-muted">{phrase.english}</span>
                  </span>
                  {speakingKey === `phrase-${phrase.target}` ? <VolumeX className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> : <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">Hear-it audio uses your device’s text-to-speech voice. A voice for {language} may not be installed; the phrases are still good to read aloud.</p>
        </Card>
      </div>

      {showMockNote && (
        <InlineNotice tone="mock" className="mt-4">
          <strong className="font-semibold">Provider quality note.</strong> {meta.quality} With a real AI key, quality still varies by language and model; check important phrases with a teacher or native speaker.
        </InlineNotice>
      )}
      {!providerMock && (
        <InlineNotice tone="info" className="mt-4">
          <strong className="font-semibold">Live AI roleplay.</strong> The partner stays in character and gives a debrief at the end. Conversation quality varies by language and model; check important phrases with a teacher or native speaker.
        </InlineNotice>
      )}
      {notice && <InlineNotice tone="warning" className="mt-3">{notice}</InlineNotice>}

      <Card className="mt-4 p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="section-label">Reply mode</p>
            <div className="mt-2 inline-flex rounded-full border border-line bg-paper/60 p-1" role="group" aria-label="Reply mode">
              {(["text", "voice"] as const).map((item) => (
                <button key={item} type="button" onClick={() => setMode(item)} aria-pressed={mode === item} className={cn("rounded-full px-4 py-1.5 text-xs font-bold capitalize transition", mode === item ? "bg-ink text-paper" : "text-muted hover:text-ink")}>
                  {item === "text" ? "Text" : "Voice"}
                </button>
              ))}
            </div>
            <p className="mt-2 max-w-xl text-xs leading-relaxed text-muted">
              {mode === "voice"
                ? voiceSupported ? "In voice mode, the partner's replies are read aloud and you can speak your reply. Tap Send after checking the transcript." : "Voice input is not supported in this browser (try Chrome or Edge). You can still type your replies; the partner's lines will be read aloud."
                : "Type your replies. In voice mode you can also hear the partner and speak your answer."}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {!active && (
              <Button onClick={() => void start()} loading={busy && messages.length === 0} disabled={busy || debriefBusy} icon={!(busy && messages.length === 0) ? <MessageCircle className="h-4 w-4" /> : undefined}>
                {messages.length > 0 ? "Start a new roleplay" : "Start roleplay"}
              </Button>
            )}
            {active && (
              <>
                <Button variant="secondary" onClick={resetConversation} disabled={busy || debriefBusy} icon={<RotateCcw className="h-4 w-4" />}>Start over</Button>
                <Button variant="lemon" onClick={() => void endRoleplay()} loading={debriefBusy} disabled={busy || userTurns === 0} icon={!debriefBusy ? <Sparkles className="h-4 w-4" /> : undefined}>End &amp; get debrief</Button>
              </>
            )}
          </div>
        </div>
        {error && <InlineNotice tone="danger" className="mt-4"><span role="alert">{error}</span></InlineNotice>}
      </Card>

      {(messages.length > 0 || (busy && active)) && (
        <Card className="mt-4 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-paper/40 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-ink">{scenario.emoji} {scenarioLabel}</p>
              <p className="text-[11px] text-muted">{language} · {level} · {userTurns} {userTurns === 1 ? "reply" : "replies"} from you</p>
            </div>
            {mockProvider !== null && <Pill tone={mockProvider ? "lemon" : "success"}>{mockProvider ? "Mock roleplay" : "Live AI"}</Pill>}
          </div>
          <div ref={scrollRef} className="max-h-[440px] space-y-3 overflow-y-auto px-4 py-4 sm:px-5" aria-live="polite" aria-label="Roleplay conversation">
            {messages.map((message) => (
              <div key={message.id} className={cn("flex", message.role === "you" ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[88%] sm:max-w-[78%]")}>
                  <p className={cn("mb-1 text-[10px] font-bold uppercase tracking-[0.12em]", message.role === "you" ? "text-right text-muted" : "text-muted")}>
                    {message.role === "you" ? "You" : "Partner"}
                  </p>
                  {message.role === "character" ? (
                    <div className={cn("rounded-2xl rounded-tl-md border px-4 py-3", message.mock ? "border-line bg-paper/70" : "border-primary/15 bg-primary/[0.05]")}>
                      <Markdown className="text-[15px] leading-relaxed">{message.text}</Markdown>
                      <button type="button" onClick={() => playMessage(message.id, message.text)} aria-pressed={speakingKey === message.id} className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-[11px] font-bold text-primary transition hover:bg-primary/10">
                        {speakingKey === message.id ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
                        {speakingKey === message.id ? "Stop audio" : "Hear it"}
                      </button>
                    </div>
                  ) : (
                    <div className="rounded-2xl rounded-tr-md bg-primary px-4 py-3 text-[15px] leading-relaxed text-primary-ink">
                      <p className="whitespace-pre-wrap">{message.text}</p>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && active && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-md border border-line bg-paper/70 px-4 py-3 text-sm text-muted" role="status">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" /> Partner is typing…
                </div>
              </div>
            )}
          </div>
          {active && (
            <form onSubmit={send} className="border-t border-line bg-paper/30 px-4 py-3 sm:px-5">
              <label htmlFor="roleplay-reply" className="sr-only">Your reply</label>
              <div className="flex items-end gap-2">
                <Textarea
                  id="roleplay-reply"
                  ref={inputRef}
                  value={input}
                  onChange={(event) => { setInput(event.target.value); if (error) setError(""); }}
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }}
                  placeholder={mode === "voice" ? "Speak, or type your reply here…" : `Reply in ${language}…`}
                  rows={2}
                  maxLength={2000}
                  className="min-h-[52px] flex-1"
                  disabled={busy}
                />
                {mode === "voice" && (
                  <Button type="button" variant={listening ? "danger" : "secondary"} size="icon" onClick={toggleListening} disabled={busy} aria-label={listening ? "Stop listening" : "Speak your reply"} title={listening ? "Stop listening" : "Speak your reply"} className="h-[52px] w-[52px]">
                    {listening ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </Button>
                )}
                <Button type="submit" loading={busy} disabled={!input.trim() || busy} icon={!busy ? <Send className="h-4 w-4" /> : undefined} className="h-[52px] shrink-0">Send</Button>
              </div>
              <p className="mt-2 text-[11px] text-muted">Enter sends. Shift+Enter adds a new line. {listening ? "Listening… speak now." : ""}</p>
            </form>
          )}
        </Card>
      )}

      {debrief && (
        <Card className="mt-4 p-5 sm:p-6" role="region" aria-label="Roleplay debrief">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="section-label">Debrief · {debrief.scenario ?? scenarioLabel}</p>
              <h3 className="mt-1 font-display text-3xl leading-none text-ink">Nice work showing up.</h3>
            </div>
            <Pill tone="primary"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Saved to your progress</Pill>
          </div>
          {(debrief.strengths ?? []).length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-bold uppercase tracking-wider text-success">What went well</p>
              <ul className="mt-1.5 space-y-1.5 text-sm leading-relaxed text-ink">
                {(debrief.strengths ?? []).map((item, index) => <li key={index} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" /> {item}</li>)}
              </ul>
            </div>
          )}
          {(debrief.corrections ?? []).length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-bold uppercase tracking-wider text-coral">Small fixes to try</p>
              <ul className="mt-2 space-y-2">
                {(debrief.corrections ?? []).map((item, index) => (
                  <li key={index} className="rounded-xl border border-line bg-paper/50 px-3.5 py-3 text-sm leading-relaxed">
                    {item.original && item.fixed && (
                      <p><span className="text-muted line-through">{item.original}</span> <span className="mx-1 text-faint" aria-hidden="true">→</span> <span className="font-semibold text-ink">{item.fixed}</span></p>
                    )}
                    {item.why && <p className="mt-1 text-xs text-muted">{item.why}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(debrief.usefulPhrases ?? []).length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-bold uppercase tracking-wider text-primary">Useful phrases <span className="ml-1 font-semibold normal-case tracking-normal text-muted">(added to your vocabulary)</span></p>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {(debrief.usefulPhrases ?? []).map((item, index) => (
                  <li key={index}>
                    <button type="button" onClick={() => say(`debrief-${index}`, item.phrase ?? "")} className="flex h-full w-full flex-col rounded-xl border border-line bg-paper/40 px-3.5 py-2.5 text-left transition hover:border-primary/35">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">{item.phrase}<Volume2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" /></span>
                      <span className="mt-0.5 text-xs text-muted">{item.meaning}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {debrief.nextStep && <p className="mt-4 rounded-xl bg-lemon/50 px-3.5 py-3 text-sm leading-relaxed text-ink"><strong className="font-semibold">Next step:</strong> {debrief.nextStep}</p>}
          {debrief.disclaimer && <p className="mt-3 text-[11px] leading-relaxed text-muted">{debrief.disclaimer}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => { resetConversation(); window.scrollTo({ top: 0, behavior: "smooth" }); }} icon={<RotateCcw className="h-4 w-4" />}>Start another roleplay</Button>
            <span className="self-center text-xs text-muted">Tip: the new words are in Vocabulary &amp; grammar.</span>
          </div>
        </Card>
      )}
    </div>
  );
}

/* ============================ PRONUNCIATION ========================== */

interface SpeechScoreWord { word: string; score: number; phonemes?: { sound: string; score: number }[] }
interface SpeechScoreResult {
  overall: number;
  words?: SpeechScoreWord[];
  tips?: string[];
  providerSupportsPhonemes?: boolean;
  mock?: boolean;
  transcript?: string;
  feedback?: string;
  disclaimer?: string;
}

function PronunciationPanel({ language, meta, state, toast, mutate, providerMock }: PanelProps & { providerMock: boolean }) {
  const [target, setTarget] = useState(meta.targets[0] ?? "");
  const [recognized, setRecognized] = useState("");
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SpeechScoreResult | null>(null);
  const [error, setError] = useState("");
  const [micListening, setMicListening] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | undefined>(undefined);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const { speakingKey, say } = useSpeaker(meta, toast);

  const langProgress = useMemo(
    () => state.progress.filter((point) => (point.language ?? language) === language),
    [state.progress, language],
  );
  const recentPoints = useMemo(() => [...langProgress].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()).slice(-8), [langProgress]);
  const soundCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const point of recentPoints) for (const sound of point.problemSounds ?? []) counts.set(sound, (counts.get(sound) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  }, [recentPoints]);
  const weakWords = useMemo(() => {
    const seen = new Set<string>();
    const words: string[] = [];
    for (const point of [...recentPoints].reverse()) {
      for (const word of point.weakWords ?? []) {
        const key = word.toLowerCase();
        if (!seen.has(key)) { seen.add(key); words.push(word); }
      }
    }
    return words.slice(0, 8);
  }, [recentPoints]);

  // Object URL for the latest recording.
  useEffect(() => {
    if (!blob) { setPreviewUrl(""); return; }
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  // Clean up microphone, timers, and recognition on unmount.
  useEffect(() => () => {
    window.clearInterval(timerRef.current);
    recognitionRef.current?.abort();
    try { if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop(); } catch { /* ignore */ }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    stopSpeaking();
  }, []);

  const clearTimer = () => { window.clearInterval(timerRef.current); timerRef.current = undefined; };

  const startRecording = async () => {
    setError("");
    if (!target.trim()) { setError("Pick or type a target word or sentence first."); return; }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Recording is not supported in this browser. Type what you said in the box below and score the typed words instead.");
      return;
    }
    stopSpeaking();
    setResult(null);
    setBlob(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data && event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onstop = () => {
        const type = recorder.mimeType || mime || "audio/webm";
        setBlob(new Blob(chunksRef.current, { type }));
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setBusy(false);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setElapsed(0);
      clearTimer();
      timerRef.current = window.setInterval(() => setElapsed((value) => value + 1), 1000);

      // Ask the browser for a transcript too, so the mock provider has words to compare.
      const Recognition = getSpeechRecognition();
      if (Recognition) {
        try {
          const recognition = new Recognition();
          recognition.lang = meta.speechCode;
          recognition.interimResults = false;
          recognition.continuous = true;
          recognition.onresult = (event) => { const text = readSpeechResults(event); if (text) setRecognized(text); };
          recognition.onerror = () => {};
          recognition.onend = () => setMicListening(false);
          recognition.start();
          recognitionRef.current = recognition;
          setMicListening(true);
        } catch { /* browser speech recognition is optional */ }
      }
    } catch (err) {
      const name = (err as { name?: string }).name;
      setError(name === "NotAllowedError" || name === "SecurityError"
        ? "Microphone access was blocked. Allow the microphone in your browser settings, or type what you said below."
        : name === "NotFoundError" ? "No microphone was found. Plug one in, or type what you said below."
        : "Could not start recording. Check your microphone and try again.");
      setRecording(false);
      setBusy(false);
    }
  };

  const stopRecording = () => {
    clearTimer();
    setRecording(false);
    recognitionRef.current?.stop();
    setMicListening(false);
    try {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        setBusy(true);
        recorderRef.current.stop();
      }
    } catch {
      setBusy(false);
    }
  };

  const runScore = async (mode: "recording" | "typed") => {
    setError("");
    if (!target.trim()) { setError("Pick or type a target word or sentence first."); return; }
    if (mode === "recording" && !blob) { setError("Record an attempt first, or score typed words below."); return; }
    if (mode === "typed" && !recognized.trim()) { setError("Type what you said in the box first, then score the typed words."); return; }
    setBusy(true);
    const formData = new FormData();
    formData.append("target", target.trim());
    formData.append("language", language);
    if (recognized.trim()) formData.append("recognized", recognized.trim());
    if (mode === "recording" && blob) {
      const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
      formData.append("audio", blob, `attempt.${ext}`);
    }
    try {
      const response = await api<{ score: SpeechScoreResult; provider?: string }>("/api/ai/speech/score", { method: "POST", formData, queue: false, cache: false });
      const score = response.score;
      const words = score.words ?? [];
      const lowSounds = Array.from(new Set(words.flatMap((word) => (word.phonemes ?? []).filter((item) => item.score < 75).map((item) => item.sound))));
      const weak = words.filter((word) => word.score < 75).map((word) => word.word);
      const point: ProgressPoint = { id: uid("prg"), date: new Date().toISOString(), overall: Math.max(0, Math.min(100, Math.round(Number(score.overall) || 0))), target: target.trim(), language, problemSounds: lowSounds, weakWords: weak };
      setResult(score);
      setBlob(null);
      mutate((current) => ({ ...current, progress: [...current.progress, point].slice(-80) }));
      toast(score.mock ? "Attempt saved. The mock provider compares words, not sound — read the note above the scores." : "Attempt saved to your progress.", "info");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setError(message);
    } finally {
      setBusy(false);
    }
  };

  const verdict = result ? (result.overall >= 85 ? "Clear and close to the target." : result.overall >= 70 ? "Getting there. Give the weak words one more slow pass." : "Good first try. Listen to the slow model again, then try once more.") : "";
  const scoreTone = result ? (result.overall >= 85 ? "text-success" : result.overall >= 70 ? "text-warning" : "text-danger") : "text-primary";
  const circumference = 2 * Math.PI * 32;

  return (
    <>
      <SectionTitle
        title="Pronunciation coach"
        description={`Listen to a model, record yourself, and get a score. Practice in ${language} at your own pace.`}
      />
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <Card className="p-5 sm:p-6">
            <p className="section-label">1 · Pick a target</p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {meta.targets.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => { setTarget(item); setResult(null); setError(""); }}
                  aria-pressed={target === item}
                  className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold transition", target === item ? "border-primary bg-primary/10 text-primary" : "border-line bg-paper/50 text-ink hover:border-primary/35")}
                >
                  {item}
                </button>
              ))}
            </div>
            <div className="mt-4">
              <label htmlFor="pron-target" className="label">Or type your own word or sentence</label>
              <Input id="pron-target" value={target} onChange={(event) => { setTarget(event.target.value); setError(""); }} placeholder={`A ${language} word or short sentence`} maxLength={200} className="text-base" />
            </div>

            <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-3.5">
              <p className="text-xs font-bold text-ink">Hear the model</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" disabled={!target.trim()} onClick={() => say("model-slow", target, 0.6)} icon={speakingKey === "model-slow" ? <VolumeX className="h-4 w-4 text-primary" /> : <Volume2 className="h-4 w-4 text-primary" />}>
                  {speakingKey === "model-slow" ? "Stop" : "Slow · 0.6×"}
                </Button>
                <Button variant="secondary" size="sm" disabled={!target.trim()} onClick={() => say("model-normal", target, 1)} icon={speakingKey === "model-normal" ? <VolumeX className="h-4 w-4 text-primary" /> : <Volume2 className="h-4 w-4 text-primary" />}>
                  {speakingKey === "model-normal" ? "Stop" : "Normal · 1×"}
                </Button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">Model audio uses your device’s text-to-speech voice. A {language} voice may not be installed on every device; if it sounds wrong, rely on the written tips below.</p>
            </div>

            <div className="mt-5 border-t border-line pt-5">
              <p className="section-label">2 · Record yourself</p>
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                {!recording ? (
                  <Button onClick={() => void startRecording()} disabled={busy} icon={<Mic className="h-4 w-4" />}>{blob ? "Record again" : "Start recording"}</Button>
                ) : (
                  <Button variant="danger" onClick={stopRecording} icon={<Square className="h-4 w-4" />}>Stop recording</Button>
                )}
                {recording && (
                  <span className="inline-flex items-center gap-2 text-sm font-bold tabular-nums text-ink" role="status">
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" aria-hidden="true" /> {formatClock(elapsed)}
                  </span>
                )}
                {!recording && busy && blob === null && <span className="inline-flex items-center gap-2 text-xs font-medium text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Finishing recording…</span>}
                {micListening && recording && <span className="text-[11px] font-medium text-primary">Browser speech-to-text is listening…</span>}
              </div>
              {previewUrl && !recording && (
                <div className="mt-3 rounded-xl border border-line bg-paper/50 p-2.5">
                  <audio controls src={previewUrl} className="h-9 w-full" aria-label="Your latest recording" />
                </div>
              )}
              {typeof navigator !== "undefined" && (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") && (
                <p className="mt-2 text-xs leading-relaxed text-muted">Recording is not supported in this browser. Use the typed box below to check your words.</p>
              )}
            </div>

            <div className="mt-5 border-t border-line pt-5">
              <p className="section-label">3 · Check what you said</p>
              <label htmlFor="pron-recognized" className="label mt-3">What did you say? <span className="font-normal text-faint">(optional)</span></label>
              <Textarea
                id="pron-recognized"
                value={recognized}
                onChange={(event) => { setRecognized(event.target.value); setError(""); }}
                placeholder={providerMock ? "Type the words you actually said, e.g. the sentence with your mistakes." : "Optional: type what you said, or leave blank and let the speech provider transcribe the recording."}
                rows={2}
                maxLength={400}
                disabled={recording}
              />
              <p className="hint">
                {providerMock
                  ? "The mock provider cannot hear recordings. It compares your target with the words your browser heard or that you type here. Fill this in for honest word-level feedback, or type what you said without recording."
                  : "With a live speech provider, your recording is scored directly. If you cannot record, type what you said to compare the words."}
                {micListening ? " Keep speaking; the browser is filling this in for you." : " Browser speech-to-text may fill this in while you record (Chrome and Edge on many devices)."}
              </p>
              {error && <InlineNotice tone="danger" className="mt-3"><span role="alert">{error}</span></InlineNotice>}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button onClick={() => void runScore("recording")} loading={busy && !recording} disabled={recording || !blob || busy} icon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}>Score recording</Button>
                <Button variant="secondary" onClick={() => void runScore("typed")} disabled={recording || !recognized.trim() || busy}>Score typed words</Button>
              </div>
              <p className="mt-2 text-[11px] text-muted">Scoring works with or without a microphone. Typed scoring checks the words only, not how you sounded.</p>
            </div>
          </Card>

          {result && (
            <Card className="animate-fade-up p-5 sm:p-6" role="region" aria-label="Pronunciation result">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-center gap-4">
                  <div className="relative h-20 w-20 shrink-0">
                    <svg viewBox="0 0 80 80" className="h-20 w-20 -rotate-90" aria-hidden="true">
                      <circle cx="40" cy="40" r="32" fill="none" stroke="rgb(var(--line))" strokeWidth="8" />
                      <circle cx="40" cy="40" r="32" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round" className={scoreTone} strokeDasharray={circumference} strokeDashoffset={circumference * (1 - Math.max(0, Math.min(100, result.overall)) / 100)} />
                    </svg>
                    <span className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="font-display text-3xl leading-none text-ink">{Math.round(result.overall)}</span>
                      <span className="text-[9px] font-bold uppercase tracking-wider text-muted">of 100</span>
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="section-label">Latest attempt</p>
                    <p className="mt-1 font-display text-2xl leading-tight text-ink">{verdict}</p>
                    <p className="mt-1 text-xs text-muted">Target: “{target}”</p>
                  </div>
                </div>
                <Pill tone={result.mock ? "lemon" : "success"} className="shrink-0 self-start">{result.mock ? "Mock provider" : "Speech provider"}</Pill>
              </div>

              {result.mock && (
                <InlineNotice tone="warning" className="mt-4">
                  <strong className="font-semibold">Mock scoring cannot hear your audio.</strong> It compared the target with the words your browser heard or that you typed above. Use a real speech provider for feedback on how you actually sounded.
                </InlineNotice>
              )}
              {result.transcript && <p className="mt-3 rounded-xl bg-paper/60 px-3.5 py-2.5 text-sm text-ink"><span className="font-semibold">Heard:</span> {result.transcript}</p>}
              {result.feedback && <Markdown className="mt-3 text-sm">{result.feedback}</Markdown>}

              <div className="mt-4">
                <p className="section-label">Per-word scores</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(result.words ?? []).length === 0 ? (
                    <p className="text-sm text-muted">No word-level scores were returned for this attempt.</p>
                  ) : (
                    (result.words ?? []).map((word, index) => (
                      <span
                        key={`${word.word}-${index}`}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-sm font-semibold",
                          word.score >= 85 ? "border-success/25 bg-success/10 text-ink" : word.score >= 70 ? "border-warning/35 bg-warning/10 text-ink" : "border-danger/30 bg-danger/10 text-ink",
                        )}
                        title={`${word.score} out of 100`}
                      >
                        {word.word}
                        <span className={cn("text-xs font-bold tabular-nums", word.score >= 85 ? "text-success" : word.score >= 70 ? "text-warning" : "text-danger")}>{word.score}</span>
                      </span>
                    ))
                  )}
                </div>
                <p className="mt-1.5 text-[11px] text-muted">Each chip shows the word and its score out of 100. We show numbers as well as colour so nothing depends on colour alone.</p>
              </div>

              {(result.words ?? []).some((word) => (word.phonemes ?? []).length > 0) ? (
                <div className="mt-4">
                  <p className="section-label">Per-sound scores</p>
                  <ul className="mt-2 space-y-1.5">
                    {(result.words ?? []).filter((word) => (word.phonemes ?? []).length > 0).map((word, index) => (
                      <li key={`${word.word}-ph-${index}`} className="flex flex-wrap items-center gap-1.5 text-sm">
                        <span className="font-semibold text-ink">{word.word}:</span>
                        {(word.phonemes ?? []).map((item, soundIndex) => (
                          <span key={`${item.sound}-${soundIndex}`} className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", item.score >= 80 ? "bg-success/10 text-success" : item.score >= 65 ? "bg-warning/15 text-ink" : "bg-danger/10 text-danger")}>
                            {item.sound} {item.score}
                          </span>
                        ))}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <InlineNotice tone="mock" className="mt-4">
                  <strong className="font-semibold">Sound-level scores are not available from this provider.</strong> You get word-level feedback only. We never invent per-sound scores. A speech-assessment provider with phoneme output can be plugged into the server’s AI layer later.
                </InlineNotice>
              )}

              {(result.tips ?? []).length > 0 && (
                <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-3.5">
                  <p className="text-xs font-bold text-ink">Mouth &amp; tongue tips for {language}</p>
                  <Markdown className="mt-1.5 text-sm text-ink">{(result.tips ?? []).join("\n\n")}</Markdown>
                </div>
              )}
              {result.disclaimer && <p className="mt-3 text-[11px] leading-relaxed text-muted">{result.disclaimer}</p>}
            </Card>
          )}
        </div>

        <aside className="space-y-5 lg:col-span-5">
          <Card className="p-5">
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary"><Volume2 className="h-4 w-4" aria-hidden="true" /></span>
              <div>
                <h3 className="text-[15px] font-bold text-ink">Progress over weeks</h3>
                <p className="text-[11px] text-muted">Scores for {language} attempts</p>
              </div>
            </div>
            <div className="mt-4">
              <ProgressChart points={langProgress} />
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">Lower scores are practice, not failure. One short attempt every few days beats one long cram. Progress is saved with your account.</p>
          </Card>

          <Card className="p-5">
            <p className="section-label">Mouth &amp; tongue positions · {language}</p>
            <ul className="mt-3 space-y-3">
              {meta.soundTips.map((item) => (
                <li key={item.sound}>
                  <p className="text-sm font-bold text-ink">{item.sound}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.tip}</p>
                </li>
              ))}
            </ul>
            {meta.toneCoaching && meta.toneCoaching.length > 0 && (
              <div className="mt-4 rounded-2xl border border-[#12151f]/10 bg-lemon p-4 text-[#12151f]">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#12151f]/65">Tone coaching</p>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed">
                  {meta.toneCoaching.map((tip, index) => <li key={index}>{tip}</li>)}
                </ul>
                <button type="button" onClick={() => say("tone-drill", "mā, má, mǎ, mà", 0.7)} className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#12151f]/20 bg-[#fbf8f0]/70 px-3 py-1.5 text-xs font-bold text-[#12151f] transition hover:bg-[#fbf8f0]">
                  {speakingKey === "tone-drill" ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />} {speakingKey === "tone-drill" ? "Stop tone drill" : "Hear the four tones slowly"}
                </button>
              </div>
            )}
          </Card>

          <Card className="p-5">
            <p className="section-label">Targets to revisit</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">Built from your recent attempts in {language}. Practice these words in a new sentence.</p>
            <div className="mt-3">
              <p className="text-xs font-bold text-ink">Recurring problem sounds</p>
              {soundCounts.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {soundCounts.map(([sound, count]) => <Pill key={sound} tone="danger">{sound} · {count}×</Pill>)}
                </div>
              ) : (
                <p className="mt-1 text-xs leading-relaxed text-muted">No sound-level pattern yet. {(result && !result.providerSupportsPhonemes) || providerMock ? "This provider reports words only, so no per-sound data is collected." : "Score a few attempts with a phoneme-capable provider to see recurring sounds here."}</p>
              )}
            </div>
            <div className="mt-4 border-t border-line pt-3">
              <p className="text-xs font-bold text-ink">Words under 75 recently</p>
              {weakWords.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {weakWords.map((word) => <Pill key={word} tone="lemon">{word}</Pill>)}
                </div>
              ) : (
                <p className="mt-1 text-xs leading-relaxed text-muted">{langProgress.length === 0 ? "No attempts yet. Your tricky words will show up after your first score." : "No words scored under 75 in your recent attempts. Try a harder sentence next."}</p>
              )}
            </div>
          </Card>

          <InlineNotice tone="mock">
            <strong className="font-semibold">How scoring works.</strong> Pronunciation scoring depends on the speech provider. The mock provider compares text only. A live speech provider transcribes your audio and compares words; per-sound scores appear only if that provider returns them.
          </InlineNotice>
        </aside>
      </div>
    </>
  );
}

/* ====================== VOCABULARY, GRAMMAR, PLACEMENT ================ */

function VocabPanel({ language, level, meta, state, toast, mutate }: PanelProps & { level: Level }) {
  const [word, setWord] = useState("");
  const [translation, setTranslation] = useState("");
  const [example, setExample] = useState("");
  const [addError, setAddError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState({ word: "", translation: "", example: "" });
  const [editError, setEditError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<VocabItem | null>(null);
  const [decksBusy, setDecksBusy] = useState(false);
  const [deckError, setDeckError] = useState("");
  const [drillAnswers, setDrillAnswers] = useState<Record<string, number>>({});
  const [placementAnswers, setPlacementAnswers] = useState<Record<string, number>>({});
  const [placementOpen, setPlacementOpen] = useState(!state.placements[language]?.done);
  const [placementSubmitted, setPlacementSubmitted] = useState(false);
  const [placementError, setPlacementError] = useState("");
  const [verbIndex, setVerbIndex] = useState(0);
  const [conjAnswers, setConjAnswers] = useState<Record<string, string>>({});
  const [conjChecked, setConjChecked] = useState(false);
  const [conjAwarded, setConjAwarded] = useState<string[]>([]);
  const [reviewIds, setReviewIds] = useState<string[] | null>(null);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [reviewRevealed, setReviewRevealed] = useState(false);
  const [reviewDone, setReviewDone] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);
  const { speakingKey, say } = useSpeaker(meta, toast);

  const vocab = state.vocab.filter((item) => item.language === language);
  const allDueReview = selectDailyReview(vocab, language, new Date(), 9999);
  const dueReview = allDueReview.slice(0, MAX_DAILY_REVIEW);
  const roleplaySaved = vocab.filter((item) => item.source === "roleplay").length;
  const roleplayDue = allDueReview.filter((item) => item.source === "roleplay").length;
  const reviewItem = reviewIds && reviewIds.length > 0 ? vocab.find((item) => item.id === reviewIds[reviewIndex]) ?? null : null;
  const sent = (state.sentToDeck[language] ?? []).map((item) => item.trim().toLowerCase());
  const unsent = vocab.filter((item) => !sent.includes(item.word.trim().toLowerCase()));
  const deckId = state.vocabDecks[language];
  const placement = state.placements[language];
  const placementQuestions = PLACEMENT[language] ?? [];
  const placementScore = placementQuestions.reduce((sum, question) => sum + (placementAnswers[question.id] === question.answer ? 1 : 0), 0);
  const placementComplete = placementQuestions.every((question) => placementAnswers[question.id] !== undefined);
  const lessons = GRAMMAR[language] ?? [];
  const conj = VERBS[language];
  const activeVerb = conj?.verbs[Math.min(verbIndex, conj.verbs.length - 1)];

  const addWord = (event: React.FormEvent) => {
    event.preventDefault();
    const nextWord = word.trim();
    const nextTranslation = translation.trim();
    if (!nextWord) { setAddError("Add the word or phrase you want to remember."); return; }
    if (!nextTranslation) { setAddError("Add what it means so future-you can review it."); return; }
    if (vocab.some((item) => item.word.trim().toLowerCase() === nextWord.toLowerCase())) {
      setAddError(`“${nextWord}” is already in your ${language} deck. Edit it below instead.`);
      return;
    }
    setAddError("");
    mutate((current) => ({ ...current, vocab: mergeVocab(current.vocab, [{ word: nextWord, translation: nextTranslation, example: example.trim(), source: "manual" }], language) }), "Word added to your vocabulary.");
    setWord(""); setTranslation(""); setExample("");
  };

  const startDailyReview = () => {
    if (dueReview.length === 0) {
      toast("No words are due for review right now. Come back tomorrow, or finish a roleplay to add new phrases.", "info");
      return;
    }
    setReviewIds(dueReview.map((item) => item.id));
    setReviewIndex(0);
    setReviewRevealed(false);
    setReviewDone(false);
    setReviewedCount(0);
  };

  const rateReview = (item: VocabItem, remembered: boolean) => {
    if (!reviewIds) return;
    const isLast = reviewIndex >= reviewIds.length - 1;
    const now = new Date();
    mutate((current) => {
      const nextVocab = current.vocab.map((entry) => {
        if (entry.id !== item.id) return entry;
        return { ...entry, mastery: nextMastery(entry.mastery ?? 0, remembered), lastReviewedAt: now.toISOString(), reviewCount: (entry.reviewCount ?? 0) + 1 };
      });
      return {
        ...current,
        vocab: nextVocab,
        vocabReview: isLast ? completeDailyReview(current.vocabReview, now) : current.vocabReview,
      };
    });
    setReviewedCount((count) => count + 1);
    if (isLast) {
      setReviewIds(null);
      setReviewIndex(0);
      setReviewRevealed(false);
      setReviewDone(true);
    } else {
      setReviewIndex((index) => index + 1);
      setReviewRevealed(false);
    }
  };

  const startEdit = (item: VocabItem) => {
    setEditingId(item.id);
    setEdit({ word: item.word, translation: item.translation, example: item.example ?? "" });
    setEditError("");
  };

  const saveEdit = (item: VocabItem) => {
    const nextWord = edit.word.trim();
    const nextTranslation = edit.translation.trim();
    if (!nextWord || !nextTranslation) { setEditError("A word and its meaning are both required."); return; }
    if (vocab.some((other) => other.id !== item.id && other.word.trim().toLowerCase() === nextWord.toLowerCase())) { setEditError("Another card already uses that word."); return; }
    setEditError("");
    mutate((current) => ({
      ...current,
      vocab: current.vocab.map((entry) => (entry.id === item.id ? { ...entry, word: nextWord, translation: nextTranslation, example: edit.example.trim() } : entry)),
    }));
    setEditingId(null);
  };

  const setMastery = (item: VocabItem, mastery: number) => {
    mutate((current) => ({ ...current, vocab: current.vocab.map((entry) => (entry.id === item.id ? { ...entry, mastery } : entry)) }));
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const removedWord = target.word.trim().toLowerCase();
    mutate((current) => ({
      ...current,
      vocab: current.vocab.filter((entry) => entry.id !== target.id),
      sentToDeck: { ...current.sentToDeck, [language]: (current.sentToDeck[language] ?? []).filter((item) => item !== removedWord) },
    }));
    setDeleteTarget(null);
    toast("Word removed from your vocabulary.", "success");
  };

  const sendToFlashcards = async () => {
    if (unsent.length === 0) return;
    setDecksBusy(true);
    setDeckError("");
    try {
      let targetDeckId = deckId;
      if (!targetDeckId) {
        const deckResponse = await api<{ deck: { id: string } }>("/api/decks", {
          method: "POST",
          body: { title: `${language} — Vocabulary`, description: `Words and phrases from ${language} practice in Blue Book.`, className: "Language" },
        });
        targetDeckId = deckResponse.deck.id;
      }
      const sentNow: string[] = [];
      for (const item of unsent) {
        await api(`/api/decks/${targetDeckId}/cards`, {
          method: "POST",
          body: { type: "basic", front: item.word, back: `${item.translation}${item.example ? `\n\nExample: ${item.example}` : ""}`, tags: [language, "vocab"] },
        });
        sentNow.push(item.word.trim().toLowerCase());
      }
      mutate((current) => ({
        ...current,
        vocabDecks: { ...current.vocabDecks, [language]: targetDeckId as string },
        sentToDeck: { ...current.sentToDeck, [language]: [...new Set([...(current.sentToDeck[language] ?? []), ...sentNow])] },
      }));
      toast(`${sentNow.length} ${sentNow.length === 1 ? "word" : "words"} added to your flashcards deck.`, "success");
    } catch (err) {
      const message = errorMessage(err);
      if (message) setDeckError(message);
    } finally {
      setDecksBusy(false);
    }
  };

  const submitPlacement = () => {
    if (!placementComplete) { setPlacementError("Answer every question so the placement is accurate. If you are unsure, pick your best guess."); return; }
    setPlacementError("");
    const score = placementScore;
    const suggested = levelFromPlacement(score);
    mutate((current) => ({
      ...current,
      placements: { ...current.placements, [language]: { done: true, score, level: suggested } },
      levels: { ...current.levels, [language]: suggested },
      level: suggested,
    }), `Placement saved. Practice level set to ${suggested}.`);
    setPlacementSubmitted(true);
    setPlacementOpen(true);
  };

  const checkConjugation = () => {
    if (!activeVerb) return;
    setConjChecked(true);
    const allCorrect = activeVerb.forms.every((form, index) => normalizeAnswer(conjAnswers[`${activeVerb.verb}-${index}`] ?? "") === normalizeAnswer(form.form));
    if (allCorrect && !conjAwarded.includes(activeVerb.verb)) {
      setConjAwarded((current) => [...current, activeVerb.verb]);
      mutate((current) => ({ ...current, conjugationCompleted: (current.conjugationCompleted ?? 0) + 1 }), "All forms correct. Verb added to your practice count.");
    }
  };

  const changeVerb = (nextIndex: number) => {
    setVerbIndex(nextIndex);
    setConjAnswers({});
    setConjChecked(false);
  };

  return (
    <div id="placement-test" className="scroll-mt-24 space-y-5">
      {/* ------------------------- Placement test ------------------------ */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lemon text-[#12151f]"><Lightbulb className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <p className="section-label">Placement test · {language}</p>
              <h2 className="mt-1 text-[17px] font-bold text-ink">Where should you start?</h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">Five short questions pick a starting level. Answer without looking things up so the result is useful. You can change your level any time above.</p>
            </div>
          </div>
          {placement?.done && <Pill tone="success" className="shrink-0 self-start">Placement saved · {placement.score}/{placementQuestions.length} · {placement.level}</Pill>}
        </div>

        {placementOpen ? (
          <div className="mt-5">
            <ol className="space-y-4">
              {placementQuestions.map((question, qIndex) => {
                const chosen = placementAnswers[question.id];
                const isCorrect = placementSubmitted && chosen === question.answer;
                return (
                  <li key={question.id} className="rounded-2xl border border-line bg-paper/40 p-4">
                    <p className="flex items-start gap-2 text-sm font-semibold text-ink"><span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-bold text-paper">{qIndex + 1}</span><span>{question.prompt}</span></p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {question.choices.map((choice, choiceIndex) => {
                        const selected = chosen === choiceIndex;
                        const showCorrect = placementSubmitted && choiceIndex === question.answer;
                        const showWrong = placementSubmitted && selected && choiceIndex !== question.answer;
                        return (
                          <label
                            key={choiceIndex}
                            className={cn(
                              "flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-sm transition",
                              showCorrect ? "border-success/50 bg-success/10 text-ink" : showWrong ? "border-danger/45 bg-danger/10 text-ink" : selected ? "border-primary bg-primary/[0.07] text-ink" : "border-line bg-surface text-ink hover:border-primary/35",
                              placementSubmitted && "cursor-default",
                            )}
                          >
                            <input
                              type="radio"
                              name={`placement-${language}-${question.id}`}
                              value={choiceIndex}
                              checked={selected}
                              disabled={placementSubmitted}
                              onChange={() => { setPlacementAnswers((current) => ({ ...current, [question.id]: choiceIndex })); setPlacementError(""); }}
                              className="h-4 w-4 shrink-0 accent-[rgb(var(--primary))]"
                            />
                            <span className="flex-1">{choice}</span>
                            {showCorrect && <Check className="h-4 w-4 shrink-0 text-success" aria-label="Correct answer" />}
                            {showWrong && <X className="h-4 w-4 shrink-0 text-danger" aria-label="Your answer, not correct" />}
                          </label>
                        );
                      })}
                    </div>
                    {placementSubmitted && <p className="mt-2.5 rounded-lg bg-surface/70 px-3 py-2 text-xs leading-relaxed text-muted"><strong className="font-semibold text-ink">{isCorrect ? "Correct." : `Not quite — the answer is “${question.choices[question.answer]}”.`}</strong> {question.explain}</p>}
                  </li>
                );
              })}
            </ol>
            {placementError && <InlineNotice tone="danger" className="mt-4"><span role="alert">{placementError}</span></InlineNotice>}
            {placementSubmitted ? (
              <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-primary/20 bg-primary/[0.05] p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-bold text-ink">You scored {placementScore} of {placementQuestions.length}. Suggested level: <span className="capitalize text-primary">{levelFromPlacement(placementScore)}</span>.</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">We saved this placement and set your practice level to {levelFromPlacement(placementScore)}. Use the level selector above if you want a different pace.</p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button variant="secondary" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => { setPlacementAnswers({}); setPlacementSubmitted(false); setPlacementError(""); }}>Retake</Button>
                  <Button size="sm" onClick={() => { setPlacementSubmitted(false); setPlacementOpen(false); }}>Done</Button>
                </div>
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button onClick={submitPlacement} icon={<CheckCircle2 className="h-4 w-4" />}>See my starting level</Button>
                {placement?.done && <Button variant="ghost" onClick={() => { setPlacementOpen(false); setPlacementSubmitted(false); setPlacementAnswers({}); }}>Cancel</Button>}
                <span className="text-xs text-muted">{placementComplete ? "All questions answered." : "Answer all five questions to continue."}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-line bg-paper/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm leading-relaxed text-ink">
              Saved placement: <strong className="font-semibold">{placement?.score ?? 0}/{placementQuestions.length}</strong> · starting level <strong className="font-semibold capitalize">{placement?.level ?? level}</strong>. {levelFromPlacement(placement?.score ?? 0) === level ? "Your current level matches." : "Your current level is different from the suggestion; that's fine."}
            </p>
            <Button variant="secondary" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => { setPlacementAnswers({}); setPlacementSubmitted(false); setPlacementError(""); setPlacementOpen(true); }}>Retake test</Button>
          </div>
        )}
      </Card>

      {/* ------------------------- Daily vocab review ------------------- */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lemon text-[#12151f]"><Sparkles className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <p className="section-label">Daily vocab review · {language}</p>
              <h2 className="mt-1 text-[17px] font-bold text-ink">A short review, built from your words</h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">Phrases saved from roleplay come first, then other words due for review. After you rate a word, it comes back on a schedule: new words again soon, Known words after about a week.</p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            {state.vocabReview.streak > 0 && <Pill tone="lemon">{state.vocabReview.streak}-day streak</Pill>}
            {roleplaySaved > 0 && <Pill tone="primary">{roleplaySaved} from roleplay</Pill>}
            <Pill tone="muted">{allDueReview.length} due today</Pill>
          </div>
        </div>

        {reviewIds && reviewItem ? (
          <div className="mt-5 rounded-2xl border border-line bg-paper/40 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-ink">Word {reviewIndex + 1} of {reviewIds.length}</p>
              <div className="flex items-center gap-2">
                {reviewItem.source === "roleplay" && <Pill tone="primary" className="!text-[10px]">From roleplay</Pill>}
                <button type="button" className="link text-[11px]" onClick={() => { setReviewIds(null); setReviewIndex(0); setReviewRevealed(false); }}>End review</button>
              </div>
            </div>
            <ProgressBar value={((reviewIndex + (reviewRevealed ? 0.5 : 0)) / reviewIds.length) * 100} className="mt-2" label={`Daily review progress: word ${reviewIndex + 1} of ${reviewIds.length}`} />
            <div className="mt-5 text-center">
              <p className="font-display text-3xl leading-tight text-ink sm:text-4xl">{reviewItem.word}</p>
              <p className="mt-1.5 text-xs text-muted">Say the meaning out loud, then check yourself.</p>
            </div>
            {!reviewRevealed ? (
              <div className="mt-5 flex justify-center">
                <Button onClick={() => setReviewRevealed(true)} icon={<CheckCircle2 className="h-4 w-4" />}>Show meaning</Button>
              </div>
            ) : (
              <div className="mt-5">
                <div className="rounded-xl border border-line bg-surface px-4 py-3.5 text-center">
                  <p className="text-base font-bold leading-snug text-ink">{reviewItem.translation}</p>
                  {reviewItem.example && <p className="mt-1.5 text-xs italic leading-relaxed text-muted">{reviewItem.example}</p>}
                </div>
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  <Button variant="secondary" onClick={() => rateReview(reviewItem, false)}>Still learning</Button>
                  <Button onClick={() => rateReview(reviewItem, true)} icon={<CheckCircle2 className="h-4 w-4" />}>Got it</Button>
                </div>
                <p className="mt-2 text-center text-[11px] text-muted">“Still learning” keeps it at New or Learning. “Got it” moves it one step closer to Known and spaces out its next review.</p>
              </div>
            )}
          </div>
        ) : reviewDone ? (
          <div className="mt-5 flex flex-col gap-3 rounded-2xl border border-success/30 bg-success/[0.07] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
              <div>
                <p className="text-sm font-bold text-ink">Daily review complete — {reviewedCount} {reviewedCount === 1 ? "word" : "words"} reviewed.</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  {state.vocabReview.streak > 0 ? `You are on a ${state.vocabReview.streak}-day review streak. ` : ""}Words you rated come back on a schedule: soon for still-learning words, later for words you know well. {allDueReview.length > 0 ? `${allDueReview.length} more ${allDueReview.length === 1 ? "word is" : "words are"} still due today.` : ""}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {allDueReview.length > 0 && <Button size="sm" onClick={startDailyReview}>Review next {Math.min(allDueReview.length, MAX_DAILY_REVIEW)}</Button>}
              <Button size="sm" variant="secondary" onClick={() => setReviewDone(false)}>Done</Button>
            </div>
          </div>
        ) : vocab.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-4 text-xs leading-relaxed text-muted">
            No words to review yet. Finish a roleplay and its useful phrases will land here, or add your first word below.
          </p>
        ) : allDueReview.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-4 text-xs leading-relaxed text-muted">
            You are caught up for today. New and learning words come back on a schedule, and Known words return after about a week.
          </p>
        ) : (
          <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-line bg-paper/40 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-relaxed text-muted">
              <strong className="font-semibold text-ink">{allDueReview.length} {allDueReview.length === 1 ? "word is" : "words are"} due today.</strong>{" "}
              {roleplayDue > 0 ? `${roleplayDue} ${roleplayDue === 1 ? "comes" : "come"} from roleplay. ` : ""}This round shows up to {Math.min(allDueReview.length, MAX_DAILY_REVIEW)} words, roleplay phrases first.
            </p>
            <Button onClick={startDailyReview} icon={<Sparkles className="h-4 w-4" />} className="shrink-0">Start daily review</Button>
          </div>
        )}
      </Card>

      {/* --------------------------- Vocab deck ------------------------- */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="section-label">Vocabulary deck · {language}</p>
            <h2 className="mt-1 text-[17px] font-bold text-ink">Words and phrases you want to keep</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">Words are added automatically from roleplay debriefs, or add your own. Review them in the daily review above, or send them to real flashcards when you are ready for spaced review.</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            <Pill tone="muted">{vocab.length} saved</Pill>
            <Pill tone="lemon">{vocab.filter((item) => item.mastery >= 2).length} known</Pill>
          </div>
        </div>

        <form onSubmit={addWord} className="mt-4 grid gap-3 rounded-2xl border border-line bg-paper/40 p-4 sm:grid-cols-[1fr_1fr_1.2fr_auto] sm:items-end" noValidate>
          <Field label="Word or phrase" htmlFor="vocab-word">
            <Input id="vocab-word" value={word} onChange={(event) => { setWord(event.target.value); setAddError(""); }} placeholder="e.g. la biblioteca" maxLength={80} invalid={Boolean(addError && !word.trim())} />
          </Field>
          <Field label="Meaning" htmlFor="vocab-translation">
            <Input id="vocab-translation" value={translation} onChange={(event) => { setTranslation(event.target.value); setAddError(""); }} placeholder="e.g. the library" maxLength={120} invalid={Boolean(addError && word.trim() && !translation.trim())} />
          </Field>
          <Field label="Example sentence" htmlFor="vocab-example" optional>
            <Input id="vocab-example" value={example} onChange={(event) => setExample(event.target.value)} placeholder="Estudio en la biblioteca." maxLength={200} />
          </Field>
          <Button type="submit" icon={<Plus className="h-4 w-4" />} className="sm:mb-0">Add</Button>
        </form>
        {addError && <p className="error-text" role="alert">{addError}</p>}

        {vocab.length === 0 ? (
          <div className="mt-4">
            <EmptyState icon={<BookOpen className="h-6 w-6" />} title={`No ${language} words yet`} description="Add your first word above, or finish a roleplay and the useful phrases will land here automatically." />
          </div>
        ) : (
          <ul className="mt-4 space-y-2.5">
            {vocab.map((item) => (
              <li key={item.id} className="rounded-2xl border border-line bg-paper/40 px-4 py-3.5">
                {editingId === item.id ? (
                  <div>
                    <div className="grid gap-2.5 sm:grid-cols-3">
                      <div><label htmlFor={`edit-word-${item.id}`} className="label">Word or phrase</label><Input id={`edit-word-${item.id}`} value={edit.word} onChange={(event) => { setEdit((current) => ({ ...current, word: event.target.value })); setEditError(""); }} maxLength={80} /></div>
                      <div><label htmlFor={`edit-translation-${item.id}`} className="label">Meaning</label><Input id={`edit-translation-${item.id}`} value={edit.translation} onChange={(event) => { setEdit((current) => ({ ...current, translation: event.target.value })); setEditError(""); }} maxLength={120} /></div>
                      <div><label htmlFor={`edit-example-${item.id}`} className="label">Example <span className="font-normal text-faint">(optional)</span></label><Input id={`edit-example-${item.id}`} value={edit.example} onChange={(event) => setEdit((current) => ({ ...current, example: event.target.value }))} maxLength={200} /></div>
                    </div>
                    {editError && <p className="error-text" role="alert">{editError}</p>}
                    <div className="mt-3 flex justify-end gap-2">
                      <Button variant="secondary" size="sm" onClick={() => { setEditingId(null); setEditError(""); }}>Cancel</Button>
                      <Button size="sm" onClick={() => saveEdit(item)} icon={<Check className="h-3.5 w-3.5" />}>Save word</Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span className="text-[15px] font-bold text-ink">{item.word}</span>
                        <span className="text-sm text-muted">— {item.translation}</span>
                        {item.source === "roleplay" && <Pill tone="primary" className="!text-[10px]">From roleplay</Pill>}
                        <button type="button" onClick={() => say(`vocab-${item.id}`, item.word, 0.85)} aria-label={`Hear ${item.word}`} className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-primary transition hover:bg-primary/10">
                          {speakingKey === `vocab-${item.id}` ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
                        </button>
                      </p>
                      {item.example && <p className="mt-1 text-xs italic leading-relaxed text-muted">{item.example}</p>}
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label={`Mastery for ${item.word}`}>
                        {["New", "Learning", "Known"].map((label, mastery) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => setMastery(item, mastery)}
                            aria-pressed={item.mastery === mastery}
                            className={cn("rounded-full border px-2.5 py-1 text-[11px] font-bold transition", item.mastery === mastery ? (mastery === 2 ? "border-success/40 bg-success/10 text-success" : mastery === 1 ? "border-warning/40 bg-warning/15 text-ink" : "border-primary/35 bg-primary/10 text-primary") : "border-line bg-surface text-muted hover:text-ink")}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1 self-start">
                      <button type="button" className="btn-icon h-9 w-9" aria-label={`Edit ${item.word}`} onClick={() => startEdit(item)}><Pencil className="h-3.5 w-3.5" /></button>
                      <button type="button" className="btn-icon h-9 w-9 text-muted hover:!bg-danger/10 hover:!text-danger" aria-label={`Delete ${item.word}`} onClick={() => setDeleteTarget(item)}><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-5 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-ink">Spaced repetition, handled for you</p>
            <p className="text-xs leading-relaxed text-muted">
              {unsent.length > 0
                ? `${unsent.length} ${unsent.length === 1 ? "word is" : "words are"} not in flashcards yet. This creates or reuses “${language} — Vocabulary” and adds only new words.`
                : deckId ? "Every word in this deck is already in your flashcards. Edit a word or add a new one to send more." : "Add a word to send it to flashcards."}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            {unsent.length > 0 && <Button onClick={() => void sendToFlashcards()} loading={decksBusy} icon={!decksBusy ? <Layers className="h-4 w-4" /> : undefined}>{deckId ? `Add ${unsent.length} new to Flashcards` : `Send ${unsent.length} to Flashcards`}</Button>}
            {deckId && <Link to={`/flashcards/${deckId}`} className="btn-secondary">Open deck</Link>}
          </div>
        </div>
        {deckError && <InlineNotice tone="danger" className="mt-3"><span role="alert">{deckError}</span></InlineNotice>}
      </Card>

      {/* ------------------------- Grammar lessons ---------------------- */}
      <section aria-labelledby="grammar-title">
        <div className="mb-3">
          <p className="section-label">Short lessons &amp; drills</p>
          <h2 id="grammar-title" className="mt-1 text-[17px] font-bold text-ink">Grammar that shows up every day</h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">Read the explanation, listen to the examples, then try two quick questions. Wrong answers explain why; nothing is graded or timed.</p>
        </div>
        <div className="space-y-4">
          {lessons.map((lesson) => {
            const doneKey = `${language}:${lesson.id}`;
            const studied = Boolean(state.grammarDone[doneKey]);
            return (
              <Card key={lesson.id} className="p-5 sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h3 className="text-[16px] font-bold text-ink">{lesson.title}</h3>
                    <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-ink/85">{lesson.summary}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => mutate((current) => ({ ...current, grammarDone: { ...current.grammarDone, [doneKey]: !studied } }))}
                    aria-pressed={studied}
                    className={cn("inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition", studied ? "border-success/40 bg-success/10 text-success" : "border-line bg-paper/50 text-muted hover:border-primary/35 hover:text-ink")}
                  >
                    {studied ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Circle className="h-3.5 w-3.5" aria-hidden="true" />} {studied ? "Studied" : "Mark as studied"}
                  </button>
                </div>
                <ul className="mt-4 grid gap-2 sm:grid-cols-3">
                  {lesson.examples.map((example) => (
                    <li key={example.target}>
                      <button type="button" onClick={() => say(`ex-${language}-${lesson.id}-${example.target}`, example.target, 0.85)} className="flex h-full w-full flex-col rounded-xl border border-line bg-paper/40 px-3.5 py-3 text-left transition hover:border-primary/35">
                        <span className="flex items-start justify-between gap-2 text-sm font-semibold text-ink">
                          <span>{example.target}</span>
                          {speakingKey === `ex-${language}-${lesson.id}-${example.target}` ? <VolumeX className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" /> : <Volume2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />}
                        </span>
                        <span className="mt-1 text-xs leading-relaxed text-muted">{example.english}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 border-t border-line pt-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted">Quick check</p>
                  <ol className="mt-2.5 space-y-3">
                    {lesson.drills.map((drill, drillIndex) => {
                      const key = `${lesson.id}-${drillIndex}`;
                      const chosen = drillAnswers[key];
                      const answered = chosen !== undefined;
                      return (
                        <li key={key} className="rounded-xl bg-paper/50 px-3.5 py-3">
                          <p className="text-sm font-semibold text-ink">{drillIndex + 1}. {drill.question}</p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {drill.choices.map((choice, choiceIndex) => {
                              const selected = chosen === choiceIndex;
                              const correct = choiceIndex === drill.answer;
                              return (
                                <button
                                  key={choiceIndex}
                                  type="button"
                                  onClick={() => setDrillAnswers((current) => ({ ...current, [key]: choiceIndex }))}
                                  aria-pressed={selected}
                                  className={cn(
                                    "rounded-xl border px-3 py-1.5 text-sm font-medium transition",
                                    answered && correct ? "border-success/50 bg-success/10 text-ink" : answered && selected && !correct ? "border-danger/45 bg-danger/10 text-ink" : selected ? "border-primary bg-primary/[0.07] text-ink" : "border-line bg-surface text-ink hover:border-primary/35",
                                  )}
                                >
                                  {choice}{answered && correct ? " ✓" : answered && selected && !correct ? " ✗" : ""}
                                </button>
                              );
                            })}
                          </div>
                          {answered && (
                            <p className="mt-2 text-xs leading-relaxed text-muted" role="status">
                              <strong className={cn("font-semibold", chosen === drill.answer ? "text-success" : "text-danger")}>{chosen === drill.answer ? "Correct." : `Not quite — the answer is “${drill.choices[drill.answer]}”.`}</strong>{" "}{drill.explanation}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      {/* ---------------------- Conjugation trainer --------------------- */}
      <Card className="p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Pencil className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <p className="section-label">Verb conjugation trainer · {language}</p>
            <h2 className="mt-1 text-[17px] font-bold text-ink">Build the forms from memory</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
              {conj ? conj.note : `Mandarin verbs do not change form for person or tense. Time words like 昨天 (yesterday) and particles do the work, so this trainer is available for Spanish, French, German, and Japanese. Try the measure-word and particle lessons above instead.`}
            </p>
          </div>
        </div>
        {conj && activeVerb && (
          <div className="mt-4 rounded-2xl border border-line bg-paper/40 p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="w-full sm:max-w-xs">
                <label htmlFor="verb-select" className="label">Choose a verb</label>
                <Select id="verb-select" value={verbIndex} onChange={(event) => changeVerb(Number(event.target.value))}>
                  {conj.verbs.map((verb, index) => <option key={verb.verb} value={index}>{verb.verb} — {verb.meaning}</option>)}
                </Select>
              </div>
              <Pill tone="muted">{pluralize(state.conjugationCompleted ?? 0, "verb mastery")} logged</Pill>
            </div>
            <form className="mt-4" onSubmit={(event) => { event.preventDefault(); checkConjugation(); }} noValidate>
              <ul className="grid gap-2.5 sm:grid-cols-2">
                {activeVerb.forms.map((form, index) => {
                  const key = `${activeVerb.verb}-${index}`;
                  const value = conjAnswers[key] ?? "";
                  const correct = normalizeAnswer(value) === normalizeAnswer(form.form);
                  return (
                    <li key={key}>
                      <label htmlFor={`conj-${key}`} className="label">{form.pronoun}</label>
                      <div className="flex items-center gap-2">
                        <Input
                          id={`conj-${key}`}
                          value={value}
                          onChange={(event) => { setConjAnswers((current) => ({ ...current, [key]: event.target.value })); setConjChecked(false); }}
                          placeholder="Type the form"
                          autoComplete="off"
                          spellCheck={false}
                          invalid={conjChecked && !correct}
                          aria-label={`${activeVerb.verb}: ${form.pronoun}`}
                        />
                        {conjChecked && (correct ? <Check className="h-4 w-4 shrink-0 text-success" aria-label="Correct" /> : <X className="h-4 w-4 shrink-0 text-danger" aria-label="Not correct" />)}
                      </div>
                      {conjChecked && !correct && <p className="mt-1 text-xs text-muted">Answer: <strong className="font-semibold text-ink">{form.form}</strong></p>}
                    </li>
                  );
                })}
              </ul>
              {conjChecked && <div className="mt-3">
                {activeVerb.forms.every((form, index) => normalizeAnswer(conjAnswers[`${activeVerb.verb}-${index}`] ?? "") === normalizeAnswer(form.form))
                  ? <InlineNotice tone="success">All forms correct. Try the next verb, or come back tomorrow and see if it sticks.</InlineNotice>
                  : <InlineNotice tone="info">Check the answers marked with an ✗, then try the verb again. Accents and umlauts are optional in checking here, but write them to build the habit.</InlineNotice>}
              </div>}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button type="submit" icon={<Check className="h-4 w-4" />}>Check answers</Button>
                <Button type="button" variant="secondary" onClick={() => { setConjAnswers({}); setConjChecked(false); }}>Clear</Button>
                <Button type="button" variant="ghost" onClick={() => changeVerb((verbIndex + 1) % conj.verbs.length)} icon={<ArrowRight className="h-4 w-4" />}>Next verb</Button>
              </div>
            </form>
          </div>
        )}
      </Card>

      <ConfirmDialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Remove this word?" confirmLabel="Remove word" onConfirm={confirmDelete}>
        <p>“{deleteTarget?.word}” will be removed from your {language} vocabulary deck. Cards already sent to Flashcards are not deleted.</p>
      </ConfirmDialog>
    </div>
  );
}

/* ========================= LISTENING & CULTURE ======================= */

function ListeningPanel({ language, meta, state, toast, mutate }: PanelProps) {
  const clips = CLIPS[language] ?? [];
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [showText, setShowText] = useState<Record<string, boolean>>({});
  const [targetDraft, setTargetDraft] = useState(state.studyAbroadTarget ?? "");
  const [targetError, setTargetError] = useState("");
  const { speakingKey, say } = useSpeaker(meta, toast);

  const completedClips = clips.filter((clip) => state.listeningDone[`${language}:${clip.id}`]).length;
  const checkedCount = CHECKLIST_ITEMS.filter((item) => state.studyAbroadChecklist[item.id]).length;

  const answerQuestion = (clip: ListeningClip, questionIndex: number, choiceIndex: number) => {
    const key = `${clip.id}-${questionIndex}`;
    const next = { ...answers, [key]: choiceIndex };
    setAnswers(next);
    const doneKey = `${language}:${clip.id}`;
    const allCorrect = clip.questions.every((item, index) => next[`${clip.id}-${index}`] === item.answer);
    if (allCorrect && !state.listeningDone[doneKey]) {
      mutate((current) => ({ ...current, listeningDone: { ...current.listeningDone, [doneKey]: true } }), "Listening clip complete.");
    }
  };

  const retryClip = (clip: ListeningClip) => {
    setAnswers((current) => {
      const next = { ...current };
      clip.questions.forEach((_, index) => delete next[`${clip.id}-${index}`]);
      return next;
    });
  };

  const saveTarget = (event: React.FormEvent) => {
    event.preventDefault();
    if (targetDraft.trim().length > 80) { setTargetError("Keep this under 80 characters, like 'Spain · Fall 2027'."); return; }
    setTargetError("");
    mutate((current) => ({ ...current, studyAbroadTarget: targetDraft.trim() }), targetDraft.trim() ? "Study-abroad goal saved." : "Study-abroad goal cleared.");
  };

  return (
    <div>
      <SectionTitle
        title="Listen, then check what you caught"
        description={`Short original clips in ${language} at three speeds. Each has two comprehension questions with instant explanations.`}
        action={<Pill tone="muted">{completedClips}/{clips.length} clips complete</Pill>}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {clips.map((clip) => {
          const doneKey = `${language}:${clip.id}`;
          const completed = Boolean(state.listeningDone[doneKey]);
          const answeredCount = clip.questions.filter((_, index) => answers[`${clip.id}-${index}`] !== undefined).length;
          return (
            <Card key={clip.id} className="flex flex-col p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Headphones className="h-5 w-5" aria-hidden="true" /></span>
                  <div>
                    <h3 className="text-[15px] font-bold text-ink">{clip.title}</h3>
                    <p className="mt-0.5 text-xs text-muted">Listen first. Show the text only when you want to check.</p>
                  </div>
                </div>
                {completed && <Pill tone="success" className="shrink-0"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Complete</Pill>}
              </div>

              <div className="mt-4 rounded-2xl border border-line bg-paper/50 p-3.5">
                <p className="text-xs font-bold text-ink">Play the clip</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {[{ rate: 0.7, label: "Slow · 0.7×" }, { rate: 1, label: "Normal · 1×" }, { rate: 1.25, label: "Fast · 1.25×" }].map((speed) => {
                    const key = `clip-${clip.id}-${speed.rate}`;
                    return (
                      <button
                        key={speed.rate}
                        type="button"
                        onClick={() => say(key, clip.text, speed.rate)}
                        aria-pressed={speakingKey === key}
                        className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition", speakingKey === key ? "border-primary bg-primary text-primary-ink" : "border-line bg-surface text-ink hover:border-primary/35")}
                      >
                        {speakingKey === key ? <Square className="h-3 w-3" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
                        {speakingKey === key ? "Stop" : speed.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">Audio uses your device’s {language} text-to-speech voice. Voices vary by device; if pronunciation sounds off, trust your course materials and ask a teacher.</p>
              </div>

              <div className="mt-3">
                <button type="button" onClick={() => setShowText((current) => ({ ...current, [clip.id]: !current[clip.id] }))} aria-expanded={Boolean(showText[clip.id])} className="link text-xs">
                  {showText[clip.id] ? "Hide text and translation" : "Show text and translation"}
                </button>
                {showText[clip.id] && (
                  <div className="mt-2 rounded-xl bg-paper/60 px-3.5 py-3">
                    <p className="text-sm font-semibold leading-relaxed text-ink">{clip.text}</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted">{clip.translation}</p>
                  </div>
                )}
              </div>

              <div className="mt-4 flex-1 space-y-4 border-t border-line pt-4">
                {clip.questions.map((question, qIndex) => {
                  const key = `${clip.id}-${qIndex}`;
                  const chosen = answers[key];
                  const answered = chosen !== undefined;
                  return (
                    <div key={key}>
                      <p className="text-sm font-semibold text-ink">{qIndex + 1}. {question.q}</p>
                      <div className="mt-2 grid gap-1.5">
                        {question.choices.map((choice, choiceIndex) => {
                          const selected = chosen === choiceIndex;
                          const correct = choiceIndex === question.answer;
                          return (
                            <button
                              key={choiceIndex}
                              type="button"
                              onClick={() => answerQuestion(clip, qIndex, choiceIndex)}
                              aria-pressed={selected}
                              className={cn(
                                "flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm transition",
                                answered && correct ? "border-success/50 bg-success/10 text-ink" : answered && selected && !correct ? "border-danger/45 bg-danger/10 text-ink" : selected ? "border-primary bg-primary/[0.07] text-ink" : "border-line bg-surface text-ink hover:border-primary/35",
                              )}
                            >
                              <span>{choice}</span>
                              {answered && correct && <Check className="h-4 w-4 shrink-0 text-success" aria-label="Correct" />}
                              {answered && selected && !correct && <X className="h-4 w-4 shrink-0 text-danger" aria-label="Not correct" />}
                            </button>
                          );
                        })}
                      </div>
                      {answered && (
                        <p className="mt-2 text-xs leading-relaxed text-muted" role="status">
                          <strong className={cn("font-semibold", chosen === question.answer ? "text-success" : "text-danger")}>{chosen === question.answer ? "Correct." : "Not quite."}</strong> {question.explain}
                        </p>
                      )}
                    </div>
                  );
                })}
                {answeredCount > 0 && (
                  <button type="button" onClick={() => retryClip(clip)} className="link text-xs">Try this clip again</button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-12">
        <Card className="p-5 sm:p-6 lg:col-span-7">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-coral/15 text-coral"><MessageCircle className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <p className="section-label">Culture notes · {language}</p>
              <h2 className="mt-1 text-[17px] font-bold text-ink">Etiquette and slang, without stereotypes</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">General tips, not rules. Customs vary by region, generation, and family. Follow the lead of the people around you and ask when unsure.</p>
            </div>
          </div>
          <ul className="mt-4 space-y-3">
            {meta.etiquette.map((item) => (
              <li key={item.title} className="rounded-xl border border-line bg-paper/40 px-3.5 py-3">
                <p className="text-sm font-bold text-ink">{item.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{item.text}</p>
              </li>
            ))}
          </ul>
          <div className="mt-5 border-t border-line pt-4">
            <p className="text-xs font-bold uppercase tracking-wider text-muted">Slang to recognize (use with care)</p>
            <ul className="mt-2.5 grid gap-2 sm:grid-cols-3">
              {meta.slang.map((item) => (
                <li key={item.term} className="rounded-xl bg-lemon/50 px-3 py-3 text-[#12151f]">
                  <p className="text-sm font-bold">{item.term}</p>
                  <p className="mt-0.5 text-xs font-semibold text-[#12151f]/75">{item.meaning}</p>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[#12151f]/70">{item.note}</p>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <Card className="p-5 sm:p-6 lg:col-span-5">
          <p className="section-label">Study-abroad prep checklist</p>
          <h2 className="mt-1 text-[17px] font-bold text-ink">Get ready, one step at a time</h2>
          <form onSubmit={saveTarget} className="mt-3" noValidate>
            <label htmlFor="study-abroad-target" className="label">Where and when? <span className="font-normal text-faint">(optional)</span></label>
            <div className="flex gap-2">
              <Input id="study-abroad-target" value={targetDraft} onChange={(event) => { setTargetDraft(event.target.value); setTargetError(""); }} placeholder="e.g. Spain · Fall 2027" maxLength={90} invalid={Boolean(targetError)} />
              <Button type="submit" variant="secondary" className="shrink-0" disabled={targetDraft.trim() === (state.studyAbroadTarget ?? "")}>Save</Button>
            </div>
            {targetError && <p className="error-text" role="alert">{targetError}</p>}
          </form>
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs font-semibold text-muted">
              <span>{checkedCount} of {CHECKLIST_ITEMS.length} done</span>
              <span>{Math.round((checkedCount / CHECKLIST_ITEMS.length) * 100)}%</span>
            </div>
            <ProgressBar value={(checkedCount / CHECKLIST_ITEMS.length) * 100} className="mt-1.5" tone={checkedCount === CHECKLIST_ITEMS.length ? "success" : "primary"} label="Study-abroad checklist progress" />
          </div>
          <ul className="mt-4 space-y-3">
            {CHECKLIST_ITEMS.map((item) => (
              <li key={item.id} className="rounded-xl border border-line bg-paper/40 px-3.5 py-3">
                <Checkbox
                  checked={Boolean(state.studyAbroadChecklist[item.id])}
                  onChange={(event) => mutate((current) => ({ ...current, studyAbroadChecklist: { ...current.studyAbroadChecklist, [item.id]: event.target.checked } }))}
                  label={<span className="text-sm">{item.label}</span>}
                  description={item.detail}
                />
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[11px] leading-relaxed text-muted">Rules for visas, insurance, and credit transfer change often. Always confirm with your study-abroad office and the host country’s official embassy website.</p>
        </Card>
      </div>

      <InlineNotice tone="mock" className="mt-5">
        <strong className="font-semibold">About this module’s limits.</strong> Listening clips use your device’s text-to-speech voice, so audio quality depends on the voices installed. Culture notes are general starting points. With the mock provider, there is no live conversation partner beyond the scripted roleplay scenes described above.
      </InlineNotice>
    </div>
  );
}

/* ============================== MAIN PAGE ============================ */

export default function LanguagePage() {
  useDocumentTitle("Language learning");
  const { toast, provider } = useApp();
  const { data, loading, error, reload } = useApi<{ data: RawLanguageState | null; updatedAt: string | null }>(SAVE_KEY);
  const [state, setState] = useState<LanguageState | null>(null);
  const stateRef = useRef<LanguageState | null>(null);
  const initialized = useRef(false);
  const [tab, setTab] = useState<TabId>("roleplay");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const applyState = useCallback((next: LanguageState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const persist = useCallback(async (next: LanguageState, successMessage?: string) => {
    applyState(next);
    setSaveState("saving");
    try {
      const result = await api<{ queued?: boolean; offline?: boolean }>(SAVE_KEY, { method: "PUT", body: { data: next } });
      setSaveState("saved");
      if (result?.queued) toast("Saved on this device. It will sync when you reconnect.", "info");
      else if (successMessage) toast(successMessage, "success");
    } catch (err) {
      setSaveState("error");
      const message = errorMessage(err);
      if (message) toast(message, "danger");
    }
  }, [applyState, toast]);

  const mutate = useCallback((updater: (current: LanguageState) => LanguageState, successMessage?: string) => {
    const current = stateRef.current;
    if (!current) return;
    void persist(updater(current), successMessage);
  }, [persist]);

  useEffect(() => {
    if (initialized.current || !data) return;
    initialized.current = true;
    applyState(normalizeState(data.data));
    setSaveState("saved");
  }, [data, applyState]);

  const language = state?.language ?? "Spanish";
  const meta = LANGUAGES[language] ?? LANGUAGES.Spanish;
  const placement = state?.placements[language];

  const changeLanguage = (next: string) => {
    if (!stateRef.current || next === language || !LANGUAGES[next]) return;
    stopSpeaking();
    mutate((current) => {
      const baseLevel = current.levels[next] ?? current.placements[next]?.level ?? "beginner";
      return { ...current, language: next, level: baseLevel, levels: { ...current.levels, [next]: baseLevel } };
    });
  };

  const changeLevel = (next: Level) => {
    mutate((current) => ({ ...current, level: next, levels: { ...current.levels, [current.language]: next } }));
  };

  const goToPlacement = () => {
    setTab("vocab");
    window.setTimeout(() => document.getElementById("placement-test")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };

  const header = (
    <PageHeader
      eyebrow="Language learning"
      title="Practice out loud."
      description="Roleplay everyday scenes, work on pronunciation, keep the words you want, and pick up culture notes. Practice in short bursts; mistakes are data, not failure."
      actions={
        state ? (
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted" role="status" aria-live="polite">
            {saveState === "saving" ? <><span className="h-2 w-2 animate-pulse rounded-full bg-warning" /> Saving…</> : saveState === "error" ? <><span className="h-2 w-2 rounded-full bg-danger" /> Not saved — we’ll retry on your next change</> : <><Check className="h-3.5 w-3.5 text-success" /> Saved to your account</>}
          </span>
        ) : undefined
      }
    />
  );

  if (loading && !state) {
    return <div>{header}<LoadingState rows={4} label="Loading your language practice" /></div>;
  }
  if (error && !state) {
    return <div>{header}<ErrorState message={error} onRetry={reload} /></div>;
  }
  if (!state) return <div>{header}</div>;

  const langVocabCount = state.vocab.filter((item) => item.language === language).length;
  const clips = CLIPS[language] ?? [];
  const completedClips = clips.filter((clip) => state.listeningDone[`${language}:${clip.id}`]).length;
  const tabItems: { id: TabId; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: "roleplay", label: "Roleplay", icon: <MessageCircle className="h-3.5 w-3.5" />, count: state.roleplaysCompleted || undefined },
    { id: "pronunciation", label: "Pronunciation", icon: <Volume2 className="h-3.5 w-3.5" /> },
    { id: "vocab", label: "Vocabulary & grammar", icon: <BookOpen className="h-3.5 w-3.5" />, count: langVocabCount || undefined },
    { id: "listening", label: "Listening & culture", icon: <Headphones className="h-3.5 w-3.5" />, count: completedClips || undefined },
  ];

  return (
    <div className="animate-fade-up">
      {header}

      <Card className="mb-5 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
          <div>
            <label htmlFor="language-select" className="label">Language</label>
            <Select id="language-select" value={language} onChange={(event) => changeLanguage(event.target.value)}>
              {LANGUAGE_NAMES.map((name) => <option key={name} value={name}>{name}</option>)}
            </Select>
          </div>
          <div>
            <label htmlFor="level-select" className="label">Practice level</label>
            <Select id="level-select" value={state.level} onChange={(event) => changeLevel(event.target.value as Level)}>
              {LEVELS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <Pill tone={placement?.done ? "success" : "lemon"}>{placement?.done ? `Placement: ${placement.score}/${(PLACEMENT[language] ?? []).length} · ${placement.level}` : "Placement not taken"}</Pill>
            <button type="button" onClick={goToPlacement} className="btn-secondary btn-sm">{placement?.done ? "Retake placement" : "Take placement test"}</button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span><strong className="font-semibold text-ink">{LEVELS.find((item) => item.id === state.level)?.label}:</strong> {LEVELS.find((item) => item.id === state.level)?.hint}.</span>
          <span className="inline-flex items-center gap-1.5"><Languages className="h-3.5 w-3.5" aria-hidden="true" /> Learning {language} · switching language resets the open roleplay and pronunciation target.</span>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          <strong className="font-semibold text-ink">Provider note ({provider.mock ? "mock" : `${providerDisplayName(provider.name)} · ${provider.model}`}):</strong>{" "}
          {provider.mock ? meta.quality : `Live AI responses. Quality varies by language and model; the mock-only limits below do not apply. Check important phrases with a teacher or native speaker.`}
        </p>
      </Card>

      <div className="mb-5 overflow-x-auto pb-1">
        <Tabs items={tabItems} value={tab} onChange={setTab} ariaLabel="Language sections" />
      </div>

      {tab === "roleplay" && <RoleplayPanel key={`rp-${language}`} language={language} level={state.level} meta={meta} state={state} toast={toast} mutate={mutate} providerMock={provider.mock} />}
      {tab === "pronunciation" && <PronunciationPanel key={`pron-${language}`} language={language} meta={meta} state={state} toast={toast} mutate={mutate} providerMock={provider.mock} />}
      {tab === "vocab" && <VocabPanel key={`vocab-${language}`} language={language} level={state.level} meta={meta} state={state} toast={toast} mutate={mutate} />}
      {tab === "listening" && <ListeningPanel key={`listen-${language}`} language={language} meta={meta} state={state} toast={toast} mutate={mutate} />}
    </div>
  );
}
