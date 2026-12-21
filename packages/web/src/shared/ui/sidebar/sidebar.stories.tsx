import { useTranslation } from "~/i18n/i18n";
import { Sidebar } from "./sidebar.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

function SidebarExample({
  side,
  resizable,
}: Readonly<{ side: "left" | "right"; resizable: boolean }>) {
  const { t } = useTranslation();
  return (
    <div className="flex h-80 w-full max-w-3xl gap-2 bg-bg p-2">
      {side === "right" ? <div className="min-w-0 flex-1 rounded-lg bg-card-bg" /> : null}
      <Sidebar
        as="aside"
        className="flex shrink-0 flex-col gap-3 rounded-lg bg-bg-elevated p-4 text-text-primary"
        style={resizable ? undefined : { width: 280 }}
        resize={
          resizable
            ? {
                side,
                name: `storybook-sidebar-${side}`,
                ...(side === "right" && {
                  defaultWidth: 315,
                  getBounds: () => ({ min: 208, max: 600 }),
                }),
                label: t(
                  side === "left"
                    ? "calendarUi.navigation.resizeCalendars"
                    : "calendarUi.navigation.resizeEvents",
                ),
              }
            : undefined
        }
      >
        <strong>
          {t(
            side === "left"
              ? "calendarUi.navigation.calendars"
              : "calendarUi.navigation.showEvents",
          )}
        </strong>
        <span className="truncate text-text-secondary">{t("calendarUi.navigation.toolbar")}</span>
      </Sidebar>
      {side === "left" ? <div className="min-w-0 flex-1 rounded-lg bg-card-bg" /> : null}
    </div>
  );
}
const meta = {
  title: "Shared/Sidebar",
  component: SidebarExample,
  args: { side: "left", resizable: true },
} satisfies Meta<typeof SidebarExample>;
export default meta;
type Story = StoryObj<typeof meta>;
export const LeftResizable: Story = {};
export const RightResizable: Story = { args: { side: "right" } };
export const Fixed: Story = { args: { resizable: false } };
