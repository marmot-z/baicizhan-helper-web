export function limitLearningRouteSummary(text: string): string {
  const summary = text.trim();
  const characters = [...summary];
  return characters.length > 100 ? `${characters.slice(0, 99).join('')}…` : summary;
}
