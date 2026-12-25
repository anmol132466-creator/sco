import React from "react";
import { TelemetryData } from "../lib/tauri";
import { OverlayHud } from "./OverlayHud";

export { OverlayHud };

interface OverlayViewProps {
  telemetry: TelemetryData;
  opacity?: number;
  scale?: number;
  onExitOverlay?: () => void;
  streamId?: string;
  isStreaming?: boolean;
  viewerCount?: number;
  likeCount?: number;
}

export const OverlayView: React.FC<OverlayViewProps> = (props) => {
  return <OverlayHud {...props} />;
};
