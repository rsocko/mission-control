export class MicrosoftTodoMoveNotStartedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MicrosoftTodoMoveNotStartedError';
  }
}
