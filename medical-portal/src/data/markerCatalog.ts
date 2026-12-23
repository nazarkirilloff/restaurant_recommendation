/**
 * Names under which laboratories report common markers. Used to recognise rows
 * of a lab PDF. Matching is exact after normalisation (see lib/matchMarker.ts),
 * so an alias belongs here only if it can't mean a different test.
 * `en` equals the name used by the explanations and unit tables.
 */
export interface CatalogEntry {
  en: string;
  uk: string;
  category: string;
  aliases: string[];
  /** Reported both as a share and as a count; the unit decides which one it is. */
  form?: "percent" | "count";
}

const e = (category: string, en: string, uk: string, aliases = "", form?: CatalogEntry["form"]): CatalogEntry => ({
  en,
  uk,
  category,
  aliases: aliases.split("|").filter(Boolean),
  form,
});

const cells = (en: string, uk: string, aliases: string) => [
  e("CBC", `${en} %`, `${uk} (%)`, `${en}|${uk}|${aliases}`, "percent"),
  e("CBC", `${en} #`, `${uk} (абс.)`, `${en}|${uk}|${aliases}`, "count"),
];

export const MARKER_CATALOG: CatalogEntry[] = [
  e("Lipids & CV", "Total Cholesterol", "Холестерин загальний", "Cholesterol total|Cholesterol|Загальний холестерин|Холестерин|Холестерол|Холестерол загальний|Загальний холестерол"),
  e("Lipids & CV", "LDL Cholesterol", "Холестерин ЛПНЩ", "LDL|LDL-C|LDL-cholesterol|ЛПНЩ|ЛПНГ|Холестерол ЛПНЩ|Холестерин ліпопротеїнів низької щільності|Холестерол ліпопротеїнів низької щільності|Ліпопротеїни низької щільності"),
  e("Lipids & CV", "HDL Cholesterol", "Холестерин ЛПВЩ", "HDL|HDL-C|HDL-cholesterol|ЛПВЩ|ЛПВГ|Холестерол ЛПВЩ|Холестерин ліпопротеїнів високої щільності|Холестерол ліпопротеїнів високої щільності|Ліпопротеїни високої щільності"),
  e("Lipids & CV", "Non-HDL Cholesterol", "Холестерин не-ЛПВЩ", "Non-HDL|Non HDL cholesterol|не-ЛПВЩ|Не-ЛПВЩ холестерин|Холестерол не-ЛПВЩ"),
  e("Lipids & CV", "Triglycerides", "Тригліцериди", "TG|ТГ|Triglyceride|Тригліцериди сироватки"),
  e("Lipids & CV", "ApoB", "Аполіпопротеїн B", "Apolipoprotein B|Apo B|Аполіпопротеїн В|Апо В"),
  e("Lipids & CV", "Lp(a)", "Ліпопротеїн (а)", "Lipoprotein (a)|Lipoprotein a|Ліпопротеїн а"),
  e("Lipids & CV", "Homocysteine", "Гомоцистеїн"),
  e("Glucose-Insulin", "Glucose (Fasting)", "Глюкоза (натщесерце)", "Glucose|Fasting glucose|Глюкоза|Глюкоза крові|Глюкоза сироватки|Глюкоза натще|Глюкоза в сироватці крові"),
  e("Glucose-Insulin", "HbA1c", "Глікований гемоглобін", "Hemoglobin A1c|Glycated hemoglobin|Гемоглобін глікований|Глікозильований гемоглобін"),
  e("Glucose-Insulin", "Insulin (Fasting)", "Інсулін (натщесерце)", "Insulin|Fasting insulin|Інсулін|Інсулін натще"),
  e("Glucose-Insulin", "HOMA-IR", "Індекс HOMA", "HOMA|HOMA index|Індекс HOMA-IR|Індекс НОМА|Індекс інсулінорезистентності"),
  e("Glucose-Insulin", "Uric Acid", "Сечова кислота", "Urate|Сечова кислота крові"),
  e("Thyroid", "TSH", "Тиреотропний гормон (ТТГ)", "ТТГ|Thyroid stimulating hormone|Тиреотропний гормон"),
  e("Thyroid", "Free T4 (FT4)", "Вільний тироксин (FT4)", "Free T4|FT4|T4 free|T4 вільний|Вільний T4|Тироксин вільний|Вільний тироксин"),
  e("Thyroid", "Free T3 (FT3)", "Вільний трийодтиронін (FT3)", "Free T3|FT3|T3 free|T3 вільний|Вільний T3|Трийодтиронін вільний|Вільний трийодтиронін"),
  e("Thyroid", "Anti-TPO", "Антитіла до ТПО", "TPO antibodies|Anti TPO|АТПО|АТ-ТПО|АТ до ТПО|Антитіла до тиреопероксидази|Антитіла до тиреоїдної пероксидази"),
  e("Hormones", "Testosterone Total", "Тестостерон загальний", "Testosterone|Total testosterone|Тестостерон"),
  e("Hormones", "Free Testosterone", "Тестостерон вільний", "Testosterone free|Вільний тестостерон"),
  e("Hormones", "SHBG", "ГЗСГ (SHBG)", "ГЗСГ|ГСПГ|Глобулін, що зв'язує статеві гормони|Sex hormone binding globulin"),
  e("Hormones", "Estradiol", "Естрадіол", "E2|Estradiol (E2)"),
  e("Hormones", "DHEAS", "ДГЕА-сульфат", "DHEA-S|DHEA-SO4|DHEA sulfate|ДГЕА-С|ДГЕАС|Дегідроепіандростерон-сульфат"),
  e("Hormones", "Cortisol (Morning)", "Кортизол (ранковий)", "Cortisol|Кортизол|Кортизол ранок"),
  e("Hormones", "Prolactin", "Пролактин", "PRL|ПРЛ"),
  e("Hormones", "PSA Total", "ПСА загальний", "PSA|Total PSA|ПСА|Простатспецифічний антиген загальний"),
  e("Liver & Pancreas", "Total Bilirubin", "Білірубін загальний", "Bilirubin total|Загальний білірубін"),
  e("Liver & Pancreas", "ALT", "АЛТ (Аланінамінотрансфераза)", "ALAT|GPT|SGPT|АлАТ|Аланінамінотрансфераза|Alanine aminotransferase"),
  e("Liver & Pancreas", "AST", "АСТ (Аспартатамінотрансфераза)", "ASAT|GOT|SGOT|АсАТ|Аспартатамінотрансфераза|Aspartate aminotransferase"),
  e("Liver & Pancreas", "ALP (Alkaline Phosphatase)", "Лужна фосфатаза", "ALP|Alkaline phosphatase|ЛФ|Фосфатаза лужна"),
  e("Liver & Pancreas", "GGT", "ГГТП (Гамма-глутамілтрансфераза)", "Gamma GT|GGTP|ГГТ|ГГТП|Гамма-ГТ|Гамма-глутамілтрансфераза|Гамма-глутамілтранспептидаза|Гамма-глутамілтрансфераза (ГГТ)"),
  e("Liver & Pancreas", "Total Protein", "Загальний білок", "Protein total|Білок загальний"),
  e("Liver & Pancreas", "Albumin", "Альбумін"),
  e("Kidney", "Creatinine", "Креатинін", "Креатинін крові|Креатинін сироватки"),
  e("Kidney", "Urea", "Сечовина", "Сечовина крові"),
  e("Kidney", "GFR (CKD-EPI)", "ШКФ за CKD-EPI", "eGFR|GFR|ШКФ|рШКФ|Швидкість клубочкової фільтрації"),
  e("Iron", "Iron (Serum)", "Залізо (сироватка)", "Iron|Serum iron|Залізо|Залізо сироваткове|Залізо сироватки"),
  e("Iron", "Ferritin", "Феритин", "Феритин сироватки"),
  e("Iron", "Transferrin", "Трансферин"),
  e("Iron", "TIBC", "ЗЗЗС", "Total iron binding capacity|ЗЗЗ|Загальна залізозв'язуюча здатність|Загальна залізозв'язувальна здатність сироватки"),
  e("Vitamins", "Vitamin D 25-OH", "25-гідроксивітамін D", "Vitamin D|25-OH vitamin D|25(OH)D|Вітамін D|Вітамін Д|25-ОН вітамін D|Вітамін D загальний|25-гідроксивітамін Д|Vitamin D total"),
  e("Vitamins", "Vitamin B12", "Вітамін B12", "B12|Cobalamin|Ціанокобаламін"),
  e("Vitamins", "Folate (Folic Acid)", "Фолієва кислота", "Folate|Folic acid|Вітамін B9|Фолати"),
  e("Vitamins", "Magnesium (Serum)", "Магній (сироватка)", "Magnesium|Mg|Магній|Магній сироватки"),
  e("Vitamins", "Zinc (Serum)", "Цинк (сироватка)", "Zinc|Zn|Цинк"),
  e("CBC", "WBC", "Лейкоцити", "Leukocytes|White blood cells|Лейкоцити (WBC)"),
  e("CBC", "RBC", "Еритроцити", "Erythrocytes|Red blood cells"),
  e("CBC", "Hemoglobin", "Гемоглобін", "HGB|HB|Haemoglobin"),
  e("CBC", "Hematocrit", "Гематокрит", "HCT|Haematocrit"),
  e("CBC", "Platelets", "Тромбоцити", "PLT|Platelet count"),
  e("CBC", "MCV", "Середній об'єм еритроцитів", "Середній об'єм еритроцита|Mean corpuscular volume"),
  e("CBC", "MCH", "Середній вміст гемоглобіну в еритроциті", "Mean corpuscular hemoglobin"),
  e("CBC", "MCHC", "Середня концентрація гемоглобіну в еритроциті", "Середня концентрація гемоглобіну в еритроцитах|Середня концентрація гемоглобіну"),
  e("CBC", "RDW-CV", "Ширина розподілу еритроцитів (CV)", "RDW CV"),
  e("CBC", "MPV", "Середній об'єм тромбоцитів", "Середній об'єм тромбоцита|Mean platelet volume"),
  ...cells("Neutrophils", "Нейтрофіли", "NEU|NEUT"),
  ...cells("Lymphocytes", "Лімфоцити", "LYM|LYMPH"),
  ...cells("Monocytes", "Моноцити", "MON|MONO"),
  ...cells("Eosinophils", "Еозинофіли", "EOS|EO"),
  ...cells("Basophils", "Базофіли", "BAS|BASO"),
  e("CBC", "ESR", "ШОЕ", "Швидкість осідання еритроцитів"),
  e("Inflammation & Immunology", "hs-CRP", "С-реактивний білок високочутливий", "hsCRP|High sensitivity CRP|вч-СРБ|Високочутливий С-реактивний білок|СРБ високочутливий"),
  e("Inflammation & Immunology", "CRP", "С-реактивний білок", "C-reactive protein|СРБ"),
  e("Inflammation & Immunology", "IgE (total)", "Імуноглобулін E загальний", "Total IgE|IgE|IgE загальний|Імуноглобулін Е"),
];
