export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function sum(items, field) {
  const values = items.map((item) => {
    if (item[field] == null || item[field] === '') return null;
    const value = Number(item[field]);
    return Number.isFinite(value) ? value : null;
  });
  if (values.some((value) => value === null)) return null;
  return values.reduce((total, value) => total + value, 0);
}

export function plural(count, singular, pluralForm) {
  return Number(count) === 1 ? singular : pluralForm;
}

export function niceMax(value) {
  const number = Math.max(1, Number(value) || 0);
  const magnitude = 10 ** Math.floor(Math.log10(number));
  const scaled = number / magnitude;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return step * magnitude;
}
