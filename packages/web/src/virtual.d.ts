// Made by scoreTitlesPlugin in vite.config.ts: file name → the score's `title:`.
declare module 'virtual:score-titles' {
  const titles: Record<string, string>;
  export default titles;
}

// The AI features' build-time settings (ai.ts); unset, they are hidden.
interface ImportMetaEnv {
  readonly VITE_AI_URL?: string;
  readonly VITE_RECAPTCHA_KEY?: string;
}
