import type { Request } from "express";

export interface AuthUser {
  id: string;
  email: string | null;
  isGuest: boolean;
  token?: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

export interface UserProfile {
  displayName: string;
  major: string;
  year: string;
  school: string;
  goals: string[];
  interests: string[];
  classes: { id: string; name: string; code?: string; color?: string }[];
  trustedContact?: { name: string; phone: string };
  priorGpa?: number;
  priorCredits?: number;
  timezone?: string;
}

export interface UserSettings {
  theme: "light" | "dark" | "system";
  accent: string; // hex
  fontScale: number; // 0.9 .. 1.3
  dyslexicFont: boolean;
  colorBlindPalette: boolean;
  reduceMotion: boolean;
  ai: {
    context: {
      notes: boolean;
      calendar: boolean;
      classes: boolean;
      goals: boolean;
      memories: boolean;
    };
    memoryEnabled: boolean;
    integrityMode: boolean;
    showProvider: boolean;
  };
  notifications: {
    quietHours: { enabled: boolean; start: string; end: string };
    modules: Record<string, boolean>;
    browserEnabled: boolean;
  };
  privacy: {
    shareAnonymousUsage: boolean;
  };
  fun: {
    playerName: string;
    avatar: "fox" | "panda" | "frog" | "owl" | "octopus" | "unicorn" | "bee" | "penguin" | "cat" | "robot";
    stage: "galaxy" | "ocean" | "candy" | "forest" | "classic";
    sound: boolean;
    confetti: boolean;
    pace: "chill" | "normal" | "turbo";
    timer: 0 | 10 | 15 | 20 | 30;
    direction: "forward" | "reverse" | "mixed";
  };
}

export const DEFAULT_SETTINGS: UserSettings = {
  theme: "light",
  accent: "#1f4bff",
  fontScale: 1,
  dyslexicFont: false,
  colorBlindPalette: false,
  reduceMotion: false,
  ai: {
    context: { notes: true, calendar: true, classes: true, goals: true, memories: true },
    memoryEnabled: true,
    integrityMode: true,
    showProvider: true,
  },
  notifications: {
    quietHours: { enabled: true, start: "23:00", end: "07:30" },
    modules: {
      study: true,
      calendar: true,
      food: false,
      wellbeing: true,
      career: true,
      campus: true,
    },
    browserEnabled: false,
  },
  privacy: { shareAnonymousUsage: false },
  fun: {
    playerName: "",
    avatar: "fox",
    stage: "galaxy",
    sound: true,
    confetti: true,
    pace: "normal",
    timer: 0,
    direction: "forward",
  },
};

export const DEFAULT_PROFILE: UserProfile = {
  displayName: "",
  major: "",
  year: "",
  school: "",
  goals: [],
  interests: [],
  classes: [],
};
