import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "~/i18n/i18n";
import { MailConnectDialog } from "./mail-connect-dialog.ui";
import type { MailPreset } from "./mail-connect-dialog.ui";

const presets = [
  {
    id: "sample",
    name: "Example Mail",
    imap: { host: "imap.example.test", port: 993, tls: "implicit" },
    smtp: { host: "smtp.example.test", port: 587, tls: "starttls" },
  },
  {
    id: "second",
    name: "Second Mail",
    imap: { host: "imap.second.test", port: 993, tls: "implicit" },
    smtp: { host: "smtp.second.test", port: 465, tls: "implicit" },
  },
] as const;

function renderDialog(availablePresets: readonly MailPreset[] = []) {
  const onConnect = vi.fn().mockResolvedValue("created");
  const onClose = vi.fn();
  render(
    <MailConnectDialog
      presets={availablePresets}
      onConnect={onConnect}
      onClose={onClose}
      onRestoreFocus={vi.fn()}
    />,
  );
  return { onConnect, onClose };
}

async function choose(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole("combobox", { name: "Почтовый сервис" }));
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: label }));
}

describe("MailConnectDialog", () => {
  beforeEach(() => setLocale("ru"));

  it("keeps the existing custom connection flow when no presets are available", async () => {
    const user = userEvent.setup();
    const { onConnect, onClose } = renderDialog();
    expect(screen.queryByRole("combobox", { name: "Почтовый сервис" })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Почтовый адрес"), "person@example.test");
    await user.type(screen.getByLabelText("Пароль"), "test");
    await user.type(screen.getByLabelText("Сервер IMAP"), "imap.custom.test");
    await user.type(screen.getByLabelText("Сервер SMTP"), "smtp.custom.test");
    await user.click(screen.getByRole("button", { name: "Подключить" }));
    expect(onConnect).toHaveBeenCalledExactlyOnceWith({
      email: "person@example.test",
      password: "test",
      username: undefined,
      imap: { host: "imap.custom.test", port: 993, tls: "implicit" },
      smtp: { host: "smtp.custom.test", port: 465, tls: "implicit" },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("selects the first preset and sends its endpoints without another selection", async () => {
    const user = userEvent.setup();
    const { onConnect } = renderDialog(presets);
    expect(screen.getByRole("combobox", { name: "Почтовый сервис" })).toHaveTextContent(
      "Example Mail",
    );
    await user.type(screen.getByLabelText("Почтовый адрес"), "person@example.test");
    await user.type(screen.getByLabelText("Пароль"), "test");
    for (const label of ["Сервер IMAP", "Сервер SMTP"]) {
      const field = screen.queryByLabelText(label);
      if (field != null) expect(field).not.toBeVisible();
    }
    await user.click(screen.getByRole("button", { name: "Подключить" }));
    expect(onConnect).toHaveBeenCalledExactlyOnceWith({
      email: "person@example.test",
      password: "test",
      username: undefined,
      imap: presets[0].imap,
      smtp: presets[0].smtp,
    });
  });

  it("requires a shared server address and uses it for both protocols", async () => {
    const user = userEvent.setup();
    const { onConnect } = renderDialog([
      {
        id: "mailcow",
        name: "mailcow",
        imap: { port: 993, tls: "implicit" },
        smtp: { port: 465, tls: "implicit" },
      },
    ]);
    await user.type(screen.getByLabelText("Почтовый адрес"), "person@example.test");
    await user.type(screen.getByLabelText("Пароль"), "test");
    await user.click(screen.getByRole("button", { name: "Подключить" }));
    expect(onConnect).not.toHaveBeenCalled();
    await user.type(
      screen.getByLabelText("Адрес почтового сервера организации"),
      "mail.example.test",
    );
    await user.click(screen.getByRole("button", { name: "Подключить" }));
    expect(onConnect).toHaveBeenCalledExactlyOnceWith({
      email: "person@example.test",
      password: "test",
      username: undefined,
      imap: { host: "mail.example.test", port: 993, tls: "implicit" },
      smtp: { host: "mail.example.test", port: 465, tls: "implicit" },
    });
  });

  it("uses a configured shared server without requesting it", async () => {
    const user = userEvent.setup();
    const { onConnect } = renderDialog([
      {
        id: "mailcow",
        name: "mailcow",
        serverHost: "mail.example.test",
        imap: { port: 993, tls: "implicit" },
        smtp: { port: 465, tls: "implicit" },
      },
    ]);
    expect(screen.queryByLabelText("Адрес почтового сервера организации")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Почтовый адрес"), "person@example.test");
    await user.type(screen.getByLabelText("Пароль"), "test");
    await user.click(screen.getByRole("button", { name: "Подключить" }));
    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        imap: { host: "mail.example.test", port: 993, tls: "implicit" },
        smtp: { host: "mail.example.test", port: 465, tls: "implicit" },
      }),
    );
  });

  it("preserves credentials and custom settings when switching between choices", async () => {
    const user = userEvent.setup();
    const { onConnect } = renderDialog(presets);
    await choose(user, "Другая почта");
    await user.type(screen.getByLabelText("Почтовый адрес"), "person@example.test");
    await user.type(screen.getByLabelText("Пароль"), "test");
    await user.type(screen.getByLabelText("Сервер IMAP"), "imap.custom.test");
    await user.type(screen.getByLabelText("Сервер SMTP"), "smtp.custom.test");
    await user.click(screen.getByText("Дополнительные настройки"));
    await user.type(screen.getByLabelText("Логин"), "custom-login");
    const port = screen.getByLabelText("Порт SMTP");
    await user.clear(port);
    await user.type(port, "2525");
    await user.click(screen.getByRole("combobox", { name: "Шифрование SMTP" }));
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "STARTTLS" }));
    await choose(user, "Example Mail");
    expect(screen.getByLabelText("Почтовый адрес")).toHaveValue("person@example.test");
    expect(screen.getByLabelText("Пароль")).toHaveValue("test");
    await choose(user, "Другая почта");
    expect(screen.getByLabelText("Сервер IMAP")).toHaveValue("imap.custom.test");
    expect(screen.getByLabelText("Сервер SMTP")).toHaveValue("smtp.custom.test");
    expect(screen.getByLabelText("Логин")).toHaveValue("custom-login");
    expect(screen.getByLabelText("Порт SMTP")).toHaveValue(2525);
    await user.click(screen.getByRole("button", { name: "Подключить" }));
    expect(onConnect).toHaveBeenCalledExactlyOnceWith({
      email: "person@example.test",
      password: "test",
      username: "custom-login",
      imap: { host: "imap.custom.test", port: 993, tls: "implicit" },
      smtp: { host: "smtp.custom.test", port: 2525, tls: "starttls" },
    });
  });

  it("lets the user select another preset", async () => {
    const user = userEvent.setup();
    const { onConnect } = renderDialog(presets);
    await choose(user, "Second Mail");
    await user.type(screen.getByLabelText("Почтовый адрес"), "person@example.test");
    await user.type(screen.getByLabelText("Пароль"), "test");
    await user.click(screen.getByRole("button", { name: "Подключить" }));
    expect(onConnect).toHaveBeenCalledWith(
      expect.objectContaining({ imap: presets[1].imap, smtp: presets[1].smtp }),
    );
  });

  it("rejects an invalid custom port and retains the input after a connection error", async () => {
    const user = userEvent.setup();
    const { onConnect, onClose } = renderDialog();
    onConnect.mockResolvedValue("failed");
    await user.type(screen.getByLabelText("Почтовый адрес"), "person@example.test");
    await user.type(screen.getByLabelText("Пароль"), "test");
    await user.type(screen.getByLabelText("Сервер IMAP"), "imap.custom.test");
    await user.type(screen.getByLabelText("Сервер SMTP"), "smtp.custom.test");
    await user.click(screen.getByText("Дополнительные настройки"));
    const port = screen.getByLabelText("Порт SMTP");
    await user.clear(port);
    await user.type(port, "65536");
    await user.click(screen.getByRole("button", { name: "Подключить" }));
    expect(onConnect).not.toHaveBeenCalled();
    expect(port).toBeInvalid();

    await user.clear(port);
    await user.type(port, "465");
    await user.click(screen.getByRole("button", { name: "Подключить" }));
    expect(onConnect).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось сохранить ящик");
    expect(screen.getByLabelText("Сервер SMTP")).toHaveValue("smtp.custom.test");
    expect(onClose).not.toHaveBeenCalled();
  });
});
