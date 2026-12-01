/** Math notation for full-size models: Unicode for simple values, LaTeX in `$…$` where layout helps. */
export const MATH_RULE =
  'Keep simple math in Unicode (x² x³ √x ½ ¼ ¾ ≤ ≥ ≠ ≈ ± × ÷ · π ∞ ∑ Δ α β), e.g. E = P·t. ' +
  'For compound fractions, roots of expressions, nested powers and indices, write LaTeX inside $…$, ' +
  'e.g. $\\frac{a+b}{c-d}$, $\\sqrt{b^2-4ac}$, $e^{-x^2}$, $x_{1,2}$. ' +
  'Use only $…$ as math delimiters, also for a formula on its own line. ' +
  'Never put prose, units or prices inside $…$. ' +
  'In multi-step derivations, put one formula per line.';

/**
 * Math notation for small local models, which often break LaTeX. The overlay renders this plain text with the
 * same stacked fractions, roots and powers as {@link MATH_RULE}.
 */
export const COMPACT_MATH_RULE =
  'Write math as plain text without LaTeX or $: Unicode for simple values (x² ½ ≤ ≠ ± · π x₁), ' +
  'powers as x^2 or x^(n+1), roots as sqrt(x), fractions with brackets as (a+b)/(c−d). ' +
  'Put each formula on its own line.';
