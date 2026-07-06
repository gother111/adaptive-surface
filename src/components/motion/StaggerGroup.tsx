import { Children, cloneElement, isValidElement, type HTMLAttributes, type ReactElement } from "react";

interface StaggerGroupProps extends HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

interface StaggerChildProps {
  staggerIndex?: number;
}

export function StaggerGroup({ children, ...props }: StaggerGroupProps) {
  return (
    <div {...props}>
      {Children.map(children, (child, index) => {
        if (!isValidElement(child)) {
          return child;
        }

        return cloneElement(child as ReactElement<StaggerChildProps>, { staggerIndex: index });
      })}
    </div>
  );
}
