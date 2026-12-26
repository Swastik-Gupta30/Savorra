// Genie's replies as speech, with the voices the browser already has: no quota, and no server.

export const canSpeak = (): boolean => typeof speechSynthesis !== 'undefined';

/** A reply the way someone would read it out, one sentence at a time: Chrome stops long ones. */
export function sentencesOf(reply: string): string[] {
  return reply
    .replaceAll('**', '')
    .replace(
      /₹\s?([\d,]+(?:\.\d+)?)/g,
      (_, amount: string) => `${amount.replaceAll(',', '')} rupees`,
    )
    .replace(/(\d)\/5\b/g, '$1 out of 5')
    .replace(/(\d) × /g, '$1 ')
    .replace(/^(\d+)\. /gm, '$1: ')
    .replace(/\p{Extended_Pictographic}|\uFE0F/gu, '')
    .split(/\n+|(?<=[.!?।])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => /[\p{L}\d]/u.test(sentence));
}

/** A voice on this device, if there is one: the others send the words to the browser's maker. */
function voiceFor(lang: string): SpeechSynthesisVoice | null {
  const speaks = (start: string) => (voice: SpeechSynthesisVoice) =>
    voice.localService && voice.lang.replace('_', '-').startsWith(start);
  const voices = speechSynthesis.getVoices();
  return voices.find(speaks(lang)) ?? voices.find(speaks(lang.slice(0, 2))) ?? null;
}

export function hush(): void {
  if (canSpeak()) speechSynthesis.cancel();
}

/** Reads a reply out, instead of anything still being said. */
export function speak(reply: string): void {
  hush();
  for (const sentence of sentencesOf(reply)) {
    const words = new SpeechSynthesisUtterance(sentence);
    words.lang = /\p{Script=Devanagari}/u.test(sentence) ? 'hi-IN' : 'en-IN';
    words.voice = voiceFor(words.lang);
    speechSynthesis.speak(words);
  }
}
