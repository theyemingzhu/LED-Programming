/** What the card says about its daily check, or null when it does not know one. */
export function dailyCheckFromStatus(source) {
  if (!(Number(source?.capabilities?.dailyCheck) >= 1)) return null;
  return { on: source.dailyCheck?.on === true };
}
