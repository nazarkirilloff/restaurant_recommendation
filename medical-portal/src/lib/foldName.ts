const LOOKALIKE: Record<string, string> = { а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "i", ґ: "г" };

/** Case, punctuation and Cyrillic/Latin lookalikes ("Т4" vs "T4") removed. */
export function foldName(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’ʼ`]/g, "")
    .replace(/%/g, " percent ")
    .replace(/#/g, " count ")
    .replace(/[авекмнорстухіґ]/g, (c) => LOOKALIKE[c])
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export const FASTING = /fasting|натщ/i;
