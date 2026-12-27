import { useState } from "react";
import { fn } from "storybook/test";
import type { CallMedia } from "~/applications/messenger/model/calls/workspace-call-room.lib";
import { useTranslation } from "~/i18n/i18n";
import { WorkspaceCallIndicator } from "./workspace-call-indicator.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const video = { attach: fn(), detach: fn() };

interface PreviewProps {
  mobile: boolean;
  longTitle?: boolean;
  held?: boolean;
  permissions?: boolean;
  sharing?: boolean;
  stack?: boolean;
  width?: number;
  onRestore: () => void;
  onLeave: () => void;
  onHold: () => void;
  onToggle: (media: CallMedia) => void;
}

function Row({
  mobile,
  longTitle,
  held = false,
  permissions,
  sharing,
  onHold,
  onToggle,
  onRestore,
  onLeave,
}: Readonly<PreviewProps>) {
  const { locale } = useTranslation();
  const [connectedAt] = useState(() => Date.now() - (held ? 138000 : 522000));
  const [media, setMedia] = useState({
    microphone: !held && !permissions,
    camera: false,
    screen: !held && !!sharing,
  });
  const [paused, setPaused] = useState(held);
  const title = locale === "ru" ? "Планирование" : "Planning";
  const design = locale === "ru" ? "Дизайн звонков" : "Call design";
  const project =
    locale === "ru"
      ? "Планирование следующего релиза для мобильной команды"
      : "Planning the next release for the mobile team";
  const names = held ? ["Vera", "Anna"] : ["Kate", "Mia", "Leo"];
  const topic = held ? design : title;
  return (
    <WorkspaceCallIndicator
      mobile={mobile}
      held={paused}
      title={longTitle ? project : topic}
      onRestore={onRestore}
      onLeave={onLeave}
      onHold={() => {
        setPaused((previous) => !previous);
        setMedia({ microphone: false, camera: false, screen: false });
        onHold();
      }}
      onToggle={(device) => {
        setMedia((previous) => ({ ...previous, [device]: !previous[device] }));
        onToggle(device);
      }}
      call={{
        ownerKey: "preview",
        topicUuid: held ? "design" : "planning",
        connectedAt,
        room: {
          audioBlocked: false,
          reconnecting: false,
          pending: permissions ? ["microphone"] : [],
          unavailable: permissions && !media.camera ? ["camera"] : [],
          participants: names.map((name, index) => ({
            identity: name,
            userUuid: `preview-user-${name}`,
            name,
            local: index === 0,
            speaking: false,
            microphone: index !== 0 || media.microphone,
            video: index === 0 && media.camera ? video : undefined,
            screen: index === 0 && media.screen ? video : undefined,
          })),
        },
      }}
    />
  );
}

function Preview({ width, stack, ...props }: Readonly<PreviewProps>) {
  return (
    <div
      className={
        props.mobile
          ? "max-w-screen bg-bg p-3"
          : "max-w-screen overflow-hidden rounded-xl border-x border-b border-border-subtle bg-sidebar-bg"
      }
      style={{ width: width ?? (props.mobile ? 390 : 300) }}
    >
      <Row key={String(props.held)} {...props} />
      {stack && <Row {...props} held />}
    </div>
  );
}

const meta = {
  title: "Messenger/Calls/Indicator",
  component: Preview,
  parameters: { layout: "centered" },
  args: { mobile: false, onRestore: fn(), onToggle: fn(), onHold: fn(), onLeave: fn() },
} satisfies Meta<typeof Preview>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Desktop: Story = {};
export const ScreenShare: Story = { args: { sharing: true, width: 240 } };
export const Mobile: Story = { args: { mobile: true } };
export const LongTitle: Story = { args: { longTitle: true } };
export const OnHold: Story = { args: { held: true } };
export const MobileOnHold: Story = { args: { held: true, mobile: true, longTitle: true } };
export const Permissions: Story = { args: { permissions: true } };
export const Stack: Story = { args: { stack: true, width: 335 } };
export const NarrowSidebar: Story = { args: { stack: true, width: 240 } };
export const MobileStack: Story = { args: { stack: true, mobile: true } };
export const MobileNarrow: Story = { args: { stack: true, mobile: true, width: 320 } };
