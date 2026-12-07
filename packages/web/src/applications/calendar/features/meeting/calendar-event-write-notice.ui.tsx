import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import type { CalendarEventMutationFeedback } from "./calendar-meeting.types";

export function CalendarEventWriteNotice({
  pending,
  issue,
  onReconcile,
}: Readonly<CalendarEventMutationFeedback>) {
  const { t } = useTranslation();
  if (pending) return <p role="status">{t("calendarUi.operation.pending")}</p>;
  if (issue == null) return null;
  return (
    <div className="space-y-2">
      <p role="alert" className="text-indicator-red">
        {t(`calendarUi.operation.${issue}`)}
      </p>
      {issue === "unknown" && onReconcile ? (
        <Button type="button" size="sm" variant="neutral" onClick={onReconcile}>
          {t("calendarUi.operation.checkResult")}
        </Button>
      ) : null}
    </div>
  );
}
