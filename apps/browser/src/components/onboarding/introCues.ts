import type { IntroMusicCues } from "../../state/onboarding/onboarding";

// A no-break space: each character is drawn in its own box, and a plain space alone in a box collapses to nothing on the web intro.
export const WORDMARK = "Ard\u00a02";
export const LETTER = 0.52;
export const TAGLINE = 0.6;
export const EXIT = 0.65;

export const INTRO_CUES: IntroMusicCues = (() => {
  const icon = 0.25;
  const letters = 1.15;
  const letterStep = 0.055;
  const letterCount = WORDMARK.length;
  const tagline = letters + (letterCount - 1) * letterStep + LETTER + 0.15;
  const exit = tagline + TAGLINE + 1.1;
  return { icon, letters, letterStep, letterCount, tagline, exit, end: exit + EXIT };
})();
