import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/*
 * Two button grammars (spec §5): blue pills for actions, 8px-radius rects for compact utility.
 * Every button presses with scale(0.95) and keeps a 44px touch target under a finger (36px with a mouse).
 */
const buttonVariants = cva(
  "pressable inline-flex items-center justify-center gap-2 whitespace-nowrap font-normal cursor-pointer select-none transition-[transform,background-color,color,opacity] disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "rounded-full bg-primary text-primary-foreground",
        outline: "rounded-full border border-primary bg-transparent text-primary",
        destructive: "rounded-full border border-border bg-transparent text-foreground",
        secondary: "rounded-sm bg-foreground text-background",
        ghost: "rounded-sm text-foreground hover:bg-accent",
        link: "rounded-xs text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "min-h-9 px-4 py-1.5 text-body min-h-11",
        sm: "min-h-8 px-3 py-1 text-caption min-h-11",
        lg: "min-h-11 px-6 py-2.5 text-[16px] leading-none",
        icon: "size-9 rounded-full p-0 size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
