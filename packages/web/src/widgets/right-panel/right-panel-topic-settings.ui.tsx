import { useId, useState } from "react";
import { isValidTopicSetting, useSettingsStore } from "~/features/settings/settings.model";
import { useTranslation } from "~/i18n/i18n";
import { CompactTextField } from "~/shared/ui/compact-text-field";

const STEP_BUTTON_CLASS =
  "flex h-10 w-8 shrink-0 items-center justify-center rounded-md text-xl font-medium text-accent hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-not-allowed disabled:text-text-muted";

function TopicNumberRow({
  label,
  decreaseLabel,
  increaseLabel,
  value,
  onChange,
}: Readonly<{
  label: string;
  decreaseLabel: string;
  increaseLabel: string;
  value: number;
  onChange: (value: number) => void;
}>) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <div className="flex min-h-11 items-center justify-between gap-1 text-sm">
      <label className="leading-5 tracking-tight [@media(pointer:coarse)]:text-[13px]" htmlFor={id}>
        {label}
      </label>
      <CompactTextField className="gap-0! bg-bg-elevated! px-0! w-28 shrink-0 border border-text-secondary [@media(pointer:coarse)]:w-32">
        <button
          type="button"
          className={STEP_BUTTON_CLASS}
          aria-label={decreaseLabel}
          disabled={value <= 1}
          onClick={() => onChange(value - 1)}
        >
          −
        </button>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={1}
          max={Number.MAX_SAFE_INTEGER}
          step={1}
          value={draft ?? value}
          aria-invalid={draft != null}
          className="aria-invalid:text-danger md:text-sm! h-full min-w-0 flex-1 bg-transparent text-center tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          onChange={(event) => {
            const { value: text, valueAsNumber } = event.currentTarget;
            if (/^\d+$/u.test(text) && isValidTopicSetting(valueAsNumber)) {
              setDraft(null);
              onChange(valueAsNumber);
            } else {
              setDraft(text);
            }
          }}
          onBlur={() => setDraft(null)}
        />
        <button
          type="button"
          className={STEP_BUTTON_CLASS}
          aria-label={increaseLabel}
          disabled={value >= Number.MAX_SAFE_INTEGER}
          onClick={() => onChange(value + 1)}
        >
          +
        </button>
      </CompactTextField>
    </div>
  );
}

export function RightPanelTopicSettings() {
  const { t } = useTranslation();
  const hours = useSettingsStore((s) => s.topicActivityHours);
  const minimum = useSettingsStore((s) => s.minimumVisibleTopics);
  const setHours = useSettingsStore((s) => s.setTopicActivityHours);
  const setMinimum = useSettingsStore((s) => s.setMinimumVisibleTopics);

  return (
    <li className="px-[11px] py-[3px] [@media(pointer:coarse)]:px-2">
      <TopicNumberRow
        label={t("settings.topicActivityHours")}
        decreaseLabel={t("settings.decreaseTopicActivityHours")}
        increaseLabel={t("settings.increaseTopicActivityHours")}
        value={hours}
        onChange={setHours}
      />
      <TopicNumberRow
        label={t("settings.minimumVisibleTopics")}
        decreaseLabel={t("settings.decreaseMinimumVisibleTopics")}
        increaseLabel={t("settings.increaseMinimumVisibleTopics")}
        value={minimum}
        onChange={setMinimum}
      />
    </li>
  );
}
