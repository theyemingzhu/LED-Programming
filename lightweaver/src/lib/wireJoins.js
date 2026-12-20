/**
 * For a list of rows' outputs (a string, or null for none or several), which rows
 * join the row above and the row below on the same output: [{ up, down }].
 */
export function wireJoins(outputs) {
  return outputs.map((output, index) => ({
    up: output != null && outputs[index - 1] === output,
    down: output != null && outputs[index + 1] === output,
  }));
}
