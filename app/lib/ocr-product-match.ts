function productKey(value: string) {
  return value.normalize("NFKC").toUpperCase()
    .replace(/^\s*(?:\[(?:꿈비|곰비)\]|꿈비|곰비)/, "")
    .replace(/빼\s*이?\s*자|베\s*이?\s*자|배\s*이?\s*[지자]/g, "베이지")
    .replace(/[^0-9A-Z가-힣]/g, "");
}

function oneEditApart(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.replace(/\D/g, "") !== b.replace(/\D/g, "")) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let index = 0;
  while (index < short.length && short[index] === long[index]) index++;
  return short.length === long.length
    ? short.slice(index + 1) === long.slice(index + 1)
    : short.slice(index) === long.slice(index + 1);
}

function containsProductKey(source: string, key: string) {
  const start = source.indexOf(key);
  if (start < 0) return false;
  const before = source[start - 1] || "";
  const after = source[start + key.length] || "";
  return !(/\d$/.test(key) && /^\d/.test(after)) && !(/^\d/.test(key) && /\d$/.test(before));
}

export function matchRegisteredOcrProduct(
  options: string[], labeledCandidates: string[], rawText: string, parsedName = "",
) {
  const label = /^(?:품\s*명|제품명|상품명|모델명)\s*[:：]?\s*/;
  const metadata = /운송장번호|송장번호|접수일자|받는\s*분|보내는\s*분|분류코드|고객명|배송주소|전화번호|^\d[\d\s-]{8,}$/;
  const lines = rawText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const rawCandidates = lines.flatMap((line, i) => {
    if (metadata.test(line)) return [];
    const next = lines[i + 1];
    return next && next.length <= 55 && !metadata.test(next) && !label.test(next)
      ? [line.replace(label, ""), `${line.replace(label, "")} ${next}`]
      : [line.replace(label, "")];
  });
  const catalog = options.map(name => ({ name, key: productKey(name) })).filter(({ key }) => key.length >= 3);

  for (const [index, evidence] of [labeledCandidates, rawCandidates, [parsedName]].entries()) {
    const keys = [...new Set(evidence.filter(value => !metadata.test(value)).map(productKey).filter(Boolean))];
    const matches = catalog.flatMap(({ name, key }) => {
      const score = keys.reduce((best, source) => {
        if (source === key) return Math.max(best, 3);
        if (index !== 1 && key.length >= 7 && oneEditApart(source, key)) return Math.max(best, 2);
        if (key.length >= 5 && containsProductKey(source, key)) return Math.max(best, 1);
        return best;
      }, 0);
      return score ? [{ name, key, score }] : [];
    });
    if (!matches.length) continue;
    const best = Math.max(...matches.map(({ score }) => score));
    const candidates = matches.filter(candidate => candidate.score === best);
    const specific = candidates.filter(candidate => !candidates.some(other =>
      other.key.length > candidate.key.length && other.key.includes(candidate.key),
    ));
    if (specific.length !== 1) return { ambiguous: true } as const;
    // A generic name inside a longer label is insufficient when multiple registered variants fit.
    if (best === 1 && catalog.some(other =>
      other.key.length > specific[0].key.length && other.key.includes(specific[0].key),
    )) return { ambiguous: true } as const;
    return { name: specific[0].name } as const;
  }
  return {};
}
