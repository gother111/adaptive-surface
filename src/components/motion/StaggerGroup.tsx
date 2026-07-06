import { Children, cloneElement, isValidElement, type HTMLAttributes, type ReactElement } from "react";
import { Presence, type PresenceMode } from "@/components/motion/Presence";

interface StaggerGroupProps extends HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  presence?: boolean;
  presenceMode?: PresenceMode;
  popLayout?: boolean;
}

interface StaggerChildProps {
  staggerIndex?: number;
}

export function StaggerGroup({
  children,
  presence = false,
  presenceMode,
  popLayout,
  ...props
}: StaggerGroupProps) {
  const staggeredChildren = Children.map(children, (child, index) => {
    if (!isValidElement(child)) {
      return child;
    }

    return cloneElement(child as ReactElement<StaggerChildProps>, { staggerIndex: index });
  });

  return (
    <div {...props}>
      {presence ? (
        <Presence mode={presenceMode} popLayout={popLayout}>
          {staggeredChildren}
        </Presence>
      ) : (
        staggeredChildren
      )}
    </div>
  );
}
