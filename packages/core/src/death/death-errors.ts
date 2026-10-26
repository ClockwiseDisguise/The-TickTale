/** Raised for a death intent against a seat no player occupies. */
export class DeathPipelineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeathPipelineError';
  }
}
