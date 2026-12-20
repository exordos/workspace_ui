import { useEffect, useState } from "react";

export function CallDuration({
  connectedAt,
  mobile = false,
}: Readonly<{ connectedAt: number; mobile?: boolean }>) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - connectedAt) / 1000));
  const minutes = String(Math.floor(elapsed / 60)).padStart(mobile ? 2 : 1, "0");
  return (
    <span className="tabular-nums">
      {minutes}:{String(elapsed % 60).padStart(2, "0")}
    </span>
  );
}
