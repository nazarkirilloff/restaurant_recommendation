// The norm bar «Плавний перехід»: colour grows with the distance from the
// range. The range is always the middle third, so rows can be compared.
import type { Measurement, ReferenceRange } from "../types";
import { useI18n } from "../i18n/I18n";
import { BAR, highOf, isNumeric, lowOf, place, type Verdict } from "../lib/rows";
import { showNumber, showRange, showValue, showVerdict } from "../lib/show";

interface Props {
  value: Measurement;
  range: ReferenceRange;
  verdict: Verdict;
  target?: boolean;
  /** An earlier result, drawn as a small ring. */
  first?: Measurement;
}
const pc = (x: number) => `${(x * 100).toFixed(2)}%`;

export function NormBar({ value, range, verdict, target = false, first }: Props) {
  const { t, lang } = useI18n();
  const lo = lowOf(range);
  const hi = highOf(range);
  if (!isNumeric(value.value) || (lo === undefined && hi === undefined)) return null;
  const at = place(value.value.numeric, range)!;
  const was = first && isNumeric(first.value) ? place(first.value.numeric, range) : null;
  const far = verdict.percent !== null && verdict.percent > BAR.far;
  const kind = target ? t.ui.verdict.target : t.ui.verdict.range;
  const label = [
    first && `${t.ui.dyn.first} ${showValue(first.raw, lang)}, ${t.ui.dyn.last} ${showValue(value.raw, lang)}`,
    // Without an earlier result the verdict always stands beside the bar.
    first && showVerdict(verdict, t, lang, { target }),
    `${kind} ${showRange(range, t, lang)}`,
  ].filter(Boolean).join(", ");
  return (
    <span className="nb" role="img" aria-label={label}>
      <span className="nb-c" style={{ clipPath: `inset(0 ${hi === undefined ? pc(1 - BAR.high) : 0} 0 ${lo === undefined ? pc(BAR.low) : 0})` }} />
      {lo !== undefined && <span className="nb-l" style={{ left: pc(BAR.low) }}><i>{showNumber(lo, lang)}</i></span>}
      {hi !== undefined && <span className="nb-l" style={{ left: pc(BAR.high) }}><i>{showNumber(hi, lang)}</i></span>}
      {far && <span className="nb-x" style={{ left: `calc(${pc(at)} ${verdict.tone === "low" ? "+" : "-"} 20px)` }} />}
      {/* Closer than 4 % the ring would sit under the mark. */}
      {was !== null && Math.abs(was - at) >= 0.04 && <span className="nb-o" style={{ left: pc(was) }} />}
      <span className={value.value.kind === "operator" ? "nb-n nb-q" : "nb-n"} style={{ left: pc(at) }} />
    </span>
  );
}
