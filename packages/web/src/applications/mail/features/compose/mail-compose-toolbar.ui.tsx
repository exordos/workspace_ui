import { useRef, useState } from "react";
import { useTranslation } from "~/i18n/i18n";
import AddLinkIcon from "~/shared/assets/icons/composer-add-link.svg?react";
import DriveIcon from "~/shared/assets/icons/composer-add-to-drive.svg?react";
import DropdownCaretIcon from "~/shared/assets/icons/composer-arrow-drop-down.svg?react";
import CalendarAddIcon from "~/shared/assets/icons/composer-calendar-add.svg?react";
import QuoteIcon from "~/shared/assets/icons/composer-chat-dashed.svg?react";
import ChecklistIcon from "~/shared/assets/icons/composer-checklist.svg?react";
import CenterAlignIcon from "~/shared/assets/icons/composer-format-align-center.svg?react";
import BoldIcon from "~/shared/assets/icons/composer-format-bold.svg?react";
import TextColorIcon from "~/shared/assets/icons/composer-format-color.svg?react";
import OutdentIcon from "~/shared/assets/icons/composer-format-indent-decrease.svg?react";
import IndentIcon from "~/shared/assets/icons/composer-format-indent-increase.svg?react";
import ItalicIcon from "~/shared/assets/icons/composer-format-italic.svg?react";
import TextStyleIcon from "~/shared/assets/icons/composer-format-size.svg?react";
import UnderlineIcon from "~/shared/assets/icons/composer-format-underlined.svg?react";
import CodeIcon from "~/shared/assets/icons/composer-frame-source.svg?react";
import FormulaIcon from "~/shared/assets/icons/composer-function.svg?react";
import PollIcon from "~/shared/assets/icons/composer-leaderboard.svg?react";
import UnorderedListIcon from "~/shared/assets/icons/composer-list-bulleted.svg?react";
import NumberedListIcon from "~/shared/assets/icons/composer-list-numbered.svg?react";
import StrikeIcon from "~/shared/assets/icons/composer-strikethrough.svg?react";
import { DropdownMenu } from "~/shared/ui/dropdown-menu";
import type { DropdownMenuActionItem, DropdownMenuCheckboxItem } from "~/shared/ui/dropdown-menu";
import { Icon } from "~/shared/ui/icon";
import type { EditorCommand, ToggleCommand } from "./mail-compose-editor.hook";
import type { MailComposeRecipient } from "./mail-compose.types";
import type { MouseEventHandler, ReactNode } from "react";

interface ToolbarButtonProps {
  label: string;
  children: ReactNode;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  active?: boolean;
  disabled?: boolean;
}

/** Small icon actions maintain the caret when clicked with a pointer. */
function ToolbarButton({
  label,
  children,
  onClick,
  active,
  disabled = false,
}: Readonly<ToolbarButtonProps>) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      title={label}
      className="mail-compose-icon size-6 shrink-0"
      data-icon-hover="custom"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

interface ToolbarMenuProps {
  label: string;
  children: ReactNode;
  items: readonly (DropdownMenuActionItem | DropdownMenuCheckboxItem)[];
}

/** Format and insert menus reuse the keyboard and collision behavior of shared menus. */
function ToolbarMenu({ label, children, items }: Readonly<ToolbarMenuProps>) {
  const [open, setOpen] = useState(false);
  const selected = useRef(false);
  return (
    <DropdownMenu
      open={open}
      onOpenChange={setOpen}
      modal={false}
      contentClassName="mail-compose-menu"
      triggerContentProps={{
        onCloseAutoFocus: (event) => {
          if (selected.current) event.preventDefault();
          selected.current = false;
        },
      }}
      items={items.map((item) => ({
        ...item,
        onSelect: () => {
          selected.current = true;
          item.onSelect?.();
        },
      }))}
      trigger={
        <button
          type="button"
          aria-label={label}
          title={label}
          disabled={!items.length}
          className="mail-compose-icon h-6 shrink-0 gap-1"
        >
          {children}
        </button>
      }
    />
  );
}

interface MailInsertToolbarProps {
  contacts: readonly MailComposeRecipient[];
  attach: () => void;
  attachImages: () => void;
  showLinkEditor: (trigger: HTMLButtonElement) => void;
  enterText: (text: string) => void;
  openSchedule?: (trigger: HTMLButtonElement) => void;
}

const EMOJI = ["😊", "👍", "❤️", "🎉", "👋", "✅"];

/** The compose attachment and insert toolbar keeps external capabilities explicitly disabled. */
export function MailInsertToolbar({
  contacts,
  attach,
  attachImages,
  showLinkEditor,
  enterText,
  openSchedule,
}: Readonly<MailInsertToolbarProps>) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t("mail.compose.insertTools")}
      className="mail-compose-insert-tools"
    >
      <ToolbarButton label={t("mail.compose.attachFile")} onClick={attach}>
        <Icon name="attach" size={23} />
      </ToolbarButton>
      <ToolbarButton
        label={t("mail.compose.insertLink")}
        onClick={(event) => showLinkEditor(event.currentTarget)}
      >
        <AddLinkIcon width={18} height={12} aria-hidden />
      </ToolbarButton>
      <ToolbarButton label={t("mail.compose.driveUnavailable")} disabled>
        <DriveIcon aria-hidden />
      </ToolbarButton>
      <ToolbarButton label={t("mail.compose.eventUnavailable")} disabled>
        <CalendarAddIcon aria-hidden />
      </ToolbarButton>
      <ToolbarMenu
        label={t("mail.compose.insertEmoji")}
        items={EMOJI.map((emoji) => ({
          type: "action",
          key: emoji,
          label: emoji,
          onSelect: () => enterText(emoji),
        }))}
      >
        <Icon name="sentiment_satisfied" size={18} />
      </ToolbarMenu>
      <ToolbarMenu
        label={t("mail.compose.mention")}
        items={contacts.map((contact) => ({
          type: "action",
          key: contact.email,
          label: contact.name ?? contact.email,
          onSelect: () => enterText(`@${contact.email} `),
        }))}
      >
        <Icon name="at" size={24} />
      </ToolbarMenu>
      <ToolbarButton label={t("mail.compose.attachImage")} onClick={attachImages}>
        <Icon name="images" size={17} />
      </ToolbarButton>
      <ToolbarButton label={t("mail.compose.signatureUnavailable")} disabled>
        <Icon name="pen" size={18} />
      </ToolbarButton>
      <ToolbarButton
        label={t("mail.compose.schedule")}
        onClick={(event) => openSchedule?.(event.currentTarget)}
        disabled={!openSchedule}
      >
        <Icon name="schedule" size={21} />
      </ToolbarButton>
    </div>
  );
}

interface MailFormatToolbarProps {
  activeCommands: readonly ToggleCommand[];
  onCommand: (command: EditorCommand, value?: string) => void;
}

const FONT_SIZES = ["10", "12", "15", "18", "24", "32", "48"];
const FONT_COLORS = [
  ["default", "inherit"],
  ["black", "#111111"],
  ["red", "#ef4444"],
  ["orange", "#f97316"],
  ["green", "#15803d"],
  ["blue", "#2563eb"],
  ["purple", "#9333ea"],
];
const ALIGNMENTS = [
  ["left", "justifyLeft"],
  ["center", "justifyCenter"],
  ["right", "justifyRight"],
  ["justify", "justifyFull"],
] as const;

/** Formatting actions preserve the editor range even when a menu temporarily takes focus. */
export function MailFormatToolbar({ activeCommands, onCommand }: Readonly<MailFormatToolbarProps>) {
  const { t } = useTranslation();
  const [size, setSize] = useState("15");
  // The Figma caret has a 24px frame and a compact visible mark.
  const dropdown = <DropdownCaretIcon className="-mx-1.5 shrink-0" aria-hidden />;
  const items = [
    ["bold", "composer.bold", BoldIcon, 10, 14],
    ["italic", "composer.italic", ItalicIcon, 12, 13],
    ["underline", "mail.compose.underline", UnderlineIcon, 24, 24],
    ["strikeThrough", "composer.strikethrough", StrikeIcon, 19, 15],
  ] as const;
  return (
    <div className="mail-compose-format" role="group" aria-label={t("mail.compose.formatTools")}>
      <div className="mail-compose-format-scroll">
        <ToolbarMenu
          label={t("mail.compose.textStyle")}
          items={["p", "h1", "h2", "h3"].map((tag) => ({
            type: "action",
            key: tag,
            label: t(`mail.compose.style.${tag}`),
            onSelect: () => onCommand("formatBlock", tag),
          }))}
        >
          <TextStyleIcon aria-hidden />
          {dropdown}
        </ToolbarMenu>
        <ToolbarMenu
          label={t("mail.compose.fontSize")}
          items={FONT_SIZES.map((value, index) => ({
            type: "checkbox",
            key: value,
            label: value,
            checked: size === value,
            onSelect: () => {
              setSize(value);
              onCommand("fontSize", String(index + 1));
            },
          }))}
        >
          <span aria-hidden>{size}</span>
          {dropdown}
        </ToolbarMenu>
        {items.map(([command, label, Glyph, width, height]) => (
          <ToolbarButton
            key={command}
            label={t(label)}
            active={activeCommands.includes(command)}
            onClick={() => onCommand(command)}
          >
            <Glyph width={width} height={height} aria-hidden />
          </ToolbarButton>
        ))}
        <ToolbarMenu
          label={t("mail.compose.textColor")}
          items={FONT_COLORS.map(([color, value]) => ({
            type: "action",
            key: color,
            label: t(`mail.compose.color.${color}`),
            onSelect: () => onCommand("foreColor", value),
          }))}
        >
          <TextColorIcon aria-hidden />
          {dropdown}
        </ToolbarMenu>
        <span className="mail-compose-format-separator" aria-hidden />
        <ToolbarMenu
          label={t("mail.compose.alignment")}
          items={ALIGNMENTS.map(([alignment, command]) => ({
            type: "action",
            key: alignment,
            label: t(`mail.compose.align.${alignment}`),
            onSelect: () => onCommand(command),
          }))}
        >
          <CenterAlignIcon aria-hidden />
          {dropdown}
        </ToolbarMenu>
        <ToolbarButton label={t("mail.compose.outdent")} onClick={() => onCommand("outdent")}>
          <OutdentIcon aria-hidden />
        </ToolbarButton>
        <ToolbarButton label={t("mail.compose.indent")} onClick={() => onCommand("indent")}>
          <IndentIcon aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label={t("composer.numberedList")}
          onClick={() => onCommand("insertOrderedList")}
        >
          <NumberedListIcon width={16} height={18} aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label={t("composer.bulletedList")}
          onClick={() => onCommand("insertUnorderedList")}
        >
          <UnorderedListIcon width={16} height={15} aria-hidden />
        </ToolbarButton>
        <span className="mail-compose-format-separator" aria-hidden />
        <ToolbarButton
          label={t("composer.quote")}
          onClick={() => onCommand("formatBlock", "blockquote")}
        >
          <QuoteIcon width={18} height={16} aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label={t("composer.codeBlock")}
          onClick={() => onCommand("formatBlock", "pre")}
        >
          <CodeIcon width={16} height={16} aria-hidden />
        </ToolbarButton>
        <ToolbarButton label={t("mail.compose.formulaUnavailable")} disabled>
          <FormulaIcon width={17} height={17} aria-hidden />
        </ToolbarButton>
        <span className="mail-compose-format-separator" aria-hidden />
        <ToolbarButton label={t("mail.compose.pollUnavailable")} disabled>
          <PollIcon width={18} height={16} aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label={t("mail.compose.checklist")}
          onClick={() => onCommand("insertText", "☐ ")}
        >
          <ChecklistIcon aria-hidden />
        </ToolbarButton>
      </div>
    </div>
  );
}
