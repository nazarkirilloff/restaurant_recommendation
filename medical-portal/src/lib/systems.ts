// The body systems markers are grouped by. The file's own category decides;
// the marker's name is the fallback for files that have none.
import type { Marker } from "../types";

export const SYSTEMS = ["heart", "sugar", "thyroid", "hormones", "liver", "kidney", "iron", "vit", "cells", "flare", "anti", "group"] as const;
export type SystemKey = (typeof SYSTEMS)[number] | "other";

const WORDS: [Exclude<SystemKey, "other">, RegExp][] = [
  ["group", /blood (?:group|type)|\brh\b|група крові|резус/],
  ["thyroid", /thyr|щитопод|тирео|тирокс|тирон|\btsh\b|\bттг\b|\bft[34]\b|\btpo\b|тпо/],
  ["heart", /lipid|cardi|\bcv\b|ліпід|серц|судин|cholest|холест|triglyc|тригліц|\bapo|\blp a\b|homocyst|гомоцист/],
  ["sugar", /gluc|insulin|diabet|metabol|глюк|інсул|цукр|цукор|вуглев|обмін|\bhba1c\b|\bhoma\b|глікован|uric|сечова кислота/],
  ["anti", /antibod|антитіл|infect|інфек|\big[gm]\b|серолог/],
  ["flare", /inflam|immun|запал|імун|\bcrp\b|реактивн|\bige\b/],
  ["iron", /\biron\b|заліз|ferrit|ферит|transferr|трансфер|\btibc\b/],
  ["vit", /vitamin|mineral|electrolyt|вітамін|мінерал|електроліт|folate|фолі|magnes|магній|zinc|цинк|calcium|кальц|sodium|натрій|potassium|калій|селен/],
  ["liver", /liver|hepat|pancrea|печін|підшлун|bilirub|білірубін|\balt\b|\bast\b|\bggt\b|\balp\b|\bалт\b|\bаст\b|\bггтп?\b|amylase|амілаз|albumin|альбумін/],
  ["kidney", /kidney|renal|нирк|нирок|creatin|креатин|\burea\b|сечовин|\bgfr\b|\bшкф\b/],
  ["hormones", /hormon|гормон|testost|тестост|estrad|естрад|cortis|кортиз|prolact|пролакт|\bshbg\b|\bdheas?\b|\bpsa\b|\bпса\b|progest|прогест|\bfsh\b|\blh\b/],
  ["cells", /\bcbc\b|blood count|hemat|haemat|гематол|загальний аналіз крові|клітин|leu[ck]ocyt|лейкоц|erythro|еритр|platelet|тромбоц|ha?emoglobin|гемоглоб|neutro|нейтро|lympho|лімфо|monocyt|моноц|eosin|еозин|basophil|базоф|\besr\b|\bшое\b|\bwbc\b|\brbc\b/],
];

const clean = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
// \b only knows Latin letters, so word edges are spelled out for Cyrillic too.
const EDGE = String.raw`(?:(?<![\p{L}\p{N}])(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}])(?![\p{L}\p{N}]))`;
const RULES = WORDS.map(([k, re]) => [k, new RegExp(re.source.replaceAll(String.raw`\b`, () => EDGE), "u")] as const);
const find = (text: string) => RULES.find(([, re]) => re.test(clean(text)))?.[0];

/** Sheets with tests of something other than blood keep the file's own groups. */
const NOT_BLOOD = /(?<!\p{L})(?:зас|csf|swab|мазок|мазк\p{L}*)(?!\p{L})|копрограм|ліквор|спинномозк|cerebrospin|плевр|pleural|синов|synov|слин|saliva|мокрот|sputum|рідин|(?<!\p{L})fluid|urin|сеч|stool|fecal|faecal|feces|кал(?!ьц|ій)|сперм|semen/u;
export const isBloodSheet = (name: string) => !NOT_BLOOD.test(name.toLowerCase());

export function systemOf(marker: Marker, sheet: string): SystemKey {
  if (!isBloodSheet(sheet) || NOT_BLOOD.test(` ${marker.nameEn} `.toLowerCase().replace("uric", ""))) return "other";
  return find(marker.category) ?? find(`${marker.nameEn} ${marker.nameUa}`) ?? "other";
}
