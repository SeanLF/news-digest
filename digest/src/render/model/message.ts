export const inputMessage = (dir: string, note?: string): string =>
  `The input directory is ${dir}. Begin.${note ? `\n\nOperator note for this attempt: ${note}` : ""}`;
