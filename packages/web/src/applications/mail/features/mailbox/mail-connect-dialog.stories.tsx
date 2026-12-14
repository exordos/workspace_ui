import { useRef, useState } from "react";
import { fn } from "storybook/test";
import { useTranslation } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { MailConnectDialog } from "./mail-connect-dialog.ui";
import type { MailPreset } from "./mail-connect-dialog.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ComponentProps } from "react";

const presets: readonly MailPreset[] = [
  {
    id: "example-mail",
    name: "Example Mail",
    imap: { host: "imap.example.test", port: 993, tls: "implicit" },
    smtp: { host: "smtp.example.test", port: 465, tls: "implicit" },
  },
  {
    id: "example-company",
    name: "Example Company",
    imap: { host: "mail.example.test", port: 993, tls: "implicit" },
    smtp: { host: "mail.example.test", port: 587, tls: "starttls" },
  },
];

function ConnectDialogStory({
  presets,
  onConnect,
}: Readonly<{
  presets: readonly MailPreset[];
  onConnect: ComponentProps<typeof MailConnectDialog>["onConnect"];
}>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <main className="min-h-dvh bg-bg p-6">
      <Button ref={trigger} onClick={() => setOpen(true)}>
        {t("mail.connect.action")}
      </Button>
      {open ? (
        <MailConnectDialog
          presets={presets}
          onConnect={onConnect}
          onClose={() => setOpen(false)}
          onRestoreFocus={() => trigger.current?.focus()}
        />
      ) : null}
    </main>
  );
}

const meta = {
  title: "Mail/Connect account",
  component: ConnectDialogStory,
  parameters: { layout: "fullscreen" },
  args: { presets: [], onConnect: fn(() => Promise.resolve("created" as const)) },
} satisfies Meta<typeof ConnectDialogStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Custom: Story = {};
export const Presets: Story = { args: { presets } };

export const OrganizationServer: Story = {
  args: {
    presets: [
      {
        id: "mailcow",
        name: "mailcow",
        imap: { port: 993, tls: "implicit" },
        smtp: { port: 465, tls: "implicit" },
      },
    ],
  },
};
