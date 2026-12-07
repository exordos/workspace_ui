export class WorkspaceMailResponseError extends TypeError {
  constructor(cause: TypeError) {
    super(cause.message, { cause });
    this.name = "WorkspaceMailResponseError";
  }
}

export function decodeMailResponse<T>(decode: () => T): T {
  try {
    return decode();
  } catch (error) {
    if (error instanceof TypeError) throw new WorkspaceMailResponseError(error);
    throw error;
  }
}
