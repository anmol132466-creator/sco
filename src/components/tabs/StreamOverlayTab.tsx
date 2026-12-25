import React from "react";
import { StreamHudTab, StreamHudTabProps } from "./StreamHudTab";

export { StreamHudTab };
export type { StreamHudTabProps };

export const StreamOverlayTab: React.FC<StreamHudTabProps> = (props) => {
  return <StreamHudTab {...props} />;
};
