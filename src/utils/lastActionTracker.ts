export class LastActionTracker {
  private action = "initialized";

  set(action: string): void {
    this.action = action;
  }

  get(): string {
    return this.action;
  }
}
