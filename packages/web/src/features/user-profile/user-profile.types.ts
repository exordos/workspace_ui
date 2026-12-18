export interface OwnAvatarCapabilities {
  maxAvatarFileSizeMib: number;
  avatarChangesDisabled: boolean;
}

export type OwnAvatarMutationErrorKind = "forbidden" | "invalid" | "unsupported" | "transient";

export type OwnAvatarMutationResult =
  | {
      ok: true;
      avatarUrl: string | null;
    }
  | {
      ok: false;
      kind: OwnAvatarMutationErrorKind;
      message: string;
    };
