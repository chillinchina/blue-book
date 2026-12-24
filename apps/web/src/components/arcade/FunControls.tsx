import React, { useEffect, useState } from "react";
import { Check, Gamepad2, Palette, Timer, Volume2, VolumeX } from "lucide-react";
import {
  ARCADE_AVATARS, ARCADE_STAGES, DEFAULT_ARCADE_SETTINGS, TIMER_OPTIONS, avatarById, paceConfig, stageById,
  type ArcadeDirection, type ArcadePace, type ArcadeSettings, type ArcadeTimer,
} from "../../lib/arcade";
import { useApp } from "../../context/AppContext";
import { errorMessage } from "../../lib/api";
import { Input, Switch } from "../ui";
import { playGameTone } from "./effects";
import { cn } from "../../lib/utils";

const PACE_OPTIONS: { id: ArcadePace; label: string; hint: string }[] = [
  { id: "chill", label: "Chill", hint: "4 hearts · 25s · cozy pace" },
  { id: "normal", label: "Normal", hint: "3 hearts · 15s · 1.25× score" },
  { id: "turbo", label: "Turbo", hint: "2 hearts · 9s · 1.75× score" },
];

const DIRECTION_OPTIONS: { id: ArcadeDirection; label: string; hint: string }[] = [
  { id: "forward", label: "Front → back", hint: "Ask the front, answer with the back." },
  { id: "reverse", label: "Back → front", hint: "Flip the cards. Good for term-to-definition decks." },
  { id: "mixed", label: "Mix both", hint: "Each round mixes both directions." },
];

/** Shared customization controls used in Settings and the Arcade quick-customize panel. */
export function FunControls() {
  const { settings, profile, gamification, patchSettings, toast } = useApp();
  const fun: ArcadeSettings = { ...DEFAULT_ARCADE_SETTINGS, ...(settings.fun ?? {}) };
  const activeAvatar = avatarById(fun.avatar);
  const activeStage = stageById(fun.stage);
  const pace = paceConfig(fun.pace, fun.timer);
  const [nameDraft, setNameDraft] = useState(fun.playerName);

  useEffect(() => {
    setNameDraft(fun.playerName);
  }, [fun.playerName]);

  const update = async (patch: Partial<ArcadeSettings>) => {
    try {
      await patchSettings({ fun: patch });
    } catch (error) {
      const message = errorMessage(error);
      if (message) toast(message, "danger");
    }
  };

  const saveName = () => {
    const clean = nameDraft.trim().slice(0, 24);
    if (clean !== fun.playerName) void update({ playerName: clean });
  };

  const displayName = (fun.playerName || profile.displayName || "Player").trim();
  const directionLabel = DIRECTION_OPTIONS.find((item) => item.id === fun.direction)?.label ?? "Front → back";

  return (
    <div className="space-y-5">
      {/* Player identity */}
      <section aria-labelledby="fun-player-heading">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Gamepad2 className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <h3 id="fun-player-heading" className="text-sm font-bold text-ink">Your player card</h3>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Pick a buddy and a name. They show up in the Arcade, Home page, and your profile badge.</p>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-line bg-paper/50 p-4 sm:flex-row sm:items-center">
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface text-4xl shadow-soft" role="img" aria-label={`${activeAvatar.label} avatar`}>
            {activeAvatar.emoji}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-bold text-ink">{displayName}</p>
            <p className="text-xs text-muted">{activeAvatar.label} · Level {gamification.level.level} · {gamification.level.title}</p>
            <p className="mt-1 text-[11px] text-muted">{pace.label} pace · {pace.seconds}s per question · {directionLabel}</p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm shrink-0 self-start sm:self-center"
            onClick={() => playGameTone("win", true)}
          >
            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" /> Test sound
          </button>
        </div>

        <div className="mt-4" role="group" aria-label="Choose your avatar">
          <p className="label">Avatar</p>
          <div className="grid grid-cols-5 gap-2">
            {ARCADE_AVATARS.map((avatar) => {
              const active = fun.avatar === avatar.id;
              return (
                <button
                  key={avatar.id}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${avatar.label} avatar`}
                  title={avatar.label}
                  onClick={() => {
                    void update({ avatar: avatar.id });
                    playGameTone("click", fun.sound);
                  }}
                  className={cn(
                    "flex h-12 items-center justify-center rounded-xl border-2 text-2xl transition hover:-translate-y-0.5",
                    active ? "border-primary bg-primary/10 ring-2 ring-primary/20" : "border-line bg-raised hover:border-primary/40",
                  )}
                >
                  <span aria-hidden="true">{avatar.emoji}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4">
          <label htmlFor="fun-player-name" className="label">Player name <span className="font-normal text-muted">(optional)</span></label>
          <Input
            id="fun-player-name"
            value={nameDraft}
            onChange={(event) => setNameDraft(event.target.value.slice(0, 24))}
            onBlur={saveName}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                saveName();
                (event.target as HTMLInputElement).blur();
              }
            }}
            placeholder={profile.displayName || "Player"}
            maxLength={24}
            autoComplete="off"
          />
          <p className="hint">Up to 24 characters. Leave blank to use your profile name. Saved when you leave the field.</p>
        </div>
      </section>

      {/* Stage */}
      <section aria-labelledby="fun-stage-heading" className="border-t border-line pt-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lemon text-[#12151f]"><Palette className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <h3 id="fun-stage-heading" className="text-sm font-bold text-ink">Arcade stage</h3>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Changes the backdrop for games and the Arcade hub. Your light or dark theme from Appearance stays the same.</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5" role="group" aria-label="Choose an Arcade stage">
          {ARCADE_STAGES.map((stage) => {
            const active = fun.stage === stage.id;
            return (
              <button
                key={stage.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  void update({ stage: stage.id });
                  playGameTone("click", fun.sound);
                }}
                className={cn(
                  "group overflow-hidden rounded-2xl border-2 p-1.5 text-left transition hover:-translate-y-0.5",
                  active ? "border-primary bg-primary/[0.05] ring-2 ring-primary/20" : "border-line bg-paper/40 hover:border-primary/40",
                )}
              >
                <span className="relative flex h-16 items-center justify-center rounded-xl text-2xl" style={{ backgroundImage: stage.bg }}>
                  <span aria-hidden="true">{stage.emoji}</span>
                  {active && (
                    <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[#12151f]" aria-hidden="true">
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </span>
                <span className="mt-1.5 block px-1 pb-0.5 text-xs font-bold text-ink">{stage.name}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-muted"><strong className="font-semibold text-ink">{activeStage.name}:</strong> {activeStage.tagline}</p>
      </section>

      {/* Pace and rules */}
      <section aria-labelledby="fun-rules-heading" className="border-t border-line pt-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky/50 text-ink"><Timer className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <h3 id="fun-rules-heading" className="text-sm font-bold text-ink">Game rules</h3>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">Set the challenge level and the timer. Timed quiz games use the timer, board games use hearts, and word games use wrong guesses. Each game keeps its own round length.</p>
          </div>
        </div>

        <div className="mt-4" role="group" aria-label="Game pace">
          <p className="label">Pace</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {PACE_OPTIONS.map((option) => {
              const active = fun.pace === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    void update({ pace: option.id });
                    playGameTone("click", fun.sound);
                  }}
                  className={cn(
                    "rounded-2xl border-2 px-3.5 py-3 text-left transition",
                    active ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35",
                  )}
                >
                  <span className="block text-sm font-bold text-ink">{option.label}</span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">{option.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4" role="group" aria-label="Question timer">
          <p className="label">Question timer</p>
          <div className="flex flex-wrap gap-2">
            {TIMER_OPTIONS.map((option) => {
              const active = fun.timer === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    void update({ timer: option.value as ArcadeTimer });
                    playGameTone("click", fun.sound);
                  }}
                  className={cn(
                    "rounded-full border-2 px-3.5 py-2 text-xs font-semibold transition",
                    active ? "border-primary bg-primary text-primary-ink" : "border-line bg-paper/40 text-ink hover:border-primary/35",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <p className="hint">
            Pace default is {paceConfig(fun.pace, 0).seconds}s. Choose a number to override it for every game, or keep the pace default.
          </p>
        </div>

        <div className="mt-4" role="group" aria-label="Question direction">
          <p className="label">Question direction</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {DIRECTION_OPTIONS.map((option) => {
              const active = fun.direction === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    void update({ direction: option.id });
                    playGameTone("click", fun.sound);
                  }}
                  className={cn(
                    "rounded-2xl border-2 px-3.5 py-3 text-left transition",
                    active ? "border-primary bg-primary/[0.06]" : "border-line bg-paper/40 hover:border-primary/35",
                  )}
                >
                  <span className="block text-sm font-bold text-ink">{option.label}</span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">{option.hint}</span>
                </button>
              );
            })}
          </div>
          <p className="hint">Word games always use the short side of each card. Typing follows your direction when both sides are short, and prefers the short side otherwise.</p>
        </div>

        <div className="mt-5 space-y-5">
          <Switch
            checked={fun.sound}
            onChange={(next) => {
              void update({ sound: next });
              if (next) playGameTone("correct", true);
            }}
            label={<span className="inline-flex items-center gap-1.5">{fun.sound ? <Volume2 className="h-4 w-4 text-primary" aria-hidden="true" /> : <VolumeX className="h-4 w-4 text-muted" aria-hidden="true" />} Sound effects</span>}
            ariaLabel="Sound effects"
            description="Short tones for correct answers, misses, and wins. Made by this device; nothing to download."
          />
          <Switch
            checked={fun.confetti}
            onChange={(next) => void update({ confetti: next })}
            label="Confetti and celebrations"
            description="A small confetti burst when you win or beat a best score. Always off when Reduce motion is on."
          />
        </div>
      </section>
    </div>
  );
}

