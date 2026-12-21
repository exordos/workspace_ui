import { CallLinks } from "~/applications/messenger/features/calls/call-links.ui";
import { t } from "~/i18n/i18n";
import type React from "react";
export const CallsPage: React.FC = () => {
  return (
    <div className="flex max-h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
      <section className="flex min-h-0 flex-1 flex-col overflow-auto">
        <div className="mx-4 my-3 max-w-lg">
          <h2 className="mb-3 text-sm font-semibold text-text-primary">
            {t("workspaceCall.links")}
          </h2>
          <CallLinks />
        </div>
      </section>
    </div>
  );
};
