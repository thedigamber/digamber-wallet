export class AskError extends Error {
  code: number;
  shown: string | null;
  constructor(code: number, message: string, shown: string | null = null) {
    super(message);
    this.code = code;
    this.shown = shown;
    this.name = 'AskError';
  }
}
