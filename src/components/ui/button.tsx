import * as React from "react"
import { cn } from "@/lib/utils"

export interface ButtonProps
    extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link'
    size?: 'default' | 'sm' | 'lg' | 'icon'
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
    ({ className, variant = "default", size = "default", ...props }, ref) => {
        // "AluCalc Instrument" v6: token colours, --radius-s, shared focus ring (same look as .work-btn*)
        const baseStyles = "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-s)] text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:pointer-events-none disabled:opacity-50"

        const variants = {
            default: "bg-[var(--cyan)] text-[var(--accent-ink)] font-semibold hover:bg-[var(--cyan-dim)]",
            destructive: "bg-[var(--bad)] text-[var(--accent-ink)] font-semibold hover:opacity-90",
            outline: "border border-[var(--line)] bg-[var(--bg-2)] text-[var(--alu)] hover:border-[var(--line-strong)] hover:bg-[var(--bg-3)] hover:text-[var(--ink)]",
            secondary: "bg-[var(--bg-3)] text-[var(--ink)] hover:bg-[var(--hover)]",
            ghost: "text-[var(--alu)] hover:bg-[var(--hover)] hover:text-[var(--ink)]",
            link: "text-[var(--cyan)] underline-offset-4 hover:underline",
        }

        const sizes = {
            default: "h-9 px-3",
            sm: "h-8 px-2.5 text-xs",
            lg: "h-10 px-5",
            icon: "h-8 w-8",
        }

        return (
            <button
                className={cn(baseStyles, variants[variant], sizes[size], className)}
                ref={ref}
                {...props}
            />
        )
    }
)
Button.displayName = "Button"

export { Button }
