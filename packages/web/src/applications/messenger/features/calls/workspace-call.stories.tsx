import { useState } from "react";
import type { CallTrack } from "~/applications/messenger/model/calls/workspace-call-room.lib";
import { t } from "~/i18n/i18n";
import { Button } from "~/shared/ui/button";
import { WorkspaceCallDialog } from "./workspace-call.ui";
import type { Meta, StoryObj } from "@storybook/react-vite";

const names = [
  "Alex Chen",
  "Emma Stonefield",
  "Nikita Petrov",
  "Sam Lee",
  "Noah Taylor",
  "Mia Kim",
  "Nora Stern",
  "Andrey Ivanov",
  "Sofia Martin",
];

// A local canvas supplies a real MediaStream without requesting the user's devices.
function sampleVideo(background: string, foreground: string): CallTrack {
  const streams = new Map<HTMLMediaElement, MediaStream>();
  return {
    attach(element) {
      const canvas = document.createElement("canvas");
      canvas.width = 960;
      canvas.height = 600;
      const context = canvas.getContext("2d");
      if (context) {
        const stream = canvas.captureStream(1);
        streams.set(element, stream);
        element.srcObject = stream;
        const sky = context.createLinearGradient(0, 0, 960, 600);
        sky.addColorStop(0, background);
        sky.addColorStop(1, foreground);
        context.fillStyle = sky;
        context.fillRect(0, 0, 960, 600);
        context.fillStyle = "#ffffff88";
        context.beginPath();
        context.arc(480, 208, 112, 0, Math.PI * 2);
        context.fill();
        context.beginPath();
        context.arc(480, 634, 272, Math.PI, 2 * Math.PI);
        context.fill();
      }
    },
    detach(element) {
      streams
        .get(element)
        ?.getTracks()
        .forEach((track) => track.stop());
      element.srcObject = null;
      streams.delete(element);
    },
  };
}

const sampleVideos = [sampleVideo("#172947", "#70b0c1"), sampleVideo("#b37869", "#682946")];

function Preview({
  count,
  unavailable,
  video,
}: Readonly<{
  count: number;
  unavailable?: boolean;
  video?: boolean;
}>) {
  const [open, setOpen] = useState(true);
  const [held, setHeld] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [microphone, setMicrophone] = useState(false);
  const [camera, setCamera] = useState(video);
  const [connectedAt] = useState(() => Date.now() - 47000);
  const [failed, setFailed] = useState(unavailable);
  const visibleVideo = (index: number) => (index === 0 ? camera : video);
  if (!open) return <Button onClick={() => setOpen(true)}>{t("call.joinCall")}</Button>;
  if (minimized) return <Button onClick={() => setMinimized(false)}>{t("call.expand")}</Button>;
  return (
    <WorkspaceCallDialog
      title={t("call.callName")}
      call={{
        ownerKey: "preview",
        topicUuid: "preview",
        canInvite: true,
        error: failed ? "unavailable" : undefined,
        connectedAt: failed ? undefined : connectedAt,
        room: failed
          ? undefined
          : {
              held,
              audioBlocked: false,
              reconnecting: false,
              pending: [],
              unavailable: [],
              participants: names.slice(0, count).map((name, index) => ({
                identity: name,
                name,
                video: visibleVideo(index) ? sampleVideos[index % 2] : undefined,
                userUuid: null,
                local: index === 0,
                speaking: index === 1,
                microphone: index === 0 ? microphone : index % 2 !== 0,
              })),
            },
      }}
      onLeave={() => setOpen(false)}
      onHold={() => setHeld(!held)}
      onMinimize={() => setMinimized(true)}
      onToggle={(media) => {
        if (media === "microphone") setMicrophone(!microphone);
        else setCamera(!camera);
      }}
      onRetry={() => setFailed(false)}
      onResumeAudio={() => {}}
    />
  );
}

const meta = {
  title: "Messenger/Calls/Room",
  component: Preview,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Preview>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Pair: Story = { args: { count: 2 } };
export const Camera: Story = { args: { count: 2, video: true } };
export const Group: Story = { args: { count: 9 } };
export const Solo: Story = { args: { count: 1 } };
export const Unavailable: Story = { args: { count: 2, unavailable: true } };
