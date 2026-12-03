import { MessengerApiError } from "./messenger-transport.internal";

export function isMailRecordNotFound(error: unknown): boolean {
  if (!(error instanceof MessengerApiError) || error.status !== 404) return false;
  const { data } = error;
  return (
    data != null && typeof data === "object" && "type" in data && data.type === "RecordNotFound"
  );
}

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
